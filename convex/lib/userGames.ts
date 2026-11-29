import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import {
  getEffectiveStores,
  isExactGameNameMatch,
  mergeStores,
  normalizeGameName,
  normalizeStores,
  sanitizeCustomMetadata,
  type CustomGameMetadata,
  type GameStatus,
  type LinkableStoreId,
  type NormalizedGameInput,
  type RawgLinkState,
  type StoreGameMetadata,
  type StoreId,
} from "./domain";

export interface UpsertGameForUserParams {
  userId: Id<"users">;
  game: NormalizedGameInput;
  stores?: StoreId[];
  storeMergeMode?: "merge" | "replace";
  status?: GameStatus;
  playtimeMinutes?: number;
  gogId?: string;
  epicAppName?: string;
  rawgLinkState?: RawgLinkState;
  linkConfirmed?: boolean;
  storeItem?: StoreEntitlementInput;
}

export interface StoreEntitlementInput {
  store: LinkableStoreId;
  externalId: string;
  storeTitle: string;
  storeImageUrl?: string;
  storeMetadata?: StoreGameMetadata;
  playtimeMinutes?: number;
  steamAppId?: number;
  gogId?: string;
  epicAppName?: string;
}

export function resolveRawgLinkState(
  userGame: Pick<Doc<"userGames">, "gameId" | "rawgLinkState">,
): RawgLinkState {
  if (userGame.rawgLinkState) return userGame.rawgLinkState;
  return userGame.gameId ? "auto" : "unlinked";
}

export function resolveLinkConfirmed(
  userGame: Pick<
    Doc<"userGames">,
    "gameId" | "rawgLinkState" | "linkConfirmed"
  >,
  game: Pick<Doc<"games">, "name"> | null,
  storeItems: readonly Pick<Doc<"userStoreItems">, "storeTitle">[],
): boolean {
  if (userGame.linkConfirmed !== undefined) {
    return userGame.linkConfirmed;
  }
  if (userGame.rawgLinkState === "manual") {
    return true;
  }
  if (!game) {
    return false;
  }
  if (storeItems.length > 0) {
    return storeItems.every((item) =>
      isExactGameNameMatch(item.storeTitle, game.name),
    );
  }
  return false;
}

