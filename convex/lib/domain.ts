import { v, type Infer } from "convex/values";

export const STORE_IDS = [
  "steam",
  "epic",
  "gog",
  "playstation",
  "xbox",
  "nintendo",
  "itch",
  "ea",
  "ubisoft",
  "other",
] as const;

export const storeIdValidator = v.union(
  v.literal("steam"),
  v.literal("epic"),
  v.literal("gog"),
  v.literal("playstation"),
  v.literal("xbox"),
  v.literal("nintendo"),
  v.literal("itch"),
  v.literal("ea"),
  v.literal("ubisoft"),
  v.literal("other"),
);

export type StoreId = Infer<typeof storeIdValidator>;

export const LINKABLE_STORES = ["steam", "gog", "epic"] as const;

export const linkableStoreValidator = v.union(
  v.literal("steam"),
  v.literal("gog"),
  v.literal("epic"),
);

export type LinkableStoreId = Infer<typeof linkableStoreValidator>;

export const LINKABLE_STORE_SET: ReadonlySet<StoreId> = new Set(LINKABLE_STORES);

export const BULK_IMPORTABLE_STORES: readonly StoreId[] = STORE_IDS.filter(
  (store) => !LINKABLE_STORE_SET.has(store),
);

export const importJobTypeValidator = v.union(
  v.literal("bulk"),
  v.literal("steam"),
  v.literal("gog"),
  v.literal("epic"),
);

export type ImportJobType = Infer<typeof importJobTypeValidator>;

export const GAME_STATUSES = [
  "backlog",
  "playing",
  "completed",
  "dropped",
  "wishlist",
] as const;

export const gameStatusValidator = v.union(
  v.literal("backlog"),
  v.literal("playing"),
  v.literal("completed"),
  v.literal("dropped"),
  v.literal("wishlist"),
);

export type GameStatus = Infer<typeof gameStatusValidator>;

export const rawgLinkStateValidator = v.union(
  v.literal("auto"),
  v.literal("manual"),
  v.literal("unlinked"),
);

export type RawgLinkState = Infer<typeof rawgLinkStateValidator>;

export const customGameMetadataValidator = v.object({
  name: v.optional(v.string()),
  backgroundImage: v.optional(v.string()),
  released: v.optional(v.string()),
  platforms: v.optional(v.array(v.string())),
  genres: v.optional(v.array(v.string())),
  developers: v.optional(v.array(v.string())),
  publishers: v.optional(v.array(v.string())),
  description: v.optional(v.string()),
  website: v.optional(v.string()),
});

export type CustomGameMetadata = Infer<typeof customGameMetadataValidator>;

export const storeGameMetadataValidator = v.object({
  description: v.optional(v.string()),
  released: v.optional(v.string()),
  platforms: v.optional(v.array(v.string())),
  genres: v.optional(v.array(v.string())),
  developers: v.optional(v.array(v.string())),
  publishers: v.optional(v.array(v.string())),
  metacritic: v.optional(v.number()),
  website: v.optional(v.string()),
});

export type StoreGameMetadata = Infer<typeof storeGameMetadataValidator>;

export const normalizedGameValidator = v.object({
  rawgId: v.number(),
  name: v.string(),
  slug: v.string(),
  normalizedName: v.optional(v.string()),
  steamAppId: v.optional(v.number()),
  gogId: v.optional(v.string()),
  epicAppName: v.optional(v.string()),
  backgroundImage: v.optional(v.string()),
  released: v.optional(v.string()),
  rating: v.optional(v.number()),
  metacritic: v.optional(v.number()),
  platforms: v.array(v.string()),
  genres: v.array(v.string()),
  developers: v.array(v.string()),
  publishers: v.array(v.string()),
  esrbRating: v.optional(v.string()),
  playtime: v.optional(v.number()),
  description: v.optional(v.string()),
  website: v.optional(v.string()),
  tags: v.array(v.string()),
});

export type NormalizedGameInput = Infer<typeof normalizedGameValidator>;

/**
 * Normalizes a game title for cache matching across providers (e.g. Steam -> RAWG).
 * Strips trademark/copyright marks and collapses punctuation/whitespace.
 */
