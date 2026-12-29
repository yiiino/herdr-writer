// A small normal mode for the writing pane: motions and the edits worth having
// while writing prose. Not a Vim clone — no counts, no registers, no undo
// (the editor owns its own undo stack and exposes no handle to it).
//
// Offsets are UTF-16, because that is what EditorState speaks. Everything that
// moves or deletes steps by whole characters, so an emoji is never cut in half,
// and vertical motion counts display columns, so a full-width line and a
// half-width one stay aligned under each other.

import TinySegmenter from "./tinysegmenter.js";

// Line spans as [start, end] offsets, end being the newline or the end of text.
export function lines(text) {
  const out = [];
  let start = 0;
  for (;;) {
    const nl = text.indexOf("\n", start);
    if (nl === -1) { out.push([start, text.length]); break; }
    // A CRLF file's CR belongs to the break, not to the line.
    out.push([start, nl > start && text[nl - 1] === "\r" ? nl - 1 : nl]);
    start = nl + 1;
  }
  return out;
}

// Where the line's text ends, the break is `text[end] .. breakEnd`.
export function breakEnd(text, end) {
  let i = end;
  if (text[i] === "\r") i++;
  if (text[i] === "\n") i++;
  return i;
}

// The newline this file already uses, so `o` does not mix styles.
export const newline = (text) => (text.includes("\r\n") ? "\r\n" : "\n");

export function lineAt(rows, offset) {
  for (let i = 0; i < rows.length; i++) if (offset <= rows[i][1]) return i;
  return rows.length - 1;
}

// `Intl` is absent from this engine, so clusters are recognised by hand:
// combining marks, variation selectors, skin tones and ZWJ sequences all hang
// off the character before them.
const ZWJ = 0x200d;

function joins(cp) {
  return cp === ZWJ || cp === 0x3099 || cp === 0x309a
    || (cp >= 0x0300 && cp <= 0x036f) || (cp >= 0x1ab0 && cp <= 0x1aff)
    || (cp >= 0x1dc0 && cp <= 0x1dff) || (cp >= 0x20d0 && cp <= 0x20f0)
    || (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0x1f3fb && cp <= 0x1f3ff)
    || (cp >= 0xe0100 && cp <= 0xe01ef);
}

const unit = (text, at) => ((text.codePointAt(at) ?? 0) > 0xffff ? 2 : 1);

// True when `at` splits a surrogate pair — never a place to put the cursor.
export function inside(text, at) {
  const code = text.charCodeAt(at);
  return code >= 0xdc00 && code <= 0xdfff;
}

// One whole character forward or back.
export function after(text, at) {
  if (at >= text.length) return text.length;
  let i = at + unit(text, at);
  while (i < text.length) {
    const cp = text.codePointAt(i);
    if (cp === ZWJ) { // A joiner always takes whatever follows it.
      i += unit(text, i);
      if (i < text.length) i += unit(text, i);
      continue;
    }
    if (!joins(cp)) break;
    i += unit(text, i);
  }
  return i;
}

export function before(text, at) {
  if (at <= 0) return 0;
  const back = (i) => i - (i >= 2 && (text.codePointAt(i - 2) ?? 0) > 0xffff ? 2 : 1);
  let i = back(at);
  while (i > 0) {
    const cp = text.codePointAt(i);
    if (!joins(cp)) {
      const earlier = back(i);
      if (text.codePointAt(earlier) === ZWJ) { i = back(earlier); continue; }
      break;
    }
    i = back(i);
  }
  return i;
}

// The ranges East Asian Width calls Wide or Fullwidth: CJK, kana, full-width
// punctuation and forms. Everything else is counted as one column.
const WIDE = /^[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︐-︙︰-﹯！-｠￠-￦]/u;

// The width of the cluster starting at `at`: its first character decides, and
// the marks hanging off it add nothing of their own.
export function width(text, at) {
  const cp = text.codePointAt(at);
  if (cp === undefined) return 0;
  return WIDE.test(String.fromCodePoint(cp)) ? 2 : 1;
}

// Display column of `at` within its line, and the offset nearest a column.
export function columnOf(text, [start], at) {
  let column = 0;
  for (let i = start; i < at; i = after(text, i)) column += width(text, i);
  return column;
}

