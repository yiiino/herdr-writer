// A quiet Markdown writing pane: breadcrumb, editor, live preview, autosave.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, TextView } from "gpui-base";
import {
  props, theme, settings, spaces, panes, focused, home,
  readTextFile, writeTextFile, nextCommand, checking,
} from "herdr";
import { apply, after, before, lines, lineAt } from "./vim.js";

const DEFAULT_NAME = "notes.md";
const SAVE_AFTER = 1200;
// How close together the two j's of `jj` have to land to mean "leave insert".
const ESCAPE_WITHIN = 400;

const reason = (error) => String(error?.message ?? error ?? "Unknown error");
const stamp = () => new Date().toISOString().replace(/[:.]/g, "-");
// Nothing below expands `~`, so do it here.
const expand = (path) => (path === "~" ? home() : path.startsWith("~/") ? home() + path.slice(1) : path);
const leaf = (path) => path.split("/").filter(Boolean).pop() ?? path;

// Where to write when the pane was opened without a file. Writes are local, so a
// space on another machine falls back to this computer's home.
function startingPath() {
  const given = props()?.file;
  if (typeof given === "string" && given.trim()) return expand(given.trim());
  const space = spaces().find((s) => s.active);
  if (space?.machine) return `${home()}/${DEFAULT_NAME}`;
  const f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const cwd = pane?.cwd || f?.cwd || space?.folder || home();
  return `${String(cwd).replace(/\/+$/, "")}/${DEFAULT_NAME}`;
}

// Vim steps back one on leaving insert, so the cursor lands on the character
// just typed rather than past it — but never off the front of the line.
function stepBack(text, at) {
  const rows = lines(text);
  const start = rows[lineAt(rows, at)][0];
  return at > start ? before(text, at) : at;
}

// The single character this change added at the cursor, or null if the change
// was anything else: a deletion, a paste, a replacement, an undo.
function inserted(before, after, at) {
  if (typeof before !== "string" || at < 1) return null;
  if (after.length !== before.length + 1) return null;
  if (after.slice(0, at - 1) !== before.slice(0, at - 1)) return null;
  if (after.slice(at) !== before.slice(at - 1)) return null;
  return after[at - 1];
}

export default class Writer extends View {
  init(_props, cx) {
    this.path = startingPath();
    this.text = "";
    this.saved = null; // what the file holds now; null until read, or when absent
    this.dirty = false;
    this.saving = false;
    this.error = null;
    this.preview = props()?.preview === true;
    this.generation = 0;
    this.editor = null;
    this.vim = props()?.vim !== false;
    this.mode = "insert";
    this.motion = { pending: null, column: null };
    this.typedAt = 0;
    this.settling = false; // true while we edit the buffer ourselves
    this.at = 0; // where normal mode's cursor sits
    this.typed = null; // the character the last change inserted, if just one
    this.pending = false; // a save asked for while one was in flight
    this.conflict = false; // the file changed underneath us
    this.wanted = false; // a focus command arrived before the editor existed
    this.keyboard = cx.focus_handle();
    this.load(cx);
    this.listen(cx);
  }

  load(cx) {
    if (checking()) { // Draw an empty editor rather than leave a read in flight.
      this.editor = this.compose("");
      return;
    }
    cx.spawn(async (cx) => {
      let text = null;
      try {
        text = await readTextFile(this.path);
      } catch (error) {
        this.error = reason(error);
        cx.notify();
        return;
      }
      if (text !== null && text.includes("\0")) {
        this.error = "Not a text file";
        cx.notify();
        return;
      }
      this.saved = text;
      this.text = text ?? "";
      this.editor = this.compose(this.text);
      if (this.vim && props()?.mode === "normal") this.enter("normal");
      else if (this.wanted) this.editor.focus();
      cx.notify();
    });
  }

  compose(value) {
    const t = theme(), s = settings();
    const state = EditorState.new({
      language: "markdown",
      value,
      soft_wrap: true,
      font_family: s.font_family,
      font_size: s.font_size,
      syntax: {
        heading: t.foreground, strong: t.foreground, emphasis: t.muted,
        code: t.ansi2, quote: t.dim, list: t.accent, link: t.ansi4,
      },
    });
    state.on("change", (_event, cx) => this.changed(cx));
    return state;
  }

  // Every edit we make ourselves goes through here, so a throw cannot leave
  // `settling` stuck on and silence every later change.
  quietly(work) {
    this.settling = true;
    try { return work(); } finally { this.settling = false; }
  }

