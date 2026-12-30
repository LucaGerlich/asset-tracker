/** Read a ZIP with the `unzip` command, not with a parser of our own. */
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

/** The files of an archive by their path. Throws for a broken archive. */
export function unzip(zip: Uint8Array): Map<string, Buffer> {
  const folder = mkdtempSync(join(tmpdir(), "unzip-"));
  try {
    const archive = join(folder, "archive.zip");
    const content = join(folder, "content");
    writeFileSync(archive, zip);
    execFileSync("unzip", ["-q", archive, "-d", content], { stdio: "pipe" });
    const files = new Map<string, Buffer>();
    const walk = (directory: string) => {
      for (const name of readdirSync(directory)) {
        const full = join(directory, name);
        if (statSync(full).isDirectory()) walk(full);
        else files.set(relative(content, full), readFileSync(full));
      }
    };
    walk(content);
    return files;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export function jsonIn<T>(files: Map<string, Buffer>, path: string): T {
  const file = files.get(path);
  if (!file) throw new Error(`${path} is not in the archive`);
  return JSON.parse(file.toString("utf8")) as T;
}
