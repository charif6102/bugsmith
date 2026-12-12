import { test } from "node:test";
import assert from "node:assert/strict";
import { readPicked } from "@/lib/read-files";
import { codeLines, fixPrice, pythonLines, DEFAULT_PRICING } from "@/lib/pricing";
import { unzip } from "@/lib/unzip";
import { makeZip } from "@/lib/zip";

const pick = (path: string, content: string) => ({ path, size: content.length, text: async () => content });
// A real .zip made by Python's zipfile (deflated entries, a folder entry, a venv to skip)
const FIXTURE = Buffer.from("UEsDBBQAAAAIAAWBjF1o5e3aKQAAAIACAAALAAAAcHJvai9hcHAucHlLSU1TSExJ0UjUUUjStOJSUFBQKEotKS3KU0hU0FZI4koZlR+Vp6E8AFBLAwQUAAAACAAFgYxdhqYQNgcAAAAFAAAADgAAAHByb2ovUkVBRE1FLm1ky0jNyckHAFBLAwQUAAAACAAFgYxdOZz7BgYAAAAEAAAADgAAAHByb2ovdmVudi94LnB5yyrNywYAUEsDBBQAAAAIAAWBjF0AAAAAAgAAAAAAAAAJAAAAcHJvai9zdWIvAwBQSwECFAMUAAAACAAFgYxdaOXt2ikAAACAAgAACwAAAAAAAAAAAAAAgAEAAAAAcHJvai9hcHAucHlQSwECFAMUAAAACAAFgYxdhqYQNgcAAAAFAAAADgAAAAAAAAAAAAAAgAFSAAAAcHJvai9SRUFETUUubWRQSwECFAMUAAAACAAFgYxdOZz7BgYAAAAEAAAADgAAAAAAAAAAAAAAgAGFAAAAcHJvai92ZW52L3gucHlQSwECFAMUAAAACAAFgYxdAAAAAAIAAAAAAAAACQAAAAAAAAAAABAA/UG3AAAAcHJvai9zdWIvUEsFBgAAAAAEAAQA6AAAAOAAAAAAAA==", "base64");

test("only code within the limits is kept; environments and other files are left out", async () => {
  const { files, skipped } = await readPicked([
    pick("app.py", "x = 1"), pick("venv/lib.py", "junk"), pick("logo.png", "bin"), pick("notes.md", "hi"),
    pick("big.py", "x".repeat(600 * 1024)), pick("__MACOSX/._app.py", "junk"),
  ]);
  assert.deepEqual(files.map((f) => f.path), ["app.py", "notes.md"]);
  assert.equal(skipped, 4);
  const many = await readPicked(Array.from({ length: 5 }, (_, i) => pick(`f${i}.py`, "x")), { files: 3, bytes: 1e6, fileBytes: 1e6 });
  assert.equal(many.files.length, 3);
});

test("a zip from another tool opens, including compressed files", async () => {
  const entries = await unzip(new Blob([FIXTURE]));
  assert.deepEqual(entries.map((e) => e.path).sort(), ["proj/README.md", "proj/app.py", "proj/venv/x.py"]);
  const app = entries.find((e) => e.path === "proj/app.py")!;
  assert.match(await app.text(), /^def add\(a, b\):/);
  assert.equal((await app.text()).length, app.size);
});

test("our own zip download opens again with the same content", async () => {
  const files = [{ path: "pkg/é.py", content: "print('héllo')\n" }, { path: "main.py", content: "" }];
  const back = await unzip(makeZip(files));
  assert.deepEqual(await Promise.all(back.map(async (e) => [e.path, await e.text()])), files.map((f) => [f.path, f.content]));
});

test("JavaScript and TypeScript projects are kept and counted; node_modules is not", async () => {
  const { files } = await readPicked([pick("src/app.ts", "let a = 1;\n\nlet b = 2;"), pick("index.js", "x"), pick("node_modules/lib/i.js", "junk"),
    pick("package.json", "{}"), pick(".next/cache.js", "junk")]);
  assert.deepEqual(files.map((f) => f.path), ["index.js", "src/app.ts", "package.json"]);
  assert.equal(codeLines(files), 3);
});

test("price follows the size of the Python code", () => {
  const code = (n: number) => [{ path: "a.py", content: "x = 1\n\n".repeat(n) }, { path: "b.md", content: "t\n".repeat(9999) }];
  assert.equal(pythonLines(code(13)), 13);
  assert.equal(fixPrice(DEFAULT_PRICING, "nim:auto", false, 13), 1);
  assert.equal(fixPrice(DEFAULT_PRICING, "nim:auto", false, 566), 2);
  assert.equal(fixPrice(DEFAULT_PRICING, "nim:auto", true, 566), 6);
  assert.equal(fixPrice(DEFAULT_PRICING, "nim:auto", false, 99999), 8);
  assert.equal(fixPrice(DEFAULT_PRICING, "ollama/qwen2.5-coder:7b", true, 99999), 0);
});
