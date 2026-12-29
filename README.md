# Writer

A quiet place to write inside [Herdr](https://herdr.dev): one Markdown file in
a pane, saving itself as you type, with a small Vim normal mode reached by
pressing `jj`.

![Writer](preview.png)

## Install

Copy the mod into your Herdr home and check it:

```sh
git clone https://github.com/yiiino/herdr-writer
cp -r herdr-writer/mods/writer ~/.config/herdr-app/mods/
herdr-app check ~/.config/herdr-app/mods/writer
```

Open it as a tab, or split it in beside a shell:

```sh
herdr-app do tab.new --name Writer --mod writer --props '{"file":"~/notes.md"}'
herdr-app do pane.split --direction right --mod writer
```

Without `file` it opens `notes.md` in the focused pane's folder. Add
`"preview": true` to start with the rendered half showing, or `"vim": false`
to start as a plain editor.

## Writing in it

It saves itself about a second after you stop typing, and again on the way out
when you close the pane. The bar along the bottom holds the mode, the path,
the line and character counts, and whether the text has landed.

`Preview` renders the Markdown beside the source.

## Vim mode

Press `jj` to leave insert mode — two quick `j`s in the same spot. The badge in
the status bar turns `NORMAL`. Click that badge to switch Vim off entirely.

| | |
|---|---|
| `h` `j` `k` `l` | move; `j`/`k` keep the display column across full-width text |
| `w` `b` `e` | by word, split by [TinySegmenter](http://chasen.org/~taku/software/TinySegmenter/) in Japanese |
| `W` `B` `E` | by whitespace only |
| `0` `^` `$` | line start, first non-blank, line end |
| `gg` `G` | top, last line |
| `{` `}` | the blank line between paragraphs |
| `i` `a` `I` `A` `o` `O` | back to insert |
| `x` `D` `dd` | delete a character, to end of line, a line |

`Esc` also leaves insert mode — `jj` is a convenience on top of it. In normal
mode the cursor is the selected character, a block rather than a thin caret.

There is no `u`: the editor owns its undo stack and Herdr exposes no handle to
it. Keys held with ctrl, alt or cmd are left to the app, so your Herdr
shortcuts keep working in normal mode.

Optionally, bind a save key by adding this to `~/.config/herdr-app/keys.json`:

```json
"mod:writer": { "cmd-s": "writer.save", "cmd-shift-p": "writer.preview" }
```

Note that editing `keys.json` at all makes the whole file yours, and new
default shortcuts in later Herdr releases will no longer be added for you.

## Japanese and other scripts

Word motions use **TinySegmenter**, a compact Japanese tokenizer by Taku Kudo,
so `w` steps over 乗り換える as one word instead of cutting it at every change
of script. Latin text keeps a cheaper rule that agrees with Vim. `W` / `B` /
`E` ignore the segmenter entirely and break on whitespace, which is the escape
hatch when a split lands somewhere odd.

Motions move by whole characters — surrogate pairs, combining marks, variation
selectors, skin tones and ZWJ sequences all travel together — so `x` never
leaves half an emoji behind. Vertical motion counts full-width characters as
two columns, so a line of 日本語 lines up with ASCII under it. CRLF files keep
their line endings.

One real limit: while an IME is active, `jj` cannot be typed and normal mode's
`hjkl` go to the IME instead — the same as Vim in a terminal. Turn the IME off,
or click the badge to `PLAIN`.

## Development

[`RECIPE.md`](RECIPE.md) is the brief this was built from: enough to rebuild it
from an empty folder.

Normal mode lives in `mods/writer/vim.js` as pure functions over text and
offsets, so it can be tested without a window:

```sh
npm test
```

`test/vim.test.mjs` covers the motions. `test/writer.test.mjs` drives the real
`main.js` against stubbed hosts (`test/stubs.mjs`) to cover saving, `jj`
detection and mode switching — the paths where a draft could be lost.

## License

MIT, except `mods/writer/tinysegmenter.js`, which is TinySegmenter by Taku
Kudo under the Modified BSD Licence — its terms are in
[`mods/writer/TINYSEGMENTER-LICENCE.txt`](mods/writer/TINYSEGMENTER-LICENCE.txt).
It is vendored unchanged apart from an ES module export and the replacement of
a deprecated `RegExp.prototype.compile` call, both marked in the file.

See [LICENSE](LICENSE) for the rest.

Not affiliated with Zed Industries. The layout takes visual cues from
editors like Zed, but no code from any of them.
