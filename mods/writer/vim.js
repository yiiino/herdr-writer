// A small normal mode for the writing pane: motions and the edits worth having
// while writing prose. Not a Vim clone — no counts, no registers, no undo
// (the editor owns its own undo stack and exposes no handle to it).
//
// Offsets are UTF-16, because that is what EditorState speaks. Everything that
// moves or deletes steps by whole characters, so an emoji is never cut in half,
// and vertical motion counts display columns, so a full-width line and a
// half-width one stay aligned under each other.

// Line spans as [start, end] offsets, end being the newline or the end of text.
export function lines(text) {
  const out = [];
  let start = 0;
  for (;;) {
    const nl = text.indexOf("\n", start);
    if (nl === -1) { out.push([start, text.length]); break; }
    out.push([start, nl]);
    start = nl + 1;
  }
  return out;
}

export function lineAt(rows, offset) {
  for (let i = 0; i < rows.length; i++) if (offset <= rows[i][1]) return i;
  return rows.length - 1;
}

// One character forward or back, keeping surrogate pairs whole.
export function after(text, at) {
  if (at >= text.length) return text.length;
  return at + ((text.codePointAt(at) ?? 0) > 0xffff ? 2 : 1);
}

export function before(text, at) {
  if (at <= 0) return 0;
  return at - (at >= 2 && (text.codePointAt(at - 2) ?? 0) > 0xffff ? 2 : 1);
}

// The ranges East Asian Width calls Wide or Fullwidth: CJK, kana, full-width
// punctuation and forms. Everything else is counted as one column.
const WIDE = /^[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︐-︙︰-﹯！-｠￠-￦]/u;

export function width(ch) {
  return WIDE.test(ch) ? 2 : 1;
}

// Display column of `at` within its line, and the offset nearest a column.
export function columnOf(text, [start], at) {
  let column = 0;
  for (let i = start; i < at; i = after(text, i)) column += width(text[i]);
  return column;
}

export function offsetAtColumn(text, [start, end], column) {
  let at = start, seen = 0;
  while (at < end && seen < column) { seen += width(text[at]); at = after(text, at); }
  return at;
}

// Vim treats a change of script as a word boundary, so `w` steps through
// 日本語 the way it steps through English rather than skipping a whole clause.
const BLANK = 0, PUNCT = 5;

export function kindOf(ch) {
  if (!ch) return BLANK;
  if (/\s/.test(ch)) return BLANK;
  if (/[぀-ゟ]/.test(ch)) return 2;                          // hiragana
  if (/[゠-ヿㇰ-ㇿｦ-ﾟ]/.test(ch)) return 3; // katakana
  if (/[㐀-䶿一-鿿豈-﫿]/.test(ch)) return 4; // han
  if (/[\p{L}\p{N}_]/u.test(ch)) return 1;                           // latin word
  return PUNCT;
}

function wordForward(text, at) {
  let i = at;
  const from = kindOf(text[i]);
  if (from !== BLANK) while (i < text.length && kindOf(text[i]) === from) i = after(text, i);
  while (i < text.length && kindOf(text[i]) === BLANK) i = after(text, i);
  return i;
}

function wordBack(text, at) {
  let i = before(text, at);
  while (i > 0 && kindOf(text[i]) === BLANK) i = before(text, i);
  const from = kindOf(text[i]);
  if (from === BLANK) return i;
  while (i > 0 && kindOf(text[before(text, i)]) === from) i = before(text, i);
  return i;
}

// `e` lands on the last character of the word, not past it.
function wordEnd(text, at, kind) {
  let i = after(text, at);
  while (i < text.length && kind(text[i]) === BLANK) i = after(text, i);
  const from = kind(text[i]);
  if (from === BLANK) return i;
  let last = i;
  while (i < text.length && kind(text[i]) === from) { last = i; i = after(text, i); }
  return last;
}

// WORD motions: whitespace is the only boundary, as in Vim.
const roughly = (ch) => (!ch || /\s/.test(ch) ? BLANK : 1);

function roughForward(text, at) {
  let i = at;
  while (i < text.length && roughly(text[i]) !== BLANK) i = after(text, i);
  while (i < text.length && roughly(text[i]) === BLANK) i = after(text, i);
  return i;
}