export function offsetAtColumn(text, [start, end], column) {
  let at = start, seen = 0;
  while (at < end && seen < column) { seen += width(text, at); at = after(text, at); }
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

// Japanese has no spaces, so script changes alone would cut 乗り換える into
// four. TinySegmenter finds real word boundaries; Latin text keeps the cheaper
// script rule, which agrees with Vim.
const segmenter = new TinySegmenter();
const JAPANESE = /[぀-ゟ゠-ヿ㐀-䶿一-鿿]/;
const memo = new Map();

// Offsets of word starts within one line, blanks skipped.
export function wordStarts(line) {
  const found = memo.get(line);
  if (found) return found;
  const out = [];
  if (JAPANESE.test(line)) {
    let at = 0;
    for (const token of segmenter.segment(line)) {
      // The segmenter counts characters, not UTF-16 units, so a boundary can
      // land inside an emoji. Those are not cursor positions.
      if (token && kindOf(token[0]) !== BLANK && !inside(line, at)) out.push(at);
      at += token.length;
    }
  } else {
    for (let i = 0; i < line.length; i = after(line, i)) {
      const kind = kindOf(line[i]);
      if (kind === BLANK) continue;
      if (i === 0 || kindOf(line[before(line, i)]) !== kind) out.push(i);
    }
  }
  if (memo.size > 256) memo.clear(); // Lines change as you type; don't hoard.
  memo.set(line, out);
  return out;
}

const startsOn = (text, [from, to]) => wordStarts(text.slice(from, to)).map((o) => o + from);
const empty = ([from, to]) => from === to;

function lastNonBlank(text, from, to) {
  let last = from;
  for (let i = from; i < to; i = after(text, i)) if (kindOf(text[i]) !== BLANK) last = i;
  return last;
}

function wordForward(text, rows, row, at) {
  for (let r = row; r < rows.length; r++) {
    if (r > row && empty(rows[r])) return rows[r][0]; // Vim stops on blank lines
    for (const start of startsOn(text, rows[r])) if (r > row || start > at) return start;
  }
  return text.length;
}

function wordBack(text, rows, row, at) {
  for (let r = row; r >= 0; r--) {
    if (r < row && empty(rows[r])) return rows[r][0];
    const list = startsOn(text, rows[r]);
    for (let i = list.length - 1; i >= 0; i--) if (r < row || list[i] < at) return list[i];
  }
  return 0;
}

// `e` lands on the last character of the word, not past it.
function wordEnd(text, rows, row, at) {
  for (let r = row; r < rows.length; r++) {
    const list = startsOn(text, rows[r]), lineEnd = rows[r][1];
    for (let i = 0; i < list.length; i++) {
      const stop = lastNonBlank(text, list[i], i + 1 < list.length ? list[i + 1] : lineEnd);
      if (stop > at || r > row) return stop;
    }
  }
  return text.length;
}

// WORD motions: whitespace is the only boundary, as in Vim, and no segmenter
// is consulted. These are the escape hatch when a split lands somewhere odd.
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

function roughEnd(text, at) {
  let i = after(text, at);
  while (i < text.length && roughly(text[i]) === BLANK) i = after(text, i);
  if (roughly(text[i]) === BLANK) return i;
  let last = i;
  while (i < text.length && roughly(text[i]) !== BLANK) { last = i; i = after(text, i); }
  return last;
}

// The start of the next paragraph, or the one before: a blank line separates them.
function paragraph(rows, row, step) {
  const blank = (r) => empty(rows[r]);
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
    // Take the trailing break, or the leading one on the last line.
    const last = end === text.length;
    const from = last && start > 0 ? lines(text)[row - 1][1] : start;
    cut(from, last ? text.length : breakEnd(text, end));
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
    case "w": go(wordForward(text, rows, row, at)); return null;
    case "b": go(wordBack(text, rows, row, at)); return null;
    case "e": go(wordEnd(text, rows, row, at)); return null;
    case "W": go(roughForward(text, at)); return null;
    case "B": go(roughBack(text, at)); return null;
    case "E": go(roughEnd(text, at)); return null;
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
      editor.replace(newline(text));
      return "insert";
    case "O":
      editor.set_selected_range({ start, end: start });
      editor.replace(newline(text));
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
