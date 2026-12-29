# Writer

A quiet place to write inside Herdr: one Markdown file in a pane, saving
itself as you type, with a small Vim normal mode reached by pressing `jj`.
It is for prose — notes, a draft, a journal entry — not for editing a project.

![Writer](preview.png)

## What you see

One pane, three bands, filling whatever space the pane has.

**Header, 30 px**, the theme's `chrome` with a 1 px `border` beneath it:

- A 6 px dot at the left: `border` when the file is saved, `accent` while
  there is unsaved text or a write is in flight, `blocked` after a failed
  write.
- The file's name (not its path), 12 px, `foreground`, truncated from the
  right when the pane is narrow.
- A `Preview` button at the right, 11 px, 5 px radius. Off: `muted` text, no
  background, `hover` behind it on hover. On: `accent` background with
  `accent_foreground` text.

**Body**, everything left over. Without preview it is the editor alone. With
preview the pane splits in half: editor on the left, a 1 px `border` column,
then the rendered Markdown on the right with 18 px of side padding, 12 px top
and bottom, scrolling on its own.

The editor is `EditorState` with `language: "markdown"`, soft wrap on, line
numbers on, and the terminal font from `settings()`. Its syntax colors come
from `theme()`: headings and bold in `foreground`, italics in `muted`, inline
code in `ansi2`, quotes in `dim`, list bullets in `accent`, links in `ansi4`.

**Status bar, 26 px**, `chrome` with a 1 px `border` above it, 11 px `dim`
text, left to right:

- The mode badge: `INSERT`, `NORMAL`, or `PLAIN` when Vim is switched off.
  10 px, semibold, 4 px radius. `NORMAL` is `accent` with `accent_foreground`;
  the others are `raised` with `muted` text.
- The file's full path, taking the free space, truncated.
- The line count, the character count (counted in code points, so an emoji is
  one), and the save state: `Saved`, `Unsaved`, `Saving…`, `New file`, or the
  write error in `blocked`.

## How it behaves

**It saves itself.** Every change restarts a 1200 ms countdown; the last one
standing writes the file. Writes are serialised — a change arriving while one
is in flight is remembered and written on the next turn of the loop, never
dropped. Closing the pane writes directly rather than through that loop, since
a queued save would never run.

Writes go through `writeTextFile(path, text, expected)` with the last known
contents as `expected`, so a file changed underneath you fails loudly in the
status bar instead of being overwritten. If it is still in conflict when the
pane closes, the text is parked beside it as `<path>.draft-<timestamp>` rather
than lost.

**Which file.** `props().file` when given. Otherwise `notes.md` in the focused
pane's folder — or in `home()` when the active space is on another machine,
since writes are local.

**Vim mode.** The pane starts in insert, where the editor behaves normally.
`Esc` leaves it; `jj` is a convenience on top.

Insert mode never sees raw keys, so `jj` is recognised from what each change
*did*: two single `j`s inserted at the same spot within 400 ms. Matching the
text alone is not enough — backspacing over `ajjXY` leaves `jj` behind the
cursor and would eat the user's own text.

The editor keeps the keyboard in both modes. Blurred it draws no caret, and a
selection standing in for one is not painted either, so normal mode leaves it
focused and reads keys as they bubble out of it. Anything the editor inserts
in the meantime is taken back. The cursor is the selected character — a block,
as Vim draws it.

Normal mode, all stepping by whole characters:

- `h` `j` `k` `l` — `j`/`k` keep the display column, counting full-width
  characters as two, so a line of 日本語 lines up with a line of ASCII.
- `w` `b` `e` — TinySegmenter splits Japanese into real words, so 乗り換える
  is one. Latin lines use a cheaper script rule that agrees with Vim. Results
  are cached per line (256 lines, then cleared), so typing does not re-analyse.
- `W` `B` `E` — whitespace is the only boundary.
- `0` `^` `$`, `gg` `G`, `{` `}` — `{`/`}` park on the blank line between
  paragraphs, as Vim does.
- `i` `a` `I` `A` `o` `O` return to insert.
- `x` `D` `dd` delete. There is no undo: `EditorState` owns its undo stack and
  exposes no handle, so `u` is deliberately absent.
- Any key with ctrl, alt or cmd is left alone, so the app's own shortcuts
  still work. Unknown keys do nothing.

Clicking the mode badge turns Vim off (`PLAIN`) and on again. `props().vim:
false` starts it off.

The mod answers three commands through `nextCommand()`: `writer.save`,
`writer.preview`, and `focus` (from `pane.go`, since `mod.json` sets
`focusable`).

## Built from

One mod, `mods/writer/`, no layout of its own — it is opened as a pane or a
tab:

