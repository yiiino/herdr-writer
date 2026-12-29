// A quiet Markdown writing pane: breadcrumb, editor, live preview, autosave.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, TextView } from "gpui-base";
import {
  props, theme, settings, spaces, panes, focused, home,
  readTextFile, writeTextFile, nextCommand, checking,
} from "herdr";
import { apply } from "./vim.js";

const DEFAULT_NAME = "notes.md";
const SAVE_AFTER = 1200;
// How close together the two j's of `jj` have to land to mean "leave insert".
const ESCAPE_WITHIN = 400;

const reason = (error) => String(error?.message ?? error ?? "Unknown error");
const leaf = (path) => path.split("/").filter(Boolean).pop() ?? path;

// Where to write when the pane was opened without a file. Writes are local, so a
// space on another machine falls back to this computer's home.
function startingPath() {
  const given = props()?.file;
  if (typeof given === "string" && given.trim()) return given.trim();
  const space = spaces().find((s) => s.active);
  if (space?.machine) return `${home()}/${DEFAULT_NAME}`;
  const f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const cwd = pane?.cwd || f?.cwd || space?.folder || home();
  return `${String(cwd).replace(/\/+$/, "")}/${DEFAULT_NAME}`;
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

  // Insert mode never sees raw keys — the editor has them — so `jj` is found
  // in the text itself: two j's typed into one spot within a moment.
  escaped() {
    if (!this.vim || this.mode !== "insert" || this.settling) return false;
    const range = this.editor.selected_range();
    if (range.start !== range.end || range.start < 2) return false;
    const typedAt = this.typedAt;
    this.typedAt = Date.now();
    if (this.typedAt - typedAt > ESCAPE_WITHIN) return false;
    const at = range.start;
    if (this.editor.value().slice(at - 2, at) !== "jj") return false;
    this.settling = true;
    this.editor.set_selected_range({ start: at - 2, end: at });
    this.editor.replace("");
    this.editor.blur();
    this.settling = false;
    this.enter("normal");
    return true;
  }

  enter(mode) {
    this.mode = mode;
    this.motion.pending = null;
    this.motion.column = null;
    if (mode === "insert") this.editor?.focus();
    else this.keyboard.focus();
  }

  key(event, cx) {
    if (!this.vim || this.mode !== "normal" || !this.editor) return;
    const { key, modifiers } = event;
    if (modifiers?.control || modifiers?.alt || modifiers?.platform || modifiers?.command) return;
    if (key === "escape") { this.motion.pending = null; cx.notify(); return; }
    // `shift-i` arrives as key "i" with shift held; Vim means the capital.
    const pressed = key.length === 1 && modifiers?.shift ? key.toUpperCase() : key;
    this.settling = true;
    let next = null;
    try {
      next = apply(pressed, this.editor, this.motion);
    } finally {
      this.settling = false;
    }
    this.text = this.editor.value();
    this.dirty = this.text !== (this.saved ?? "");
    if (next === "insert") this.enter("insert");
    if (this.dirty) this.queue(cx);
    cx.notify();
  }

  // Each keystroke starts its own countdown; only the last one still saves.
  changed(cx) {
    if (this.settling) return;
    if (this.escaped()) { cx.notify(); return; }
    this.text = this.editor?.value() ?? this.text;
    this.dirty = this.text !== (this.saved ?? "");
    this.error = null;
    cx.notify();
    this.queue(cx);
  }

  queue(cx) {
    const generation = ++this.generation;
    cx.spawn(async (cx) => {
      await cx.sleep(SAVE_AFTER);
      if (generation === this.generation) await this.save(cx);
    });
  }

  async save(cx) {
    if (!this.editor || this.saving) return;
    const text = this.editor.value();
    if (text === this.saved) {
      this.dirty = false;
      cx.notify();
      return;
    }
    this.saving = true;
    cx.notify();
    try {
      await writeTextFile(this.path, text, this.saved);
      this.saved = text;
      this.error = null;
    } catch (error) {
      this.error = reason(error);
    }
    this.saving = false;
    this.text = this.editor.value();
    this.dirty = this.text !== (this.saved ?? "");
    cx.notify();
  }

  listen(cx) {
    if (checking()) return;
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "save") await this.save(cx);
        else if (command === "preview") this.preview = !this.preview;
        else if (command === "focus") this.editor?.focus();
        cx.notify();
      }
    });
  }

  async close(cx) {
    if (this.dirty) await this.save(cx);
    this.editor?.release();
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
