// Runs the site's unit tests with Node's built-in test runner. esbuild (installed with Vite) turns each
// TypeScript test into a plain JavaScript file first, so no extra test framework is needed.
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(web, "node_modules", ".unit-tests");
fs.rmSync(out, { recursive: true, force: true });
const tests = fs.readdirSync(path.join(web, "test")).filter((f) => f.endsWith(".test.ts"));
await build({
  entryPoints: tests.map((f) => path.join(web, "test", f)),
  outdir: out, bundle: true, platform: "node", format: "esm", target: "node20", outExtension: { ".js": ".mjs" },
  alias: { "@": path.join(web, "src") }, external: ["node:*", "react", "react-dom"], logLevel: "warning",
});
const files = fs.readdirSync(out).filter((f) => f.endsWith(".mjs")).map((f) => path.join(out, f));
const r = spawnSync(process.execPath, ["--test", ...files], { stdio: "inherit" });
process.exit(r.status ?? 1);
