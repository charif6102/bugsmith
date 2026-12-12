import { test } from "node:test";
import assert from "node:assert/strict";
import { highlightLines, isPython } from "@/lib/highlight";

const kinds = (line: string) => highlightLines([line])[0].filter((t) => t.text.trim()).map((t) => `${t.kind}:${t.text.trim()}`);

test("keywords, names, numbers, strings and comments", () => {
  assert.deepEqual(kinds("def total(items):"), ["kw:def", "fn:total", "txt:(items)", "op::"]);
  assert.deepEqual(kinds('x = 3.5  # price'), ["txt:x", "op:=", "num:3.5", "com:# price"]);
  assert.deepEqual(kinds('print(f"hi {name}")'), ["bi:print", "txt:(", 'str:f"hi {name}"', "txt:)"]);
  assert.deepEqual(kinds("class Cart(Base):"), ["kw:class", "cls:Cart", "txt:(Base)", "op::"]);
  assert.deepEqual(kinds("    @property"), ["dec:@property"]);
  assert.deepEqual(kinds("return self.x"), ["kw:return", "self:self", "txt:.x"]);
});

test("a # inside a string is not a comment, escapes are respected", () => {
  assert.deepEqual(kinds('s = "a # b"'), ["txt:s", "op:=", 'str:"a # b"']);
  assert.deepEqual(kinds("s = 'it\\'s'  # ok"), ["txt:s", "op:=", "str:'it\\'s'", "com:# ok"]);
});

test("triple-quoted strings carry over lines", () => {
  const lines = highlightLines(['doc = """first', "middle # not a comment", 'end""" + x']);
  assert.equal(lines[1][0].kind, "str");
  assert.equal(lines[1].length, 1);
  assert.equal(lines[2][0].kind, "str");
  assert.equal(lines[2][0].text, 'end"""');
  assert.ok(lines[2].some((t) => t.kind === "txt" && t.text.includes("x")));
});

test("the text is never changed, only coloured", () => {
  const src = ['async def f(a: int = 0x1F) -> "str":', "    return a ** 2 if a else None  # done"];
  highlightLines(src).forEach((toks, i) => assert.equal(toks.map((t) => t.text).join(""), src[i]));
  assert.ok(isPython("a/b.py") && isPython("x.pyi") && !isPython("README.md"));
});

import { highlightJsLines, languageOf } from "@/lib/highlight";
const js = (line: string) => highlightJsLines([line])[0].filter((t) => t.text.trim()).map((t) => `${t.kind}:${t.text.trim()}`);

test("JavaScript and TypeScript: keywords, functions, strings, comments", () => {
  assert.deepEqual(js("export function total(items) {"), ["kw:export", "kw:function", "fn:total", "txt:(items) {"]);
  assert.deepEqual(js('const url = `/api/${id}`; // fetch it'), ["kw:const", "txt:url", "op:=", "str:`/api/${id}`", "txt:;", "com:// fetch it"]);
  assert.deepEqual(js("const n: number = this.count + 1;"), ["kw:const", "txt:n", "op::", "txt:number", "op:=", "self:this", "txt:.count", "op:+", "num:1", "txt:;"]);
  assert.deepEqual(js("new Map()"), ["kw:new", "cls:Map", "txt:()"]);
});

test("JavaScript block comments and template strings carry over lines", () => {
  const lines = highlightJsLines(["/* first", "middle 'not a string'", "end */ let x = `a", "b` + y"]);
  assert.equal(lines[1][0].kind, "com");
  assert.equal(lines[2][0].text, "end */");
  assert.equal(lines[3][0].kind, "str");
  assert.equal(lines[3][0].text, "b`");
  const src = ["async function f(a = 'x') { return a?.b ?? 0x1F; }"];
  assert.equal(highlightJsLines(src)[0].map((t) => t.text).join(""), src[0]);   // text never changes
  assert.deepEqual(["a.py", "b.ts", "c.tsx", "d.mjs", "e.css"].map(languageOf), ["py", "js", "js", "js", null]);
});
