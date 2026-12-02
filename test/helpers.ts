import { join } from "node:path";
import type { FileSystem } from "../src/fs.ts";
import type { Listing } from "../src/types.ts";

/** In-memory FileSystem. Directories exist implicitly when some file lives under them. */
export function memFs(files: Record<string, string>): FileSystem {
  const normalised = new Map(Object.entries(files).map(([path, content]) => [join(path), content]));
  const notFound = (path: string): Error => Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
  return {
    readText: (path) => {
      const content = normalised.get(join(path));
      return content === undefined ? Promise.reject(notFound(path)) : Promise.resolve(content);
    },
    listDir: (path) => {
      const prefix = `${join(path)}/`;
      const children = new Set<string>();
      for (const file of normalised.keys()) {
        if (file.startsWith(prefix)) children.add(file.slice(prefix.length).split("/")[0] as string);
      }
      return children.size === 0 ? Promise.reject(notFound(path)) : Promise.resolve([...children]);
    },
  };
}

export function listing(overrides: Partial<Listing> & Pick<Listing, "id" | "title">): Listing {
  return {
    source: "test-source",
    extractedVia: "dom-heuristic",
    brand: null,
    size: null,
    category: null,
    price: null,
    url: null,
    ...overrides,
  };
}

/** Collects everything written, for asserting on CLI output. */
export function sink(): { write(chunk: string): void; text(): string } {
  const chunks: string[] = [];
  return { write: (chunk) => void chunks.push(chunk), text: () => chunks.join("") };
}
