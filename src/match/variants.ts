import { packsEquivalent, primaryMeasure, type Pack } from "../normalize/size.ts";
import { compareStrings } from "../text.ts";

export type VariantKind = "multipack" | "pack-size";

export interface VariantRole {
  role: "base" | "variant";
  variantKind?: VariantKind;
}

export interface PackedMember {
  key: string;
  pack: Pack | null;
}

interface PackGroup {
  pack: Pack;
  keys: string[];
}

/**
 * Within one product cluster, decides which listings are the base product and which are variants.
 * Listings with equivalent packs form a group. The base group is the single-unit one sold by the most sources
 * (then the smallest size). Every other group is a variant: "multipack" if the unit count differs from the base,
 * otherwise "pack-size". Listings with no parseable size are assumed to be the base rather than guessed at.
 */
export function assignVariants(members: readonly PackedMember[]): Map<string, VariantRole> {
  const sorted = [...members].sort((x, y) => compareStrings(x.key, y.key));
  const groups: PackGroup[] = [];
  for (const { key, pack } of sorted) {
    if (pack === null) continue;
    const group = groups.find((g) => packsEquivalent(g.pack, pack));
    if (group) group.keys.push(key);
    else groups.push({ pack, keys: [key] });
  }

  const base = [...groups].sort(
    (x, y) =>
      Number(y.pack.count === 1) - Number(x.pack.count === 1) ||
      y.keys.length - x.keys.length ||
      primaryMeasure(x.pack) - primaryMeasure(y.pack),
  )[0];

  const roles = new Map<string, VariantRole>();
  for (const { key } of sorted) roles.set(key, { role: "base" });
  for (const group of groups) {
    if (group === base) continue;
    const variantKind: VariantKind = group.pack.count === (base as PackGroup).pack.count ? "pack-size" : "multipack";
    for (const key of group.keys) roles.set(key, { role: "variant", variantKind });
  }
  return roles;
}
