import { readdir, readFile } from "node:fs/promises";

/** The only I/O the pipeline needs; injected so adapters and the CLI can be tested against in-memory files. */
export interface FileSystem {
  readText(path: string): Promise<string>;
  listDir(path: string): Promise<string[]>;
}

export const nodeFs: FileSystem = {
  readText: (path) => readFile(path, "utf8"),
  listDir: (path) => readdir(path),
};

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
