// Reads the files a user picks or drops into plain text, keeping only source and settings files.

export type CodeFile = { path: string; content: string };
export type Limits = { files: number; bytes: number; fileBytes: number };
export const DEFAULT_LIMITS: Limits = { files: 200, bytes: 2 * 1024 * 1024, fileBytes: 500 * 1024 };

const TEXT = /\.(py|pyi|pyw|js|mjs|cjs|jsx|ts|mts|cts|tsx|txt|md|rst|toml|cfg|ini|json|ya?ml|csv|tsv|sql|sh|bat|ps1|html|css)$/i;
const CODE = /\.(py|js|mjs|cjs|jsx|ts|mts|cts|tsx)$/i;
const SKIP_DIRS = new Set(["__MACOSX", "__pycache__", ".git", ".hg", ".svn", ".venv", "venv", "env", "node_modules", ".mypy_cache",
  ".pytest_cache", ".ruff_cache", ".tox", ".idea", ".vscode", "dist", "build", "fix_runs", "bugsmith_runs", ".next", ".turbo", "coverage"]);

const MAX_ZIP_BYTES = 200 * 1024 * 1024;

/** Something to read: a picked file, or one entry of a .zip. */
type Picked = { path: string; size: number; text: () => Promise<string> };
const fromFile = (file: File, path: string): Picked => ({ path, size: file.size, text: () => file.text() });

/** A single top folder ("project/...") becomes the project name and is removed from the paths. */
function stripTop(picked: Picked[]): { top: string; picked: Picked[] } {
  const firsts = new Set(picked.map((p) => (p.path.includes("/") ? p.path.split("/")[0] : "")));
  const [top] = firsts;
  if (firsts.size !== 1 || !top) return { top: "", picked };
  return { top, picked: picked.map((p) => ({ ...p, path: p.path.slice(top.length + 1) })) };
}

/** Opens any .zip among the picked files and puts its files in its place. */
async function expandZips(name: string, picked: Picked[], blobs: Map<string, Blob>) {
  const zips = picked.filter((p) => /\.zip$/i.test(p.path) && blobs.has(p.path));
  if (!zips.length) return { name, picked };
  const out = picked.filter((p) => !zips.includes(p));
  let zipName = "";
  for (const z of zips) {
    // a project's source fits in far less; a bigger archive is mostly dependencies or media, and would freeze the tab
    if (blobs.get(z.path)!.size > MAX_ZIP_BYTES) throw new Error("zip_too_large");
    const { unzip } = await import("./unzip");
    const entries = (await unzip(blobs.get(z.path)!)).filter((e) => !e.path.split("/").some((part) => SKIP_DIRS.has(part)));
    const { top, picked: inside } = stripTop(entries);
    zipName ||= top || z.path.split("/").pop()!.replace(/\.zip$/i, "");
    out.push(...inside);
  }
  return { name: zips.length === picked.length ? zipName : name || zipName, picked: out };
}

/** Keeps code files within the limits; anything else is counted as skipped. */
export async function readPicked(picked: Picked[], limits = DEFAULT_LIMITS) {
  const files: CodeFile[] = [];
  let skipped = 0, bytes = 0;
  // code first, so the limits never squeeze out source files in favour of notes
  const sorted = [...picked].sort((a, b) => (CODE.test(a.path) === CODE.test(b.path) ? a.path.localeCompare(b.path) : CODE.test(a.path) ? -1 : 1));
  for (const p of sorted) {
    const parts = p.path.split("/");
    if (!TEXT.test(p.path) || parts.some((x) => SKIP_DIRS.has(x) || x.endsWith(".egg-info")) || p.size > limits.fileBytes
      || files.length >= limits.files || bytes + p.size > limits.bytes) { skipped++; continue; }
    files.push({ path: p.path, content: await p.text() });
    bytes += p.size;
  }
  return { files, skipped };
}

/** Files from an <input>. A folder pick gives "project/sub/a.py": the first part becomes the project name. */
export async function fromInput(list: FileList): Promise<{ name: string; picked: Picked[] }> {
  const all = [...list];
  const rel = all.map((f) => (f.webkitRelativePath || f.name).replace(/\\/g, "/"));
  const top = rel[0]?.includes("/") ? rel[0].split("/")[0] : "";
  const folder = top && rel.every((r) => r.startsWith(top + "/"));
  const picked = all.map((file, i) => fromFile(file, folder ? rel[i].slice(top.length + 1) : file.name));
  const blobs = new Map(picked.map((p, i) => [p.path, all[i] as Blob]));
  return expandZips(folder ? top : all.length === 1 ? all[0].name.replace(/\.[a-z]+$/i, "") : "", picked, blobs);
}

type Entry = FileSystemEntry;
const readAll = (dir: FileSystemDirectoryEntry) => new Promise<Entry[]>((resolve, reject) => {
  const reader = dir.createReader();
  const out: Entry[] = [];
  const next = () => reader.readEntries((batch) => { if (!batch.length) resolve(out); else { out.push(...batch); next(); } }, reject);
  next();
});
const fileOf = (e: FileSystemFileEntry) => new Promise<File>((resolve, reject) => e.file(resolve, reject));

/** Files and folders dropped on the page, walked recursively. One dropped folder becomes the project name. */
export async function fromDrop(items: DataTransferItemList): Promise<{ name: string; picked: Picked[] }> {
  const entries = [...items].map((i) => i.webkitGetAsEntry?.()).filter((e): e is Entry => !!e);
  const picked: Picked[] = [];
  const blobs = new Map<string, Blob>();
  const single = entries.length === 1 && entries[0].isDirectory;
  const walk = async (e: Entry, prefix: string): Promise<void> => {
    if (picked.length > 2000) return;
    if (e.isFile) {
      const file = await fileOf(e as FileSystemFileEntry);
      picked.push(fromFile(file, prefix + e.name));
      blobs.set(prefix + e.name, file);
    }
    else if (e.isDirectory && !SKIP_DIRS.has(e.name)) {
      for (const child of await readAll(e as FileSystemDirectoryEntry)) await walk(child, prefix + e.name + "/");
    }
  };
  if (single) {
    for (const child of await readAll(entries[0] as FileSystemDirectoryEntry)) await walk(child, "");
    return expandZips(entries[0].name, picked, blobs);
  }
  for (const e of entries) await walk(e, "");
  return expandZips(picked.length === 1 ? picked[0].path.split("/").pop()!.replace(/\.[a-z]+$/i, "") : "", picked, blobs);
}

export const formatSize = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

export const EXAMPLE_CODE = `def average(numbers):
    """Return the average of a list of numbers. An empty list gives 0."""
    total = 0
    for n in numbers:
        total += n
    return total / len(numbers)


def percent(part, whole):
    """Return part as a percentage of whole, rounded to one decimal."""
    return round(part / whole * 100, 1)


if __name__ == "__main__":
    print(average([4, 8, 15]))
    print(average([]))
`;