  // Insert mode never sees raw keys — the editor has them — so `jj` is found
  // by watching what each change did: two single `j`s typed into the same spot
  // in quick succession. Checking the text alone would fire on a backspace
  // that happens to leave "jj" behind the cursor, eating the user's own text.
  escaped(cx) {
    const text = this.editor.value();
    const range = this.editor.selected_range();
    const typed = range.start === range.end ? inserted(this.text, text, range.start) : null;
    const previous = this.typed;
    const since = Date.now() - this.typedAt;
    this.typed = typed;
    this.typedAt = Date.now();
    if (!this.vim || this.mode !== "insert") return false;
    if (typed !== "j" || previous !== "j" || since > ESCAPE_WITHIN) return false;

    const at = range.start;
    this.quietly(() => this.editor.set_value(text.slice(0, at - 2) + text.slice(at)));
    this.typed = null;
    this.sync();
    this.at = stepBack(this.editor.value(), at - 2);
    this.enter("normal");
    this.queue(cx);
    return true;
  }

  // Pull the editor's text into our own copy of the world.
  sync() {
    this.text = this.editor?.value() ?? this.text;
    this.dirty = this.text !== (this.saved ?? "");
  }

  enter(mode) {
    this.mode = mode;
    this.motion.pending = null;
    this.motion.column = null;
    // The editor keeps the keyboard in both modes: blurred it draws no caret,
    // and no selection is painted either. Normal-mode keys reach us by
    // bubbling out of it, and anything it inserts meanwhile is taken back in
    // `changed`.
    this.editor?.focus();
    if (mode === "normal") {
      this.at = Math.max(0, Math.min(this.at, this.editor?.value().length ?? 0));
      this.block();
    } else if (this.editor) {
      const at = this.editor.selected_range().start;
      this.quietly(() => this.editor.set_selected_range({ start: at, end: at }));
    }
  }

  // Normal mode's cursor is the selected character — a block, like Vim's —
  // rather than the thin caret insert mode draws.
  block() {
    if (!this.editor || this.mode !== "normal") return;
    const text = this.editor.value();
    const at = this.at;
    const end = at < text.length && text[at] !== "\n" && text[at] !== "\r" ? after(text, at) : at;
    this.quietly(() => this.editor.set_selected_range({ start: at, end }));
  }

  leaveInsert(cx) {
    const text = this.editor.value();
    this.at = stepBack(text, this.editor.selected_range().start);
    this.enter("normal");
    cx.notify();
  }

  key(event, cx) {
    if (!this.vim || !this.editor) return;
    const { key, modifiers } = event;
    if (modifiers?.control || modifiers?.alt || modifiers?.platform || modifiers?.command) return;
    // Escape is the real way out of insert mode; `jj` is a convenience on top.
    if (key === "escape") {
      cx.stop_propagation?.();
      if (this.mode === "insert") this.leaveInsert(cx);
      else { this.motion.pending = null; this.block(); cx.notify(); }
      return;
    }
    if (this.mode !== "normal") return;
    // If this runs before the editor sees the key, stopping here keeps the
    // character out of the text. If it runs after, `revert` takes it back.
    cx.stop_propagation?.();
    // `shift-i` arrives as key "i" with shift held; Vim means the capital.
    const pressed = key.length === 1 && modifiers?.shift ? key.toUpperCase() : key;
    const next = this.quietly(() => apply(pressed, this.editor, this.motion));
    this.sync();
    this.at = this.editor.selected_range().start;
    if (next === "insert") this.enter("insert");
    else this.block();
    if (this.dirty) this.queue(cx);
    cx.notify();
  }

  // Each keystroke starts its own countdown; only the last one still saves.
  changed(cx) {
    if (this.settling || !this.editor) return;
    if (this.mode === "normal") { this.revert(); return; }
    if (this.escaped(cx)) { cx.notify(); return; }
    this.sync();
    if (!this.conflict) this.error = null; // A clash is not cleared by typing.
    cx.notify();
    this.queue(cx);
  }

  // A plain key reached the editor while in normal mode: put the text back and
  // leave the cursor where the motion left it.
  revert() {
    if (!this.editor || this.editor.value() === this.text) return;
    this.quietly(() => this.editor.set_value(this.text));
    this.block();
  }

  queue(cx) {
    const generation = ++this.generation;
    cx.spawn(async (cx) => {
      await cx.sleep(SAVE_AFTER);
      if (generation === this.generation) await this.save(cx);
    });
  }

  // Writes are serialised: a request arriving mid-write is remembered and the
  // loop goes round again, so the last text typed always reaches the disk.
  async save(cx) {
    if (!this.editor) return;
    if (this.saving) { this.pending = true; return; }
    this.saving = true;
    this.pending = false;
    cx.notify();
    do {
      this.pending = false;
      const text = this.editor.value();
      if (text === this.saved) break;
      try {
        await writeTextFile(this.path, text, this.saved);
        this.saved = text;
        this.error = null;
        this.conflict = false;
      } catch (error) {
        // Someone else wrote the file: stop, and say so until it is resolved.
        this.error = reason(error);
        this.conflict = true;
        break;
      }
    } while (this.pending && this.editor);
    this.saving = false;
    this.sync();
    cx.notify();
  }

