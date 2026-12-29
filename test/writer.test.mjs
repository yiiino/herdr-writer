// Drives the real main.js against stubbed hosts. These cover the save and
// mode-switch paths that the motion tests cannot reach — the places where a
// draft can be lost.
import { readFile, writeFile, unlink } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const modDir = join(here, "..", "mods", "writer");
const stubs = pathToFileURL(join(here, "stubs.mjs")).href;

// main.js imports bare specifiers Node cannot resolve; point them at the stubs
// and load the result as a sibling so its own relative imports still work.
const shim = join(modDir, ".main.under-test.mjs");
const source = (await readFile(join(modDir, "main.js"), "utf8"))
  .replace(/from "gpui-kit"/, `from "${stubs}"`)
  .replace(/from "gpui-base"/, `from "${stubs}"`)
  .replace(/from "herdr"/, `from "${stubs}"`);
await writeFile(shim, source);

let Writer, host;
try {
  Writer = (await import(pathToFileURL(shim).href)).default;
  host = await import(stubs);
} finally {
  await unlink(shim).catch(() => {});
}

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`);
};

const PATH = "/tmp/note.md";

async function open(contents, props = {}) {
  host.reset();
  if (contents !== null) host.disk.set(PATH, contents);
  host.setProps({ file: PATH, ...props });
  const cx = host.makeContext();
  const view = new Writer();
  view.init({}, cx);
  await cx.settle();
  return { view, cx, editor: view.editor };
}

// --- saving ----------------------------------------------------------------

{
  const { view, cx, editor } = await open("A");
  editor.type("B", cx);
  await cx.settle();
  check("a plain edit reaches the disk", host.disk.get(PATH), "AB");
  check("and is marked saved", view.dirty, false);
}

{
  // The bug Codex found: an edit arriving while a write is in flight.
  const { view, cx, editor } = await open("A");
  host.setDelay(40);
  editor.type("B", cx);
  await new Promise((r) => setTimeout(r, 15)); // mid-write
  editor.type("C", cx);
  await cx.settle();
  check("an edit during a write is not dropped", host.disk.get(PATH), "ABC");
  check("nothing is left unsaved", view.dirty, false);
}

{
  // Closing while a write is in flight must still land the latest text.
  const { view, cx, editor } = await open("A");
  host.setDelay(40);
  editor.type("B", cx);
  await new Promise((r) => setTimeout(r, 5));
  editor.type("C", cx);
  await view.close();
  check("close saves the newest text", host.disk.get(PATH), "ABC");
  check("close releases the editor", editor.released, true);
}

{
  // The file moved under us: the draft must survive somewhere.
  const { view, cx, editor } = await open("A");
  editor.type("B", cx);
  host.disk.set(PATH, "changed elsewhere"); // a third party writes
  await cx.settle();
  check("a clash is reported", view.conflict, true);
  check("the other file is untouched", host.disk.get(PATH), "changed elsewhere");
  await view.close();
  const draft = [...host.disk.keys()].find((k) => k.includes(".draft-"));
  check("a draft is parked on close", draft ? host.disk.get(draft) : null, "AB");
}

{
  const { view, cx, editor } = await open(null); // file does not exist yet
  check("a missing file reads as new", view.saved, null);
  editor.type("x", cx);
  await cx.settle();
  check("and is created on first save", host.disk.get(PATH), "x");
}

// --- jj --------------------------------------------------------------------

{
  const { view, cx, editor } = await open("a");
  editor.type("j", cx);
  editor.type("j", cx);
  check("jj leaves no j behind", editor.value(), "a");
  check("jj enters normal mode", view.mode, "normal");
  check("the view's copy matches the editor", view.text, "a");
  await cx.settle();
  check("and nothing spurious is saved", host.disk.get(PATH), "a");
}

{
  const { view, cx, editor } = await open("a");
  editor.type("j", cx);
  await new Promise((r) => setTimeout(r, 450)); // slower than ESCAPE_WITHIN
  editor.type("j", cx);
  check("two slow j's are just text", editor.value(), "ajj");
  check("and stay in insert", view.mode, "insert");
}

{
  // Codex's case: a backspace that happens to leave "jj" behind the cursor.
  const { view, cx, editor } = await open("ajjXY");
  editor.set_selected_range({ start: 5, end: 5 });
  editor.backspace(cx);
  editor.backspace(cx);
  check("backspacing onto jj keeps the text", editor.value(), "ajj");
  check("and does not switch mode", view.mode, "insert");
}

{
  const { view, cx, editor } = await open("");
  editor.type("j", cx);
  editor.type("j", cx);
  check("jj works in an empty file", editor.value(), "");
  check("and enters normal mode", view.mode, "normal");
}

{
  // An unsaved deletion followed by jj must not be forgotten.
  const { view, cx, editor } = await open("aj");
  editor.backspace(cx);
  editor.type("j", cx);
  editor.type("j", cx);
  check("jj after a deletion keeps the deletion", editor.value(), "a");
  await view.close();
  check("and close writes it", host.disk.get(PATH), "a");
}

// --- normal mode -----------------------------------------------------------

{
  const { view, cx, editor } = await open("hello world");
  editor.type("j", cx);
  editor.type("j", cx);
  const key = (k) => view.key({ key: k, modifiers: {} }, cx);
  key("0");
  key("w");
  check("w moves in normal mode", editor.selected_range().start, 6);
  key("x");
  check("x deletes under the cursor", editor.value(), "hello orld");
  await cx.settle();
  check("a normal-mode edit is saved", host.disk.get(PATH), "hello orld");
}

{
  const { view, cx, editor } = await open("abc");
  editor.type("j", cx);
  editor.type("j", cx);
  // A key the editor swallowed before we saw it must be taken back.
  editor.type("z", cx);
  check("stray typing in normal mode is undone", editor.value(), "abc");
}

{
  const { view, cx, editor } = await open("abc");
  const key = (k) => view.key({ key: k, modifiers: {} }, cx);
  key("escape");
  check("escape leaves insert", view.mode, "normal");
  key("i");
  check("i returns to insert", view.mode, "insert");
}

{
  const { view, cx } = await open("abc");
  let stopped = false;
  const cxWithStop = { ...cx, stop_propagation: () => { stopped = true; } };
  view.key({ key: "s", modifiers: { platform: true } }, cxWithStop);
  check("cmd keys are left to the app", stopped, false);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
