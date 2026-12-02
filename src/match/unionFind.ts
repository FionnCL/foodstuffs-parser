/** Disjoint sets over string keys. Clusters are the connected components of the "same product" graph. */
export class UnionFind {
  private readonly parent = new Map<string, string>();

  constructor(keys: Iterable<string>) {
    for (const key of keys) this.parent.set(key, key);
  }

  find(key: string): string {
    const parent = this.parent.get(key);
    if (parent === undefined) throw new Error(`Unknown key: ${key}`);
    if (parent === key) return key;
    const root = this.find(parent);
    this.parent.set(key, root);
    return root;
  }

  union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    // Smaller key becomes the root, so the structure does not depend on call order.
    if (ra < rb) this.parent.set(rb, ra);
    else if (rb < ra) this.parent.set(ra, rb);
  }

  connected(a: string, b: string): boolean {
    return this.find(a) === this.find(b);
  }

  /** Components as sorted key lists, ordered by their first key. */
  groups(): string[][] {
    const byRoot = new Map<string, string[]>();
    for (const key of [...this.parent.keys()].sort()) {
      const root = this.find(key);
      byRoot.set(root, [...(byRoot.get(root) ?? []), key]);
    }
    return [...byRoot.values()];
  }
}