  listen(cx) {
    if (checking()) return;
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "save") await this.save(cx);
        else if (command === "preview") this.preview = !this.preview;
        else if (command === "focus") {
          this.wanted = true; // `load` honours this once the editor exists.
          this.editor?.focus();
        }
        cx.notify();
      }
    });
  }

  // Last chance to keep what was typed. The write goes out directly rather
  // than through `save`, which could be mid-flight and would only queue it.
  async close() {
    const text = this.editor?.value();
    if (text !== undefined && text !== this.saved) {
      try {
        await writeTextFile(this.path, text, this.saved);
      } catch {
        // The file moved under us. Park the draft instead of dropping it.
        try { await writeTextFile(`${this.path}.draft-${stamp()}`, text, null); } catch {}
      }
    }
    this.editor?.release();
    this.editor = null;
  }

  state() {
    if (this.error) return { label: this.error, tone: "bad" };
    if (this.saving) return { label: "Saving…", tone: "soft" };
    if (this.dirty) return { label: "Unsaved", tone: "soft" };
    if (this.saved === null) return { label: "New file", tone: "soft" };
    return { label: "Saved", tone: "soft" };
  }

  badge(t) {
    const normal = this.mode === "normal";
    return div().id("writer-mode").px(7).py(2).rounded(4).flex_none().cursor_pointer()
      .text_size(10).font_semibold()
      .bg(normal ? t.accent : t.raised)
      .text_color(normal ? t.accent_foreground : t.muted)
      .hover((s) => s.bg(normal ? t.accent : t.hover))
      .on_click((_event, cx) => { // Off turns the whole thing into a plain editor.
        this.vim = !this.vim;
        this.enter("insert");
        cx.notify();
      })
      .child(this.vim ? (normal ? "NORMAL" : "INSERT") : "PLAIN");
  }

  bar(t, text) {
    const lines = text ? text.split("\n").length : 0;
    const { label, tone } = this.state();
    return h_flex().h(26).flex_none().px(12).gap(10).items_center()
      .border_t(1).border_color(t.border).bg(t.chrome).text_size(11).text_color(t.dim)
      .child(this.badge(t))
      .child(div().flex_1().min_w(0).truncate().child(this.path))
      .child(div().child(`${lines} ${lines === 1 ? "line" : "lines"}`))
      .child(div().child(`${[...text].length} chars`))
      .child(div().text_color(tone === "bad" ? t.blocked : t.muted).child(label));
  }

  head(t) {
    const dot = this.error ? t.blocked : this.dirty || this.saving ? t.accent : t.border;
    return h_flex().h(30).flex_none().px(12).gap(8).items_center()
      .border_b(1).border_color(t.border).bg(t.chrome).text_size(12)
      .child(div().w(6).h(6).flex_none().rounded(3).bg(dot))
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(leaf(this.path)))
      .child(div().id("writer-preview").px(8).py(2).rounded(5).cursor_pointer()
        .text_size(11).text_color(this.preview ? t.accent_foreground : t.muted)
        .when(this.preview, (el) => el.bg(t.accent))
        .hover((s) => s.bg(this.preview ? t.accent : t.hover))
        .on_click((_event, cx) => { this.preview = !this.preview; cx.notify(); })
        .child("Preview"));
  }

  body(t) {
    if (!this.editor) {
      return div().flex_1().p(14).text_size(12.5).text_color(t.dim)
        .child(this.error ?? "Opening…");
    }
    const editor = Editor.new(this.editor).flex_1().min_w(0).min_h(0);
    if (!this.preview) return editor;
    return h_flex().flex_1().min_h(0)
      .child(editor)
      .child(div().w(1).flex_none().h_full().bg(t.border))
      .child(div().flex_1().min_w(0).min_h(0).overflow_y_scrollbar().px(18).py(12)
        .child(TextView.markdown("writer-rendered", this.text || "*Nothing written yet.*")
          .selectable(true)));
  }

  render() {
    const t = theme();
    return v_flex().id("writer").size_full().min_h(0).overflow_hidden()
      .bg(t.background).text_color(t.foreground)
      .track_focus(this.keyboard) // Normal mode takes the keyboard off the editor.
      .on_key_down((event, cx) => this.key(event, cx))
      .child(this.head(t))
      .child(this.body(t))
      .child(this.bar(t, this.text));
  }
}
