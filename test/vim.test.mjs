import { apply, lines, lineAt, after, before, wordStarts } from "../mods/writer/vim.js";

// A stand-in for EditorState with the four methods vim.js uses.
function fake(text, at) {
  let value = text, range = { start: at, end: at };
  return {
    value: () => value,
    selected_range: () => ({ ...range }),
    set_selected_range: (r) => { range = { ...r }; },
    replace: (t) => {
      value = value.slice(0, range.start) + t + value.slice(range.end);
      const n = range.start + t.length;
      range = { start: n, end: n };
    },
    cursor: () => range.start,
  };
}

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`);
};
const run = (text, at, keys) => {
  const e = fake(text, at), state = { pending: null, column: null };
  let mode = "normal";
  for (const k of keys) { const r = apply(k, e, state); if (r === "insert") mode = "insert"; }
  return { text: e.value(), at: e.cursor(), mode };
};

const DOC = "hello world\nsecond line\nthird";
//           0123456789..          12..            24

check("h/l move",        run(DOC, 5, ["h", "h"]).at, 3);
check("l stops at eol",  run(DOC, 10, ["l", "l", "l"]).at, 11);
check("j keeps column",  run(DOC, 3, ["j"]).at, 15);
check("k returns",       run(DOC, 3, ["j", "k"]).at, 3);
check("j onto short line", run(DOC, 8, ["j", "j"]).at, 29);
check("0 / $",           run(DOC, 15, ["0"]).at, 12);
check("$ at eol",        run(DOC, 13, ["$"]).at, 23);
check("w forward",       run(DOC, 0, ["w"]).at, 6);
check("b back",          run(DOC, 6, ["b"]).at, 0);
check("gg to top",       run(DOC, 20, ["g", "g"]).at, 0);
check("G to last line",  run(DOC, 0, ["G"]).at, 24);
check("x deletes",       run(DOC, 0, ["x"]).text, "ello world\nsecond line\nthird");
check("D to eol",        run(DOC, 5, ["D"]).text, "hello\nsecond line\nthird");
check("dd middle line",  run(DOC, 14, ["d", "d"]).text, "hello world\nthird");
check("dd last line",    run(DOC, 25, ["d", "d"]).text, "hello world\nsecond line");
check("d then other key is a no-op", run(DOC, 0, ["d", "w"]).text, DOC);
check("i enters insert", run(DOC, 3, ["i"]).mode, "insert");
check("a steps right",   run(DOC, 3, ["a"]).at, 4);
check("A to eol",        run(DOC, 3, ["A"]).at, 11);
check("I to first word", run("   indented", 8, ["I"]).at, 3);
check("o opens below",   run(DOC, 3, ["o"]).text, "hello world\n\nsecond line\nthird");
check("o lands on new line", run(DOC, 3, ["o"]).at, 12);
check("O opens above",   run(DOC, 15, ["O"]).text, "hello world\n\nsecond line\nthird");
check("O lands on new line", run(DOC, 15, ["O"]).at, 12);
check("unknown key is inert", run(DOC, 3, ["z"]), { text: DOC, at: 3, mode: "normal" });
check("x at eol is inert", run(DOC, 11, ["x"]).text, DOC);

// Japanese text: offsets are UTF-16 units, and w/b should treat kana as word chars.
const JP = "これは テスト です\n次の行";
check("jp w",  run(JP, 0, ["w"]).at, 2);  // これ | は | テスト | です
check("jp $",  run(JP, 0, ["$"]).at, 10);
check("jp j",  run(JP, 1, ["j"]).at, 12);
check("jp dd", run(JP, 0, ["d", "d"]).text, "次の行");

// --- e / E / W / B, paragraphs, and wide characters -------------------------

check("e to word end",     run(DOC, 0, ["e"]).at, 4);
check("e to next word end", run(DOC, 4, ["e"]).at, 10);
check("e across lines",    run(DOC, 10, ["e"]).at, 17);
check("E spans punctuation", run("foo.bar baz", 0, ["E"]).at, 6);
check("e stops inside punctuation", run("foo.bar baz", 0, ["e"]).at, 2);
check("W by whitespace",   run("foo.bar baz", 0, ["W"]).at, 8);
check("B by whitespace",   run("foo.bar baz", 8, ["B"]).at, 0);

const PARA = "one\ntwo\n\nthree\nfour\n\nfive";
//            0   4   8 9     15    20 21
check("} parks on the blank line", run(PARA, 0, ["}"]).at, 8);
check("} twice",             run(PARA, 0, ["}", "}"]).at, 20);
check("} stops at the end",  run(PARA, 21, ["}"]).at, 21);
check("{ back a paragraph",  run(PARA, 21, ["{"]).at, 8);
check("{ stops at the top",  run(PARA, 2, ["{"]).at, 0);

// Emoji are single characters, not UTF-16 halves.
const EMOJI = "a🎈b";
check("l steps over emoji", run(EMOJI, 1, ["l"]).at, 3);
check("h steps over emoji", run(EMOJI, 3, ["h"]).at, 1);
check("x deletes whole emoji", run(EMOJI, 1, ["x"]).text, "ab");

// Vertical motion keeps the display column, so full-width lines line up.
const MIXED = "あいう\nabcdef";
check("j from 2 wide chars to column 4", run(MIXED, 2, ["j"]).at, 8);
check("j then k returns",                run(MIXED, 2, ["j", "k"]).at, 2);
check("column survives a short line",    run("あいうえお\nab\nかきくけこ", 4, ["j", "j"]).at, 13);

// Script changes are word boundaries.
check("jp w across scripts", run("漢字かなカナ", 0, ["w"]).at, 2);
check("jp e on a run",       run("漢字かな", 0, ["e"]).at, 1);
check("jp b back a run",     run("漢字かな", 3, ["b"]).at, 2);

// Okurigana stays in one word, which is the whole point of the segmenter.
const OKURI = "東京駅で山手線に乗り換える";
check("w onto okurigana", run(OKURI, 7, ["w"]).at, 8);
check("w onto 乗り換える", run(OKURI, 9, ["w"]).at, 13);
check("e spans 乗り換える", run(OKURI, 9, ["e"]).at, 12);
check("b leaves 乗り換える whole", run(OKURI, 12, ["b"]).at, 8);

// --- whole characters, whatever they are made of ---------------------------


const valid = (text, at) => {
  const code = text.charCodeAt(at);
  return !(code >= 0xdc00 && code <= 0xdfff); // not the tail of a pair
};

for (const line of ["日本語🎈です", "漢字𠮷です"]) {
  check(`word starts are real boundaries in ${line}`,
        wordStarts(line).every((s) => valid(line, s)), true);
}

const EMO = "日本語🎈です";
check("w never lands mid-emoji", run(EMO, 0, ["w", "w", "w"]).at >= 0 && valid(EMO, run(EMO, 0, ["w", "w"]).at), true);
check("x takes the whole emoji", run(EMO, 3, ["x"]).text, "日本語です");
check("e stops on a whole character", valid(EMO, run(EMO, 0, ["e"]).at), true);

// Combining marks ride along with the character they modify.
const DAKUTEN = "か\u3099き";             // か + combining voiced mark
check("x removes mark and base together", run(DAKUTEN, 0, ["x"]).text, "き");
check("l steps over the cluster", run(DAKUTEN, 0, ["l"]).at, 2);
check("h steps back over it", run(DAKUTEN, 2, ["h"]).at, 0);
check("after() clears the mark", after(DAKUTEN, 0), 2);
check("before() returns to the base", before(DAKUTEN, 2), 0);

const FAMILY = "a👨\u200d👩\u200d👧b";    // ZWJ sequence
check("l clears a ZWJ sequence", run(FAMILY, 1, ["l"]).at, FAMILY.length - 1);
check("x deletes the whole family", run(FAMILY, 1, ["x"]).text, "ab");

// CRLF files keep their line endings.
const CRLF = "one\r\ntwo\r\nthree";
check("lines() excludes the CR", lines(CRLF)[0][1], 3);
check("dd takes the whole CRLF break", run(CRLF, 0, ["d", "d"]).text, "two\r\nthree");
check("dd on the last line too", run(CRLF, 10, ["d", "d"]).text, "one\r\ntwo");
check("$ stops before the CR", run(CRLF, 0, ["$"]).at, 3);
check("o keeps CRLF", run(CRLF, 0, ["o"]).text, "one\r\n\r\ntwo\r\nthree");
check("o keeps LF in an LF file", run("one\ntwo", 0, ["o"]).text, "one\n\ntwo");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