export function normalizeGameName(name: string): string {
  return name
    .replace(/[™®©]/g, "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Returns true when two game titles match exactly after standard normalization
 * (stripping trademark marks, accents, case, and punctuation spacing), without
 * stripping edition suffixes or words.
 */
export function isExactGameNameMatch(a: string, b: string): boolean {
  const normA = normalizeGameName(a);
  const normB = normalizeGameName(b);
  return normA.length > 0 && normA === normB;
}

const EDITION_SUFFIX_PATTERN =
  /\b(?:game of the year|goty|definitive|enhanced|complete|ultimate|deluxe|standard|gold|premium|legendary|anniversary|special|collector s|collectors|directors cut|director s cut|remastered|remake|hd|edition|pc|windows|steam)\b/g;

/**
 * Normalizes a title with common storefront edition suffixes stripped, for fuzzy matching.
 */
export function normalizeCoreGameName(name: string): string {
  const base = normalizeGameName(name);
  const stripped = base
    .replace(EDITION_SUFFIX_PATTERN, " ")
    .replace(/\s+/g, " ")
    .trim();
  return stripped || base;
}

const ROMAN_NUMERAL_TO_ARABIC: Record<string, string> = {
  ii: "2",
  iii: "3",
  iv: "4",
  v: "5",
  vi: "6",
  vii: "7",
  viii: "8",
  ix: "9",
  x: "10",
};

function extractSequelMarkers(normalized: string): string[] {
  const markers: string[] = [];
  for (const token of normalized.split(" ")) {
    if (/^\d+$/.test(token) && token.length <= 2) {
      markers.push(token);
    } else if (ROMAN_NUMERAL_TO_ARABIC[token]) {
      markers.push(ROMAN_NUMERAL_TO_ARABIC[token]);
    }
  }
  return markers;
}

/**
 * Scores title similarity between a storefront title and a candidate RAWG title in [0, 1].
 * Guards against sequel mismatches (e.g. "Portal 2" vs "Portal") and unrelated partial matches.
 */
export function scoreTitleSimilarity(query: string, candidate: string): number {
  const normA = normalizeGameName(query);
  const normB = normalizeGameName(candidate);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  const coreA = normalizeCoreGameName(query);
  const coreB = normalizeCoreGameName(candidate);
  if (coreA === coreB) return 0.96;

  // Reject clear sequel number mismatches (e.g., "Portal 2" vs "Portal", "Witcher 2" vs "Witcher 3")
  const seqA = extractSequelMarkers(coreA);
  const seqB = extractSequelMarkers(coreB);
  if (seqA.join(",") !== seqB.join(",")) {
    return 0.15;
  }

  const tokensA = coreA.split(" ").filter(Boolean);
  const tokensB = coreB.split(" ").filter(Boolean);
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);

  let intersection = 0;
  for (const t of setA) {
    if (setB.has(t)) intersection += 1;
  }

  if (intersection === 0) return 0;

  // Sørensen–Dice coefficient on unique tokens
  const dice = (2 * intersection) / (setA.size + setB.size);

  // Boost slightly when one core title is a clean prefix/substring of the other with >= 2 tokens
  if (
    intersection >= 2 &&
    (coreA.startsWith(`${coreB} `) ||
      coreB.startsWith(`${coreA} `) ||
      coreA.endsWith(` ${coreB}`) ||
      coreB.endsWith(` ${coreA}`))
  ) {
    return Math.min(0.92, Math.max(dice, 0.78));
  }

  return dice;
}

export const RAWG_AUTO_MATCH_THRESHOLD = 0.72;

export function sanitizeStringList(values?: readonly string[]): string[] | undefined {
  if (values === undefined) return undefined;
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const raw of values) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(trimmed);
  }
  return cleaned;
}

export function sanitizeCustomMetadata(
  input?: CustomGameMetadata | null,
): CustomGameMetadata | undefined {
  if (!input) return undefined;
  const cleaned: CustomGameMetadata = {};
  if (input.name?.trim()) cleaned.name = input.name.trim();
  if (input.backgroundImage?.trim()) {
    cleaned.backgroundImage = input.backgroundImage.trim();
  }
  if (input.released?.trim()) cleaned.released = input.released.trim();
  if (input.description?.trim()) cleaned.description = input.description.trim();
  if (input.website?.trim()) cleaned.website = input.website.trim();
  const platforms = sanitizeStringList(input.platforms);
  if (platforms && platforms.length > 0) cleaned.platforms = platforms;
  const genres = sanitizeStringList(input.genres);
  if (genres && genres.length > 0) cleaned.genres = genres;
  const developers = sanitizeStringList(input.developers);
  if (developers && developers.length > 0) cleaned.developers = developers;
  const publishers = sanitizeStringList(input.publishers);
  if (publishers && publishers.length > 0) cleaned.publishers = publishers;

  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
}

export function normalizeStores(stores: readonly StoreId[]): StoreId[] {
  const unique = new Set<StoreId>(stores);
  return STORE_IDS.filter((id) => unique.has(id));
}

export function mergeStores(
  existing: readonly StoreId[],
  incoming: readonly StoreId[],
): StoreId[] {
  return normalizeStores([...existing, ...incoming]);
}

export type LegacyStoreFields = {
  stores?: StoreId[];
  ownedOnSteam?: boolean;
  ownedOnEpic?: boolean;
  ownedOnGog?: boolean;
};

/**
 * Resolves effective stores for a userGames row, transparently supporting
 * both the new `stores` array and legacy `ownedOn*` boolean flags.
 */
export function getEffectiveStores(row: LegacyStoreFields): StoreId[] {
  if (row.stores !== undefined) {
    return normalizeStores(row.stores);
  }
  const derived: StoreId[] = [];
  if (row.ownedOnSteam) derived.push("steam");
  if (row.ownedOnEpic) derived.push("epic");
  if (row.ownedOnGog) derived.push("gog");
  return derived;
}
