import { test } from "node:test";
import assert from "node:assert/strict";
import { collapse, compareRows, countChanges } from "@/lib/linediff";

test("a changed line faces its replacement, with the changed part marked", () => {
  const rows = compareRows("a = 1\nb = old_value\nc = 3\n", "a = 1\nb = new_value\nc = 3\n");
  assert.equal(rows.length, 3);
  const [left, right] = [rows[1].left!, rows[1].right!];
  assert.equal(left.kind, "del");
  assert.equal(right.kind, "add");
  assert.equal(left.text.slice(...left.hl!), "old");
  assert.equal(right.text.slice(...right.hl!), "new");
  assert.deepEqual(countChanges(rows), { added: 1, removed: 1 });
});

test("added and removed lines line up, new and deleted files", () => {
  const rows = compareRows("x\ny\n", "x\ninserted\ny\n");
  assert.deepEqual(rows.map((r) => [r.left?.kind ?? null, r.right?.kind ?? null]), [["same", "same"], [null, "add"], ["same", "same"]]);
  assert.ok(compareRows(null, "new\nfile").every((r) => r.left === null && r.right?.kind === "add"));
  assert.ok(compareRows("gone", null).every((r) => r.right === null && r.left?.kind === "del"));
  assert.deepEqual(compareRows("same\r\nlines", "same\nlines").map((r) => r.left?.kind), ["same", "same"]);  // Windows line endings
});

test("long unchanged stretches fold away, short ones stay", () => {
  const lines = Array.from({ length: 40 }, (_, i) => `line ${i}`);
  const after = [...lines]; after[20] = "changed";
  const blocks = collapse(compareRows(lines.join("\n"), after.join("\n")));
  assert.deepEqual(blocks.map((b) => [b.kind, b.rows.length]), [["gap", 17], ["rows", 7], ["gap", 16]]);
  const small = collapse(compareRows("a\nb\nc\nd\ne", "a\nb\nc\nd\nX"));
  assert.ok(small.every((b) => b.kind === "rows"));   // a 1-line gap is shown, not folded
});

test("very large files still compare (as one replaced block)", () => {
  const big = (tag: string) => Array.from({ length: 2500 }, (_, i) => `${tag} ${i}`).join("\n");
  const rows = compareRows(big("a"), big("b"));
  assert.deepEqual(countChanges(rows), { added: 2500, removed: 2500 });
});
