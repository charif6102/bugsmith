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