export function mergeStoreMetadata(
  existing?: StoreGameMetadata,
  incoming?: StoreGameMetadata,
): StoreGameMetadata | undefined {
  if (!existing && !incoming) return undefined;
  const merged: StoreGameMetadata = {
    ...(existing ?? {}),
  };
  if (incoming) {
    if (incoming.description) merged.description = incoming.description;
    if (incoming.released) merged.released = incoming.released;
    if (incoming.platforms && incoming.platforms.length > 0) {
      merged.platforms = incoming.platforms;
    }
    if (incoming.genres && incoming.genres.length > 0) {
      merged.genres = incoming.genres;
    }
    if (incoming.developers && incoming.developers.length > 0) {
      merged.developers = incoming.developers;
    }
    if (incoming.publishers && incoming.publishers.length > 0) {
      merged.publishers = incoming.publishers;
    }
    if (incoming.metacritic !== undefined) {
      merged.metacritic = incoming.metacritic;
    }
    if (incoming.website) merged.website = incoming.website;
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

function aggregateStoreItemsMetadata(storeItems: readonly Doc<"userStoreItems">[]) {
  let firstTitle: string | undefined;
  let firstImageUrl: string | undefined;
  let description: string | undefined;
  let released: string | undefined;
  let metacritic: number | undefined;
  let website: string | undefined;
  const platformSet = new Set<string>();
  const genreSet = new Set<string>();
  const developerSet = new Set<string>();
  const publisherSet = new Set<string>();
  const storeTitles: string[] = [];
  const seenTitles = new Set<string>();

  for (const item of storeItems) {
    if (!firstTitle && item.storeTitle.trim()) {
      firstTitle = item.storeTitle.trim();
    }
    const titleKey = item.storeTitle.trim().toLowerCase();
    if (titleKey && !seenTitles.has(titleKey)) {
      seenTitles.add(titleKey);
      storeTitles.push(item.storeTitle.trim());
    }
    if (!firstImageUrl && item.storeImageUrl) {
      firstImageUrl = item.storeImageUrl;
    }
    const meta = item.storeMetadata;
    if (!meta) continue;
    if (!description && meta.description) description = meta.description;
    if (!released && meta.released) released = meta.released;
    if (metacritic === undefined && meta.metacritic !== undefined) {
      metacritic = meta.metacritic;
    }
    if (!website && meta.website) website = meta.website;
    for (const p of meta.platforms ?? []) platformSet.add(p);
    for (const g of meta.genres ?? []) genreSet.add(g);
    for (const d of meta.developers ?? []) developerSet.add(d);
    for (const pub of meta.publishers ?? []) publisherSet.add(pub);
  }

  return {
    firstTitle,
    firstImageUrl,
    storeTitles,
    description,
    released,
    metacritic,
    website,
    platforms: Array.from(platformSet),
    genres: Array.from(genreSet),
    developers: Array.from(developerSet),
    publishers: Array.from(publisherSet),
  };
}

export function resolvePlaytimeMinutes(
  userGame: Pick<Doc<"userGames">, "playtimeMinutes">,
  storeItems: readonly Pick<Doc<"userStoreItems">, "playtimeMinutes">[],
): number | undefined {
  let hasStorePlaytime = false;
  let storeTotal = 0;
  for (const item of storeItems) {
    if (item.playtimeMinutes !== undefined) {
      hasStorePlaytime = true;
      storeTotal += item.playtimeMinutes;
    }
  }
  if (hasStorePlaytime) {
    return storeTotal;
  }
  return userGame.playtimeMinutes;
}

export interface ResolvedUserGameDisplay {
  _id: Id<"userGames">;
  gameId?: Id<"games">;
  rawgId?: number;
  rawgLinkState: RawgLinkState;
  linkConfirmed: boolean;
  rawgName?: string;
  name: string;
  slug: string;
  backgroundImage?: string;
  released?: string;
  rating?: number;
  metacritic?: number;
  platforms: string[];
  genres: string[];
  developers: string[];
  publishers: string[];
  esrbRating?: string;
  playtime?: number;
  description?: string;
  website?: string;
  tags: string[];
  metadataUpdatedAt?: number;
  userAddedAt: number;
  stores: StoreId[];
  status?: GameStatus;
  userRating?: number;
  notes?: string;
  playtimeMinutes?: number;
  steamAppId?: number;
  gogId?: string;
  epicAppName?: string;
  storeTitles: string[];
  storeItemsCount: number;
  customMetadata?: CustomGameMetadata;
}

/**
 * Resolves display metadata for a canonical `userGames` row using the layered
 * fallback chain:
 * 1. User custom metadata overrides (`userGame.customMetadata`)
 * 2. Linked RAWG catalog metadata (`game`)
 * 3. Linked storefront entitlements (`storeItems`)
 */
export function resolveUserGameDisplay(
  userGame: Doc<"userGames">,
  game: Doc<"games"> | null,
  storeItems: readonly Doc<"userStoreItems">[],
): ResolvedUserGameDisplay {
  const custom = userGame.customMetadata;
  const storeAgg = aggregateStoreItemsMetadata(storeItems);
  const rawgLinkState = resolveRawgLinkState(userGame);
  const linkConfirmed = resolveLinkConfirmed(userGame, game, storeItems);

  const name =
    custom?.name?.trim() ||
    game?.name ||
    storeAgg.firstTitle ||
    "Untitled Game";

  const slug =
    game?.slug ||
    normalizeGameName(name).replace(/\s+/g, "-") ||
    String(userGame._id);

  const backgroundImage =
    custom?.backgroundImage || game?.backgroundImage || storeAgg.firstImageUrl;

  const released = custom?.released || game?.released || storeAgg.released;
  const rating = game?.rating;
  const metacritic = game?.metacritic ?? storeAgg.metacritic;

  const platforms =
    custom?.platforms && custom.platforms.length > 0
      ? custom.platforms
      : game && game.platforms.length > 0
        ? game.platforms
        : storeAgg.platforms;

  const genres =
    custom?.genres && custom.genres.length > 0
      ? custom.genres
      : game && game.genres.length > 0
        ? game.genres
        : storeAgg.genres;

  const developers =
    custom?.developers && custom.developers.length > 0
      ? custom.developers
      : game && game.developers.length > 0
        ? game.developers
        : storeAgg.developers;

  const publishers =
    custom?.publishers && custom.publishers.length > 0
      ? custom.publishers
      : game && game.publishers.length > 0
        ? game.publishers
        : storeAgg.publishers;

  const description =
    custom?.description || game?.description || storeAgg.description;
  const website = custom?.website || game?.website || storeAgg.website;

  const storeItemStores = storeItems.map((i) => i.store);
  const stores = mergeStores(getEffectiveStores(userGame), storeItemStores);

  const gogItem = storeItems.find((i) => i.store === "gog");
  const epicItem = storeItems.find((i) => i.store === "epic");
  const steamItem = storeItems.find((i) => i.store === "steam");

  const gogId =
    userGame.gogId ?? gogItem?.gogId ?? gogItem?.externalId ?? game?.gogId;
  const epicAppName =
    userGame.epicAppName ?? epicItem?.epicAppName ?? game?.epicAppName;
  const steamAppId = steamItem?.steamAppId ?? game?.steamAppId;

  const playtimeMinutes = resolvePlaytimeMinutes(userGame, storeItems);

  return {
    _id: userGame._id,
    gameId: game?._id,
    rawgId: game?.rawgId,
    rawgLinkState,
    linkConfirmed,
    rawgName: game?.name,
    name,
    slug,
    backgroundImage,
    released,
    rating,
    metacritic,
    platforms,
    genres,
    developers,
    publishers,
    esrbRating: game?.esrbRating,
    playtime: game?.playtime,
    description,
    website,
    tags: game?.tags ?? [],
    metadataUpdatedAt: game?.metadataUpdatedAt,
    userAddedAt: userGame.addedAt,
    stores,
    status: userGame.status,
    userRating: userGame.userRating,
    notes: userGame.notes,
    playtimeMinutes,
    steamAppId,
    gogId,
    epicAppName,
    storeTitles: storeAgg.storeTitles,
    storeItemsCount: storeItems.length,
    customMetadata: custom,
  };
}

/**
 * Ensures a pure RAWG metadata document exists in the shared `games` cache.
 * Does NOT stamp storefront IDs onto shared `games` docs to prevent cache poisoning.
 */
export async function ensureGameDocument(
  ctx: MutationCtx,
  game: NormalizedGameInput,
): Promise<Id<"games">> {
  const normalizedName = game.normalizedName ?? normalizeGameName(game.name);
  const existing = await ctx.db
    .query("games")
    .withIndex("by_rawg_id", (q) => q.eq("rawgId", game.rawgId))
    .unique();

  if (existing) {
    if (!existing.normalizedName && normalizedName) {
      await ctx.db.patch(existing._id, { normalizedName });
    }
    return existing._id;
  }

  const now = Date.now();
  return await ctx.db.insert("games", {
    rawgId: game.rawgId,
    name: game.name,
    slug: game.slug,
    normalizedName,
    backgroundImage: game.backgroundImage,
    released: game.released,
    rating: game.rating,
    metacritic: game.metacritic,
    platforms: game.platforms,
    genres: game.genres,
    developers: game.developers,
    publishers: game.publishers,
    esrbRating: game.esrbRating,
    playtime: game.playtime,
    description: game.description,
    website: game.website,
    tags: game.tags,
    addedAt: now,
    metadataUpdatedAt: now,
  });
}

async function syncUserGameSummaryFromStoreItems(
  ctx: MutationCtx,
  userGame: Doc<"userGames">,
  extra?: {
    storesToMerge?: readonly StoreId[];
    storeMergeMode?: "merge" | "replace";
    status?: GameStatus;
    gogId?: string;
    epicAppName?: string;
    playtimeMinutes?: number;
  },
): Promise<void> {
  const storeItems = await ctx.db
    .query("userStoreItems")
    .withIndex("by_user_game", (q) => q.eq("userGameId", userGame._id))
    .collect();

  const storeItemStores = storeItems.map((i) => i.store);
  const currentStores = getEffectiveStores(userGame);
  const incomingStores = normalizeStores(extra?.storesToMerge ?? []);
  const nextStores =
    extra?.storeMergeMode === "replace"
      ? mergeStores(incomingStores, storeItemStores)
      : mergeStores(mergeStores(currentStores, incomingStores), storeItemStores);

  const gogFromItems = storeItems.find((i) => i.store === "gog")?.gogId;
  const epicFromItems = storeItems.find((i) => i.store === "epic")?.epicAppName;

  const nextGogId = extra?.gogId?.trim() || userGame.gogId || gogFromItems;
  const nextEpicAppName =
    extra?.epicAppName?.trim() || userGame.epicAppName || epicFromItems;

  const computedPlaytime = resolvePlaytimeMinutes(
    {
      playtimeMinutes:
        extra?.playtimeMinutes !== undefined
          ? Math.max(userGame.playtimeMinutes ?? 0, extra.playtimeMinutes)
          : userGame.playtimeMinutes,
    },
    storeItems,
  );

  await ctx.db.patch(userGame._id, {
    stores: nextStores,
    ownedOnSteam: undefined,
    ownedOnEpic: undefined,
    ownedOnGog: undefined,
    ...(extra?.status !== undefined ? { status: extra.status } : {}),
    ...(computedPlaytime !== undefined
      ? { playtimeMinutes: computedPlaytime }
      : {}),
    ...(nextGogId !== undefined ? { gogId: nextGogId } : {}),
    ...(nextEpicAppName !== undefined ? { epicAppName: nextEpicAppName } : {}),
  });
}

/**
 * Creates or updates a per-user `userStoreItems` entitlement linked to `userGameId`.
 */
export async function attachStoreItemToUserGame(
  ctx: MutationCtx,
  userId: Id<"users">,
  userGameId: Id<"userGames">,
  input: StoreEntitlementInput,
): Promise<Id<"userStoreItems">> {
  const now = Date.now();
  const existing = await ctx.db
    .query("userStoreItems")
    .withIndex("by_user_store_external", (q) =>
      q
        .eq("userId", userId)
        .eq("store", input.store)
        .eq("externalId", input.externalId),
    )
    .first();

  if (existing) {
    const mergedMeta = mergeStoreMetadata(
      existing.storeMetadata,
      input.storeMetadata,
    );
    await ctx.db.patch(existing._id, {
      userGameId,
      storeTitle: input.storeTitle,
      ...(input.storeImageUrl !== undefined
        ? { storeImageUrl: input.storeImageUrl }
        : {}),
      ...(mergedMeta !== undefined ? { storeMetadata: mergedMeta } : {}),
      ...(input.playtimeMinutes !== undefined
        ? {
            playtimeMinutes: Math.max(
              existing.playtimeMinutes ?? 0,
              input.playtimeMinutes,
            ),
          }
        : {}),
      ...(input.steamAppId !== undefined ? { steamAppId: input.steamAppId } : {}),
      ...(input.gogId !== undefined ? { gogId: input.gogId } : {}),
      ...(input.epicAppName !== undefined
        ? { epicAppName: input.epicAppName }
        : {}),
      lastSyncedAt: now,
    });
    return existing._id;
  }

  return await ctx.db.insert("userStoreItems", {
    userId,
    userGameId,
    store: input.store,
    externalId: input.externalId,
    storeTitle: input.storeTitle,
    storeImageUrl: input.storeImageUrl,
    storeMetadata: input.storeMetadata,
    playtimeMinutes: input.playtimeMinutes,
    steamAppId: input.steamAppId,
    gogId: input.gogId,
    epicAppName: input.epicAppName,
    lastSyncedAt: now,
  });
}

/**
 * Links an existing RAWG `games` doc to a user's library (consolidating any
 * legacy duplicate `userGames` rows for the same `gameId`) and optionally
 * attaches a `userStoreItems` entitlement.
 */
export async function linkExistingGameToUser(
  ctx: MutationCtx,
  params: {
    userId: Id<"users">;
    gameId: Id<"games">;
    stores?: StoreId[];
    storeMergeMode?: "merge" | "replace";
    status?: GameStatus;
    playtimeMinutes?: number;
    gogId?: string;
    epicAppName?: string;
    rawgLinkState?: RawgLinkState;
    linkConfirmed?: boolean;
    storeItem?: StoreEntitlementInput;
  },
): Promise<{
  userGameId: Id<"userGames">;
  gameId: Id<"games">;
  alreadyOwned: boolean;
}> {
  const existingRows = await ctx.db
    .query("userGames")
    .withIndex("by_user_and_game", (q) =>
      q.eq("userId", params.userId).eq("gameId", params.gameId),
    )
    .collect();

  const incomingStores = normalizeStores(params.stores ?? []);
  const cleanGogId = params.gogId?.trim() || undefined;
  const cleanEpicAppName = params.epicAppName?.trim() || undefined;

  let incomingConfirmed = params.linkConfirmed;
  if (incomingConfirmed === undefined) {
    if (params.rawgLinkState === "manual") {
      incomingConfirmed = true;
    } else if (params.storeItem) {
      const gameDoc = await ctx.db.get(params.gameId);
      incomingConfirmed = gameDoc
        ? isExactGameNameMatch(params.storeItem.storeTitle, gameDoc.name)
        : false;
    }
  }

  if (existingRows.length > 0) {
    const [primary, ...duplicates] = existingRows;
    if (duplicates.length > 0) {
      await mergeUserGameRows(ctx, {
        userId: params.userId,
        targetUserGameId: primary._id,
        sourceUserGameIds: duplicates.map((d) => d._id),
      });
    }

    if (params.storeItem) {
      await attachStoreItemToUserGame(
        ctx,
        params.userId,
        primary._id,
        params.storeItem,
      );
    }

    const refreshedPrimary = await ctx.db.get(primary._id);
    if (refreshedPrimary) {
      await syncUserGameSummaryFromStoreItems(ctx, refreshedPrimary, {
        storesToMerge: incomingStores,
        storeMergeMode: params.storeMergeMode,
        status: params.status,
        gogId: cleanGogId,
        epicAppName: cleanEpicAppName,
        playtimeMinutes: params.playtimeMinutes,
      });

      if (params.rawgLinkState === "manual") {
        await ctx.db.patch(primary._id, {
          rawgLinkState: "manual",
          linkConfirmed: true,
        });
      } else if (incomingConfirmed === false) {
        await ctx.db.patch(primary._id, {
          linkConfirmed: false,
        });
      } else if (
        incomingConfirmed === true &&
        refreshedPrimary.linkConfirmed === undefined
      ) {
        const [gameDoc, allItems] = await Promise.all([
          ctx.db.get(params.gameId),
          ctx.db
            .query("userStoreItems")
            .withIndex("by_user_game", (q) => q.eq("userGameId", primary._id))
            .collect(),
        ]);
        const computed = resolveLinkConfirmed(
          refreshedPrimary,
          gameDoc,
          allItems,
        );
        await ctx.db.patch(primary._id, { linkConfirmed: computed });
      }
    }

    return {
      userGameId: primary._id,
      gameId: params.gameId,
      alreadyOwned: true,
    };
  }

  const userGameId = await ctx.db.insert("userGames", {
    userId: params.userId,
    gameId: params.gameId,
    rawgLinkState: params.rawgLinkState ?? "auto",
    linkConfirmed: incomingConfirmed ?? false,
    addedAt: Date.now(),
    stores: incomingStores,
    ...(params.status !== undefined ? { status: params.status } : {}),
    ...(params.playtimeMinutes !== undefined
      ? { playtimeMinutes: params.playtimeMinutes }
      : {}),
    ...(cleanGogId !== undefined ? { gogId: cleanGogId } : {}),
    ...(cleanEpicAppName !== undefined
      ? { epicAppName: cleanEpicAppName }
      : {}),
  });

  if (params.storeItem) {
    await attachStoreItemToUserGame(
      ctx,
      params.userId,
      userGameId,
      params.storeItem,
    );
    const inserted = await ctx.db.get(userGameId);
    if (inserted) {
      await syncUserGameSummaryFromStoreItems(ctx, inserted, {
        storesToMerge: incomingStores,
        storeMergeMode: params.storeMergeMode,
        gogId: cleanGogId,
        epicAppName: cleanEpicAppName,
        playtimeMinutes: params.playtimeMinutes,
      });
    }
  }

  return { userGameId, gameId: params.gameId, alreadyOwned: false };
}

export async function upsertGameForUser(
  ctx: MutationCtx,
  params: UpsertGameForUserParams,
): Promise<{
  userGameId: Id<"userGames">;
  gameId: Id<"games">;
  alreadyOwned: boolean;
}> {
  const gameId = await ensureGameDocument(ctx, params.game);
  const linkConfirmed =
    params.linkConfirmed ??
    (params.rawgLinkState === "manual"
      ? true
      : params.storeItem
        ? isExactGameNameMatch(params.storeItem.storeTitle, params.game.name)
        : undefined);
  return await linkExistingGameToUser(ctx, {
    userId: params.userId,
    gameId,
    stores: params.stores,
    storeMergeMode: params.storeMergeMode,
    status: params.status,
    playtimeMinutes: params.playtimeMinutes,
    gogId: params.gogId ?? params.game.gogId,
    epicAppName: params.epicAppName ?? params.game.epicAppName,
    rawgLinkState: params.rawgLinkState,
    linkConfirmed,
    storeItem: params.storeItem,
  });
}

/**
 * Creates or updates an unlinked `userGames` entry from a synced storefront item
 * when RAWG has no confident match.
 */
export async function upsertUnlinkedStoreGameForUser(
  ctx: MutationCtx,
  params: {
    userId: Id<"users">;
    storeItem: StoreEntitlementInput;
    stores: StoreId[];
  },
): Promise<{
  userGameId: Id<"userGames">;
  alreadyOwned: boolean;
}> {
  // Check if user already has an unlinked row with the exact same normalized title
  const targetNormalized = normalizeGameName(params.storeItem.storeTitle);
  const existingUserGames = await ctx.db
    .query("userGames")
    .withIndex("by_user_and_game", (q) =>
      q.eq("userId", params.userId).eq("gameId", undefined),
    )
    .collect();

  let matchedRow: Doc<"userGames"> | null = null;
  if (targetNormalized) {
    for (const row of existingUserGames) {
      if (row.gameId !== undefined) continue;
      if (
        row.customMetadata?.name &&
        normalizeGameName(row.customMetadata.name) === targetNormalized
      ) {
        matchedRow = row;
        break;
      }
      const items = await ctx.db
        .query("userStoreItems")
        .withIndex("by_user_game", (q) => q.eq("userGameId", row._id))
        .collect();
      if (
        items.some(
          (item) => normalizeGameName(item.storeTitle) === targetNormalized,
        )
      ) {
        matchedRow = row;
        break;
      }
    }
  }

  if (matchedRow) {
    await attachStoreItemToUserGame(
      ctx,
      params.userId,
      matchedRow._id,
      params.storeItem,
    );
    await syncUserGameSummaryFromStoreItems(ctx, matchedRow, {
      storesToMerge: params.stores,
      storeMergeMode: "merge",
      gogId: params.storeItem.gogId,
      epicAppName: params.storeItem.epicAppName,
      playtimeMinutes: params.storeItem.playtimeMinutes,
    });
    return { userGameId: matchedRow._id, alreadyOwned: true };
  }

  const userGameId = await ctx.db.insert("userGames", {
    userId: params.userId,
    gameId: undefined,
    rawgLinkState: "unlinked",
    linkConfirmed: false,
    addedAt: Date.now(),
    stores: normalizeStores(params.stores),
    ...(params.storeItem.playtimeMinutes !== undefined
      ? { playtimeMinutes: params.storeItem.playtimeMinutes }
      : {}),
    ...(params.storeItem.gogId ? { gogId: params.storeItem.gogId } : {}),
    ...(params.storeItem.epicAppName
      ? { epicAppName: params.storeItem.epicAppName }
      : {}),
  });

  await attachStoreItemToUserGame(
    ctx,
    params.userId,
    userGameId,
    params.storeItem,
  );

  return { userGameId, alreadyOwned: false };
}

function mergeCustomMetadataValues(
  target?: CustomGameMetadata,
  source?: CustomGameMetadata,
): CustomGameMetadata | undefined {
  if (!target && !source) return undefined;
  return sanitizeCustomMetadata({
    name: target?.name ?? source?.name,
    backgroundImage: target?.backgroundImage ?? source?.backgroundImage,
    released: target?.released ?? source?.released,
    platforms:
      target?.platforms && target.platforms.length > 0
        ? target.platforms
        : source?.platforms,
    genres:
      target?.genres && target.genres.length > 0 ? target.genres : source?.genres,
    developers:
      target?.developers && target.developers.length > 0
        ? target.developers
        : source?.developers,
    publishers:
      target?.publishers && target.publishers.length > 0
        ? target.publishers
        : source?.publishers,
    description: target?.description ?? source?.description,
    website: target?.website ?? source?.website,
  });
}

/**
 * Atomically merges one or more source `userGames` rows into `targetUserGameId`.
 * Re-points all `userStoreItems` so future syncs keep them grouped under the target row.
 */
export async function mergeUserGameRows(
  ctx: MutationCtx,
  params: {
    userId: Id<"users">;
    targetUserGameId: Id<"userGames">;
    sourceUserGameIds: Id<"userGames">[];
  },
): Promise<{ targetUserGameId: Id<"userGames"> }> {
  const uniqueSourceIds = Array.from(
    new Set(
      params.sourceUserGameIds.filter((id) => id !== params.targetUserGameId),
    ),
  );

  if (uniqueSourceIds.length === 0) {
    throw new Error("Select at least one other game to merge.");
  }

  const target = await ctx.db.get(params.targetUserGameId);
  if (!target || target.userId !== params.userId) {
    throw new Error("Target game not found in your collection.");
  }

  const sources: Doc<"userGames">[] = [];
  for (const sourceId of uniqueSourceIds) {
    const doc = await ctx.db.get(sourceId);
    if (!doc || doc.userId !== params.userId) {
      throw new Error("One or more games to merge were not found.");
    }
    sources.push(doc);
  }

  let mergedStores = getEffectiveStores(target);
  let mergedAddedAt = target.addedAt;
  let mergedStatus = target.status;
  let mergedUserRating = target.userRating;
  let mergedGogId = target.gogId;
  let mergedEpicAppName = target.epicAppName;
  let mergedGameId = target.gameId;
  let mergedLinkState = target.rawgLinkState;
  let mergedLinkConfirmed = target.linkConfirmed;
  let mergedCustom = target.customMetadata;

  const noteParts: string[] = [];
  if (target.notes?.trim()) noteParts.push(target.notes.trim());

  let legacyPlaytimeSum = 0;
  let hasLegacyPlaytime = false;
  const targetStoreItems = await ctx.db
    .query("userStoreItems")
    .withIndex("by_user_game", (q) => q.eq("userGameId", target._id))
    .collect();

  const existingStoreItemKeys = new Set(
    targetStoreItems.map((i) => `${i.store}:${i.externalId}`),
  );

  if (
    targetStoreItems.every((i) => i.playtimeMinutes === undefined) &&
    target.playtimeMinutes !== undefined
  ) {
    hasLegacyPlaytime = true;
    legacyPlaytimeSum += target.playtimeMinutes;
  }

  for (const source of sources) {
    mergedStores = mergeStores(mergedStores, getEffectiveStores(source));
    mergedAddedAt = Math.min(mergedAddedAt, source.addedAt);
    mergedStatus = mergedStatus ?? source.status;
    mergedUserRating = mergedUserRating ?? source.userRating;
    mergedGogId = mergedGogId ?? source.gogId;
    mergedEpicAppName = mergedEpicAppName ?? source.epicAppName;
    if (!mergedGameId && source.gameId) {
      mergedGameId = source.gameId;
      mergedLinkState = source.rawgLinkState ?? "auto";
      mergedLinkConfirmed = source.linkConfirmed;
    }
    mergedCustom = mergeCustomMetadataValues(mergedCustom, source.customMetadata);

    if (source.notes?.trim() && !noteParts.includes(source.notes.trim())) {
      noteParts.push(source.notes.trim());
    }

    const sourceItems = await ctx.db
      .query("userStoreItems")
      .withIndex("by_user_game", (q) => q.eq("userGameId", source._id))
      .collect();

    if (
      sourceItems.every((i) => i.playtimeMinutes === undefined) &&
      source.playtimeMinutes !== undefined
    ) {
      hasLegacyPlaytime = true;
      legacyPlaytimeSum += source.playtimeMinutes;
    }

    for (const item of sourceItems) {
      const key = `${item.store}:${item.externalId}`;
      if (existingStoreItemKeys.has(key)) {
        await ctx.db.delete(item._id);
      } else {
        existingStoreItemKeys.add(key);
        await ctx.db.patch(item._id, { userGameId: target._id });
      }
    }

    await ctx.db.delete(source._id);
  }

  const allTargetStoreItems = await ctx.db
    .query("userStoreItems")
    .withIndex("by_user_game", (q) => q.eq("userGameId", target._id))
    .collect();

  const storeItemStores = allTargetStoreItems.map((i) => i.store);
  mergedStores = mergeStores(mergedStores, storeItemStores);

  let storePlaytimeSum = 0;
  let hasStorePlaytime = false;
  for (const item of allTargetStoreItems) {
    if (item.playtimeMinutes !== undefined) {
      hasStorePlaytime = true;
      storePlaytimeSum += item.playtimeMinutes;
    }
  }

  const finalPlaytime =
    hasStorePlaytime || hasLegacyPlaytime
      ? storePlaytimeSum + legacyPlaytimeSum
      : undefined;

  const finalNotes = noteParts.length > 0 ? noteParts.join("\n\n") : undefined;

  await ctx.db.patch(target._id, {
    gameId: mergedGameId,
    rawgLinkState:
      mergedLinkState ?? (mergedGameId ? ("auto" as const) : ("unlinked" as const)),
    ...(mergedLinkConfirmed !== undefined
      ? { linkConfirmed: mergedLinkConfirmed }
      : {}),
    customMetadata: mergedCustom,
    addedAt: mergedAddedAt,
    stores: mergedStores,
    status: mergedStatus,
    userRating: mergedUserRating,
    notes: finalNotes,
    playtimeMinutes: finalPlaytime,
    gogId: mergedGogId,
    epicAppName: mergedEpicAppName,
    ownedOnSteam: undefined,
    ownedOnEpic: undefined,
    ownedOnGog: undefined,
  });

  return { targetUserGameId: target._id };
}

/**
 * Splits a single synced store entitlement (`userStoreItems`) out of a catalog
 * entry into its own unlinked `userGames` row.
 */
export async function splitStoreItemForUser(
  ctx: MutationCtx,
  params: {
    userId: Id<"users">;
    userGameId: Id<"userGames">;
    storeItemId: Id<"userStoreItems">;
  },
): Promise<{ newUserGameId: Id<"userGames"> }> {
  const userGame = await ctx.db.get(params.userGameId);
  if (!userGame || userGame.userId !== params.userId) {
    throw new Error("Game not found in your collection.");
  }

  const storeItems = await ctx.db
    .query("userStoreItems")
    .withIndex("by_user_game", (q) => q.eq("userGameId", params.userGameId))
    .collect();

  const targetItem = storeItems.find(
    (item) => item._id === params.storeItemId,
  );
  if (!targetItem) {
    throw new Error("Store copy not found on this game.");
  }

  const remainingItems = storeItems.filter(
    (item) => item._id !== params.storeItemId,
  );
  const currentStores = getEffectiveStores(userGame);
  if (remainingItems.length === 0 && currentStores.length <= 1) {
    throw new Error(
      "Cannot split the only store copy on a game. Unlink from RAWG instead.",
    );
  }

  const newUserGameId = await ctx.db.insert("userGames", {
    userId: params.userId,
    gameId: undefined,
    rawgLinkState: "unlinked",
    linkConfirmed: false,
    addedAt: Date.now(),
    stores: [targetItem.store],
    ...(targetItem.playtimeMinutes !== undefined
      ? { playtimeMinutes: targetItem.playtimeMinutes }
      : {}),
    ...(targetItem.gogId ? { gogId: targetItem.gogId } : {}),
    ...(targetItem.epicAppName
      ? { epicAppName: targetItem.epicAppName }
      : {}),
  });

  await ctx.db.patch(targetItem._id, { userGameId: newUserGameId });

  const remainingHasSameStore = remainingItems.some(
    (item) => item.store === targetItem.store,
  );
  const updatedOriginalStores = remainingHasSameStore
    ? mergeStores(
        currentStores,
        remainingItems.map((i) => i.store),
      )
    : normalizeStores(currentStores.filter((s) => s !== targetItem.store));

  const remainingGog = remainingItems.find((i) => i.store === "gog")?.gogId;
  const remainingEpic = remainingItems.find(
    (i) => i.store === "epic",
  )?.epicAppName;

  const updatedPlaytime =
    remainingItems.length > 0
      ? resolvePlaytimeMinutes({ playtimeMinutes: undefined }, remainingItems)
      : undefined;

  await ctx.db.patch(params.userGameId, {
    stores: updatedOriginalStores,
    ...(updatedPlaytime !== undefined
      ? { playtimeMinutes: updatedPlaytime }
      : remainingItems.length > 0
        ? { playtimeMinutes: undefined }
        : {}),
    ...(targetItem.store === "gog" && userGame.gogId === targetItem.gogId
      ? { gogId: remainingGog }
      : {}),
    ...(targetItem.store === "epic" &&
    userGame.epicAppName === targetItem.epicAppName
      ? { epicAppName: remainingEpic }
      : {}),
  });

  return { newUserGameId };
}
