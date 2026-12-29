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
| `w` `b` `e` | by word; a change of script is a boundary, so 漢字かなカナ steps properly |
| `W` `B` `E` | by whitespace only |
| `0` `^` `$` | line start, first non-blank, line end |
| `gg` `G` | top, last line |
| `{` `}` | the blank line between paragraphs |
| `i` `a` `I` `A` `o` `O` | back to insert |
| `x` `D` `dd` | delete a character, to end of line, a line |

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

Characters are stepped whole, so an emoji is never cut in half by `x` or `l`.
Vertical motion counts full-width characters as two columns, so a line of
日本語 lines up with a line of ASCII under it. Word motions treat hiragana,
katakana, Han and Latin as separate classes.

One real limit: while an IME is active, `jj` cannot be typed and normal mode's
`hjkl` go to the IME instead — the same as Vim in a terminal. Turn the IME off,
or click the badge to `PLAIN`.

## Development

[`RECIPE.md`](RECIPE.md) is the brief this was built from: enough to rebuild it
from an empty folder.

Normal mode lives in `mods/writer/vim.js` as pure functions over text and
offsets, so it can be tested without a window:

```sh
node test/vim.test.mjs
```

## License

MIT. See [LICENSE](LICENSE).

Not affiliated with Zed Industries. The layout takes visual cues from
editors like Zed, but no code from any of them.
