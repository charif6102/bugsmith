// Reads the files a user picks or drops into plain text, keeping only source and settings files.

export type CodeFile = { path: string; content: string };
export type Limits = { files: number; bytes: number; fileBytes: number };
export const DEFAULT_LIMITS: Limits = { files: 200, bytes: 2 * 1024 * 1024, fileBytes: 500 * 1024 };

const TEXT = /\.(py|pyi|pyw|txt|md|rst|toml|cfg|ini|json|ya?ml|csv|tsv|sql|sh|bat|ps1)$/i;
const SKIP_DIRS = new Set(["__pycache__", ".git", ".hg", ".svn", ".venv", "venv", "env", "node_modules", ".mypy_cache",
  ".pytest_cache", ".ruff_cache", ".tox", ".idea", ".vscode", "dist", "build", "fix_runs", "bugsmith_runs"]);

type Picked = { file: File; path: string };

/** Keeps code files within the limits; anything else is counted as skipped. */
export async function readPicked(picked: Picked[], limits = DEFAULT_LIMITS) {
  const files: CodeFile[] = [];
  let skipped = 0, bytes = 0;
  const sorted = [...picked].sort((a, b) => (a.path.endsWith(".py") === b.path.endsWith(".py") ? a.path.localeCompare(b.path) : a.path.endsWith(".py") ? -1 : 1));
  for (const { file, path } of sorted) {
    const parts = path.split("/");
    if (!TEXT.test(path) || parts.some((p) => SKIP_DIRS.has(p) || p.endsWith(".egg-info")) || file.size > limits.fileBytes
      || files.length >= limits.files || bytes + file.size > limits.bytes) { skipped++; continue; }
    files.push({ path, content: await file.text() });
    bytes += file.size;
  }
  return { files, skipped };
}

/** Files from an <input>. A folder pick gives "project/sub/a.py": the first part becomes the project name. */
export function fromInput(list: FileList): { name: string; picked: Picked[] } {
  const all = [...list];
  const rel = all.map((f) => (f.webkitRelativePath || f.name).replace(/\\/g, "/"));
  const top = rel[0]?.includes("/") ? rel[0].split("/")[0] : "";
  const folder = top && rel.every((r) => r.startsWith(top + "/"));
  return {
    name: folder ? top : all.length === 1 ? all[0].name.replace(/\.py$/, "") : "",
    picked: all.map((file, i) => ({ file, path: folder ? rel[i].slice(top.length + 1) : file.name })),
  };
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
  const single = entries.length === 1 && entries[0].isDirectory;
  const walk = async (e: Entry, prefix: string): Promise<void> => {
    if (picked.length > 2000) return;
    if (e.isFile) picked.push({ file: await fileOf(e as FileSystemFileEntry), path: prefix + e.name });
    else if (e.isDirectory && !SKIP_DIRS.has(e.name)) {
      for (const child of await readAll(e as FileSystemDirectoryEntry)) await walk(child, prefix + e.name + "/");
    }
  };
  if (single) {
    for (const child of await readAll(entries[0] as FileSystemDirectoryEntry)) await walk(child, "");
    return { name: entries[0].name, picked };
  }
  for (const e of entries) await walk(e, "");
  return { name: picked.length === 1 ? picked[0].file.name.replace(/\.py$/, "") : "", picked };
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