function roughBack(text, at) {
  let i = before(text, at);
  while (i > 0 && roughly(text[i]) === BLANK) i = before(text, i);
  while (i > 0 && roughly(text[before(text, i)]) !== BLANK) i = before(text, i);
  return i;
}

// The start of the next paragraph, or the one before: a blank line separates them.
function paragraph(rows, row, step) {
  const blank = (r) => rows[r][0] === rows[r][1];
  let r = row + step;
  while (r > 0 && r < rows.length - 1 && blank(r)) r += step;
  while (r > 0 && r < rows.length - 1 && !blank(r)) r += step;
  return Math.max(0, Math.min(rows.length - 1, r));
}

function firstNonBlank(text, [start, end]) {
  let i = start;
  while (i < end && (text[i] === " " || text[i] === "\t")) i++;
  return i;
}

/**
 * Applies one normal-mode key.
 *
 * `editor` is the EditorState. `state` carries what survives between keys:
 * `pending` (an operator waiting for its second key) and `column` (the display
 * column a vertical motion tries to keep). Returns "insert" to leave normal
 * mode, or null to stay.
 */
export function apply(key, editor, state) {
  const text = editor.value();
  const rows = lines(text);
  const at = editor.selected_range().start;
  const row = lineAt(rows, at);
  const [start, end] = rows[row];

  const go = (offset, keepColumn) => {
    const next = Math.max(0, Math.min(text.length, offset));
    editor.set_selected_range({ start: next, end: next });
    if (!keepColumn) state.column = null;
  };
  const vertical = (delta) => {
    const target = rows[Math.max(0, Math.min(rows.length - 1, row + delta))];
    state.column ??= columnOf(text, rows[row], at);
    go(offsetAtColumn(text, target, state.column), true);
  };
  const insertAt = (offset) => { go(offset); return "insert"; };
  const cut = (from, to) => {
    editor.set_selected_range({ start: from, end: to });
    editor.replace("");
  };

  if (state.pending === "d") {
    state.pending = null;
    if (key !== "d") return null;
    // Take the trailing newline, or the leading one on the last line.
    const from = end === text.length && start > 0 ? start - 1 : start;
    cut(from, Math.min(text.length, end + (end < text.length ? 1 : 0)));
    const after = lines(editor.value());
    go(after[Math.min(row, after.length - 1)][0]);
    return null;
  }
  if (state.pending === "g") {
    state.pending = null;
    if (key === "g") go(0);
    return null;
  }

  switch (key) {
    case "h": go(Math.max(start, before(text, at))); return null;
    case "l": go(Math.min(end, after(text, at))); return null;
    case "j": vertical(1); return null;
    case "k": vertical(-1); return null;
    case "0": go(start); return null;
    case "^": go(firstNonBlank(text, rows[row])); return null;
    case "$": go(end); return null;
    case "w": go(wordForward(text, at)); return null;
    case "b": go(wordBack(text, at)); return null;
    case "e": go(wordEnd(text, at, kindOf)); return null;
    case "W": go(roughForward(text, at)); return null;
    case "B": go(roughBack(text, at)); return null;
    case "E": go(wordEnd(text, at, roughly)); return null;
    case "}": go(rows[paragraph(rows, row, 1)][0]); return null;
    case "{": go(rows[paragraph(rows, row, -1)][0]); return null;
    case "G": go(rows[rows.length - 1][0]); return null;
    case "g": state.pending = "g"; return null;
    case "d": state.pending = "d"; return null;

    case "i": return insertAt(at);
    case "a": return insertAt(Math.min(end, after(text, at)));
    case "I": return insertAt(firstNonBlank(text, rows[row]));
    case "A": return insertAt(end);
    case "o":
      editor.set_selected_range({ start: end, end });
      editor.replace("\n");
      return "insert";
    case "O":
      editor.set_selected_range({ start, end: start });
      editor.replace("\n");
      go(start);
      return "insert";

    case "x":
      if (at >= end) return null;
      cut(at, after(text, at));
      return null;
    case "D":
      if (at >= end) return null;
      cut(at, end);
      return null;
    default:
      return null;
  }
}
