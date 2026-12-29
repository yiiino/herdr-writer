// Enough of gpui-kit, gpui-base and herdr to run main.js outside Herdr.
// Only the parts the view actually touches are real; the element builders just
// have to not throw, because these tests never inspect a rendered tree.

export const disk = new Map(); // path -> text
export const calls = { writes: [] };
export let delay = 0; // ms a write takes, so a save can be caught mid-flight
export const setDelay = (ms) => { delay = ms; };
export const reset = () => { disk.clear(); calls.writes.length = 0; delay = 0; };

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

// --- a stand-in EditorState ------------------------------------------------
export class FakeEditor {
  constructor(value = "") {
    this.text = value;
    this.range = { start: value.length, end: value.length };
    this.handlers = {};
    this.released = false;
    this.focused = false;
  }
  value() { return this.text; }
  set_value(v) { this.text = v; this.clamp(); }
  selected_range() { return { ...this.range }; }
  set_selected_range(r) { this.range = { ...r }; this.clamp(); }
  replace(t) {
    this.text = this.text.slice(0, this.range.start) + t + this.text.slice(this.range.end);
    const at = this.range.start + t.length;
    this.range = { start: at, end: at };
  }
  on(event, handler) { this.handlers[event] = handler; return true; }
  focus() { this.focused = true; }
  blur() { this.focused = false; }
  release() { this.released = true; return true; }
  clamp() {
    const max = this.text.length;
    this.range = { start: Math.min(this.range.start, max), end: Math.min(this.range.end, max) };
  }
  // What a person doing something in the editor looks like from outside.
  type(ch, cx) {
    const at = this.range.start;
    this.text = this.text.slice(0, at) + ch + this.text.slice(this.range.end);
    this.range = { start: at + ch.length, end: at + ch.length };
    this.handlers.change?.({}, cx);
  }
  backspace(cx) {
    const at = this.range.start;
    if (at === 0) return;
    this.text = this.text.slice(0, at - 1) + this.text.slice(this.range.end);
    this.range = { start: at - 1, end: at - 1 };
    this.handlers.change?.({}, cx);
  }
}

// --- gpui-kit / gpui-base --------------------------------------------------
const element = () => new Proxy(() => {}, {
  get: (_t, key) => (key === "then" ? undefined : () => element()),
  apply: () => element(),
});
export class View {}
export const div = element;
export const v_flex = element;
export const h_flex = element;
export const Editor = { new: () => element() };
export const TextView = { markdown: () => element() };
export const EditorState = { new: (options = {}) => new FakeEditor(options.value ?? "") };

// --- herdr -----------------------------------------------------------------
export let viewProps = {};
export const setProps = (p) => { viewProps = p; };
export const props = () => viewProps;
export const theme = () => new Proxy({}, { get: () => "#000000" });
export const settings = () => ({ font_family: "mono", font_size: 13 });
export const spaces = () => [{ active: true, machine: null, folder: "/tmp" }];
export const panes = () => [];
export const focused = () => ({ pane: null, cwd: "/tmp" });
export const home = () => "/home/test";
export const checking = () => false;
export const nextCommand = () => new Promise(() => {}); // never resolves
export const readTextFile = async (path) => (disk.has(path) ? disk.get(path) : null);

export async function writeTextFile(path, text, expected) {
  const now = disk.has(path) ? disk.get(path) : null;
  if (delay) await wait(delay);
  if (now !== expected) throw new Error("stale snapshot");
  disk.set(path, text);
  calls.writes.push({ path, text });
  return null;
}

// --- a context the view can be driven with ---------------------------------
export function makeContext() {
  const cx = {
    notify() {},
    stop_propagation() {},
    focus_handle: () => ({ focus() {} }),
    sleep: (ms) => wait(Math.min(ms, 5)), // keep the debounce short in tests
    spawn(work) {
      Promise.resolve().then(() => work(cx));
      return { is_done: () => false };
    },
    timer: { every: () => {} },
    // Give whatever the view started a chance to finish. It cannot be awaited
    // directly: `listen` holds a promise that never settles by design.
    async settle(ms = 120) {
      const until = Date.now() + ms;
      while (Date.now() < until) await wait(4);
    },
  };
  return cx;
}