```sh
herdr-app do tab.new --name Writer --mod writer --props '{"file":"~/notes.md"}'
herdr-app do pane.split --direction right --mod writer
```

- `mod.json`: `place: "none"`, `focusable: true`, a `palette` entry (New note)
  and `link_handlers` for `.md` / `.markdown` / `.mdx` / `.txt` / `.text`.
- `main.js`: the view. From `gpui-kit`, `View` and `div`; from `gpui-base`,
  `v_flex`, `h_flex`, `Editor`, `EditorState`, `TextView`. From `herdr`:
  `props`, `theme`, `settings`, `spaces`, `panes`, `focused`, `home`,
  `readTextFile`, `writeTextFile`, `nextCommand`, `checking`.
- `link.js`: `handleLink({link, source})`. Cmd-clicking a Markdown path in a
  terminal splits a Writer in beside it; a remote file is passed on, since
  writes are local.
- `tinysegmenter.js`: TinySegmenter by Taku Kudo, Modified BSD, vendored with
  its licence beside it. Changed only to add an ES export and replace the
  deprecated `regexp.compile`.
- `note.svg`: the menu icon, drawn in `currentColor`.
- `vim.js`: normal mode as pure functions over the editor's text and
  selection — `lines`/`breakEnd`/`newline` (CRLF aware), `after`/`before`
  (whole grapheme clusters), `width`/`columnOf`/`offsetAtColumn` (display
  columns), `kindOf` (script classes), `wordStarts` (the segmenter, cached),
  and `apply(key, editor, state)`, the only part that touches the editor.
- No `exec`, no network, no files outside the one being edited.

## Watch out

- **Insert mode cannot see keys.** `EditorState` offers `change`, `submit`,
  `focus`, `blur` and `paste_other` — no key hook — so `jj` has to be
  recovered from the buffer. Rebuilding the editor on every render would throw
  the text away; it is built once, when the file arrives.
- **Guard your own edits.** `replace()` fires `change`, so every edit the mod
  makes runs inside a `settling` flag. Without it, `jj` detection re-enters
  itself.
- **Do not blur the editor in normal mode.** The obvious design — move focus
  to the mod's own handle so keys arrive cleanly — leaves the pane with no
  visible cursor, and a one-character selection standing in for one is not
  painted either while blurred. Keeping focus on the editor means living with
  the characters it inserts and taking them back.
- **Offsets are UTF-16 but characters are not.** `at + 1` cuts an emoji in
  half and `at - start` is the wrong column on a full-width line. `Intl` does
  not exist in this engine, so `vim.js` recognises clusters by hand: combining
  marks, variation selectors, skin tones and ZWJ sequences.
- **The segmenter counts characters, not UTF-16 units.** Its boundaries can
  land inside a surrogate pair, so `wordStarts` drops those before returning.
- **Guard every edit, not just some.** `settling` has to be released on a
  throw or every later change is silently ignored; all edits go through
  `quietly()`.
- **The theme is read once per editor.** Syntax colors are baked into
  `EditorState` at creation, so switching themes recolors the chrome but not
  the text until the pane is reopened.
- **An IME is a real limit.** While Japanese input is on, `jj` cannot be
  typed, and in normal mode the IME eats `hjkl` — the same as Vim in a
  terminal. Turn the IME off, or click the badge to `PLAIN`.
- `herdr-app check` runs `init()`, so the file read is skipped under
  `checking()`; otherwise the check exits with a read still in flight.

## Done when

- `herdr-app check mods/writer` passes with no warnings, and `npm test` is
  green. `check` does not run `apply()` or the save loop — only the tests do,
  and they have caught real breakage that `check` waved through.
- Opening it with `--props '{"file":"…"}'` shows that file; opening it with no
  props shows `notes.md` in the focused pane's folder, marked `New file` when
  it does not exist yet.
- Typing shows `Unsaved`, then `Saved` about a second later, and the file on
  disk matches.
- `Preview` splits the pane and the rendered side follows what you type.
- Typing `jj` quickly removes both `j`s and the badge turns `NORMAL`; typing
  `j`, pausing, then `j` leaves `jj` in the text.
- In normal mode `dd` removes a line, `}` jumps to the blank line below,
  and `w` stops at 漢字 / かな / カナ boundaries.
- `cmd-s` and the other app shortcuts still work in normal mode.
- Closing the pane with unsaved text leaves the file complete, even mid-write.
- Backspacing over text that leaves `jj` behind the cursor changes nothing.
- `x` on an emoji or a 濁点 cluster removes the whole character.
- A CRLF file still has CRLF after `dd` and `o`.
