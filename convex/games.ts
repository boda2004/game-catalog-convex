import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { requireUserId } from "./lib/auth";
import {
  GAME_STATUSES,
  STORE_IDS,
  customGameMetadataValidator,
  gameStatusValidator,
  getEffectiveStores,
  linkableStoreValidator,
  normalizeStores,
  rawgLinkStateValidator,
  sanitizeCustomMetadata,
  storeIdValidator,
  type GameStatus,
  type StoreId,
} from "./lib/domain";
import {
  linkExistingGameToUser,
  mergeUserGameRows,
  resolveUserGameDisplay,
  splitStoreItemForUser,
} from "./lib/userGames";

const DEFAULT_VISIBLE_FIELDS = [
  "name",
  "platforms",
  "genres",
  "stores",
  "status",
  "rating",
  "released",
];

const libraryItemValidator = v.object({
  _id: v.id("userGames"),
  gameId: v.optional(v.id("games")),
  rawgId: v.optional(v.number()),
  rawgLinkState: rawgLinkStateValidator,
  linkConfirmed: v.boolean(),
  name: v.string(),
  slug: v.string(),
  backgroundImage: v.optional(v.string()),
  released: v.optional(v.string()),
  rating: v.optional(v.number()),
  metacritic: v.optional(v.number()),
  platforms: v.array(v.string()),
  genres: v.array(v.string()),
  developers: v.array(v.string()),
  publishers: v.array(v.string()),
  userAddedAt: v.number(),
  stores: v.array(storeIdValidator),
  status: v.optional(gameStatusValidator),
  userRating: v.optional(v.number()),
  playtimeMinutes: v.optional(v.number()),
  gogId: v.optional(v.string()),
  epicAppName: v.optional(v.string()),
  storeTitles: v.array(v.string()),
  storeItemsCount: v.number(),
});

const storeItemDetailValidator = v.object({
  _id: v.id("userStoreItems"),
  store: linkableStoreValidator,
  externalId: v.string(),
  storeTitle: v.string(),
  storeImageUrl: v.optional(v.string()),
  playtimeMinutes: v.optional(v.number()),
  steamAppId: v.optional(v.number()),
  gogId: v.optional(v.string()),
  epicAppName: v.optional(v.string()),
  lastSyncedAt: v.number(),
});

/**
 * Single reactive subscription powering the entire catalog view.
 * Canonical row ID is `userGames._id` (RAWG `gameId`/`rawgId` are optional).
 */
export const getLibrary = query({
  args: {},
  returns: v.object({
    games: v.array(libraryItemValidator),
    facets: v.object({
      platforms: v.array(v.string()),
      genres: v.array(v.string()),
      stores: v.array(v.union(storeIdValidator, v.literal("no_store"))),
      statuses: v.array(gameStatusValidator),
    }),
    stats: v.object({
      total: v.number(),
      noStore: v.number(),
      unlinked: v.number(),
      unconfirmed: v.number(),
      byStore: v.record(v.string(), v.number()),
      byStatus: v.record(v.string(), v.number()),
    }),
  }),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const [relations, allStoreItems] = await Promise.all([
      ctx.db
        .query("userGames")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect(),
      ctx.db
        .query("userStoreItems")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect(),
    ]);

    if (relations.length === 0) {
      return {
        games: [],
        facets: { platforms: [], genres: [], stores: [], statuses: [] },
        stats: {
          total: 0,
          noStore: 0,
          unlinked: 0,
          unconfirmed: 0,
          byStore: {},
          byStatus: {},
        },
      };
    }

    const storeItemsByUserGame = new Map<
      Id<"userGames">,
      Doc<"userStoreItems">[]
    >();
    for (const item of allStoreItems) {
      const list = storeItemsByUserGame.get(item.userGameId);
      if (list) list.push(item);
      else storeItemsByUserGame.set(item.userGameId, [item]);
    }

    // Fetch distinct linked RAWG game documents in one parallel batch
    const uniqueGameIds = Array.from(
      new Set(
        relations
          .map((r) => r.gameId)
          .filter((id): id is Id<"games"> => id !== undefined),
      ),
    );
    const gameDocs = await Promise.all(
      uniqueGameIds.map((id) => ctx.db.get(id)),
    );
    const gameById = new Map<Id<"games">, Doc<"games">>();
    for (let i = 0; i < uniqueGameIds.length; i += 1) {
      const doc = gameDocs[i];
      if (doc) gameById.set(uniqueGameIds[i], doc);
    }

    const platformSet = new Set<string>();
    const genreSet = new Set<string>();
    const storeSet = new Set<StoreId | "no_store">();
    const statusSet = new Set<GameStatus>();
    const byStore: Record<string, number> = {};
    const byStatus: Record<string, number> = {};
    let noStore = 0;
    let unlinked = 0;
    let unconfirmed = 0;

    const games = [];

    for (const rel of relations) {
      const linkedGame = rel.gameId ? (gameById.get(rel.gameId) ?? null) : null;
      const storeItems = storeItemsByUserGame.get(rel._id) ?? [];
      const resolved = resolveUserGameDisplay(rel, linkedGame, storeItems);

      if (!resolved.gameId) {
        unlinked += 1;
      }
      if (!resolved.linkConfirmed) {
        unconfirmed += 1;
      }

      for (const platform of resolved.platforms) platformSet.add(platform);
      for (const genre of resolved.genres) genreSet.add(genre);

      if (resolved.stores.length === 0) {
        noStore += 1;
        storeSet.add("no_store");
      } else {
        for (const store of resolved.stores) {
          storeSet.add(store);
          byStore[store] = (byStore[store] ?? 0) + 1;
        }
      }

      if (resolved.status) {
        statusSet.add(resolved.status);
        byStatus[resolved.status] = (byStatus[resolved.status] ?? 0) + 1;
      }

      games.push({
        _id: resolved._id,
        gameId: resolved.gameId,
        rawgId: resolved.rawgId,
        rawgLinkState: resolved.rawgLinkState,
        linkConfirmed: resolved.linkConfirmed,
        name: resolved.name,
        slug: resolved.slug,
        backgroundImage: resolved.backgroundImage,
        released: resolved.released,
        rating: resolved.rating,
        metacritic: resolved.metacritic,
        platforms: resolved.platforms,
        genres: resolved.genres,
        developers: resolved.developers,
        publishers: resolved.publishers,
        userAddedAt: resolved.userAddedAt,
        stores: resolved.stores,
        status: resolved.status,
        userRating: resolved.userRating,
        playtimeMinutes: resolved.playtimeMinutes,
        gogId: resolved.gogId,
        epicAppName: resolved.epicAppName,
        storeTitles: resolved.storeTitles,
        storeItemsCount: resolved.storeItemsCount,
      });
    }

    const orderedStores: Array<StoreId | "no_store"> = [
      ...STORE_IDS.filter((id) => storeSet.has(id)),
      ...(storeSet.has("no_store") ? (["no_store"] as const) : []),
    ];

    const orderedStatuses = GAME_STATUSES.filter((status) =>
      statusSet.has(status),
    );

    return {
      games,
      facets: {
        platforms: Array.from(platformSet).sort((a, b) => a.localeCompare(b)),
        genres: Array.from(genreSet).sort((a, b) => a.localeCompare(b)),
        stores: orderedStores,
        statuses: orderedStatuses,
      },
      stats: {
        total: games.length,
        noStore,
        unlinked,
        unconfirmed,
        byStore,
        byStatus,
      },
    };
  },
});

export const getGameDetail = query({
  args: { userGameId: v.id("userGames") },
  returns: v.union(
    v.object({
      _id: v.id("userGames"),
      gameId: v.optional(v.id("games")),
      rawgId: v.optional(v.number()),
      rawgLinkState: rawgLinkStateValidator,
      linkConfirmed: v.boolean(),
      rawgName: v.optional(v.string()),
      steamAppId: v.optional(v.number()),
      gogId: v.optional(v.string()),
      epicAppName: v.optional(v.string()),
      name: v.string(),
      slug: v.string(),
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
      metadataUpdatedAt: v.optional(v.number()),
      isOwned: v.boolean(),
      userAddedAt: v.number(),
      stores: v.array(storeIdValidator),
      status: v.optional(gameStatusValidator),
      userRating: v.optional(v.number()),
      notes: v.optional(v.string()),
      playtimeMinutes: v.optional(v.number()),
      customMetadata: v.optional(customGameMetadataValidator),
      storeItems: v.array(storeItemDetailValidator),
    }),
    v.null(),
  ),
  handler: async (ctx, { userGameId }) => {
    const userId = await requireUserId(ctx);
    const userGame = await ctx.db.get(userGameId);
    if (!userGame || userGame.userId !== userId) return null;

    const [game, storeItems] = await Promise.all([
      userGame.gameId ? ctx.db.get(userGame.gameId) : Promise.resolve(null),
      ctx.db
        .query("userStoreItems")
        .withIndex("by_user_game", (q) => q.eq("userGameId", userGameId))
        .collect(),
    ]);

    const resolved = resolveUserGameDisplay(userGame, game, storeItems);

    return {
      _id: resolved._id,
      gameId: resolved.gameId,
      rawgId: resolved.rawgId,
      rawgLinkState: resolved.rawgLinkState,
      linkConfirmed: resolved.linkConfirmed,
      rawgName: resolved.rawgName,
      steamAppId: resolved.steamAppId,
      gogId: resolved.gogId,
      epicAppName: resolved.epicAppName,
      name: resolved.name,
      slug: resolved.slug,
      backgroundImage: resolved.backgroundImage,
      released: resolved.released,
      rating: resolved.rating,
      metacritic: resolved.metacritic,
      platforms: resolved.platforms,
      genres: resolved.genres,
      developers: resolved.developers,
      publishers: resolved.publishers,
      esrbRating: resolved.esrbRating,
      playtime: resolved.playtime,
      description: resolved.description,
      website: resolved.website,
      tags: resolved.tags,
      metadataUpdatedAt: resolved.metadataUpdatedAt,
      isOwned: true,
      userAddedAt: resolved.userAddedAt,
      stores: resolved.stores,
      status: resolved.status,
      userRating: resolved.userRating,
      notes: resolved.notes,
      playtimeMinutes: resolved.playtimeMinutes,
      customMetadata: resolved.customMetadata,
      storeItems: storeItems.map((item) => ({
        _id: item._id,
        store: item.store,
        externalId: item.externalId,
        storeTitle: item.storeTitle,
        storeImageUrl: item.storeImageUrl,
        playtimeMinutes: item.playtimeMinutes,
        steamAppId: item.steamAppId,
        gogId: item.gogId,
        epicAppName: item.epicAppName,
        lastSyncedAt: item.lastSyncedAt,
      })),
    };
  },
});

export const updateUserGame = mutation({
  args: {
    userGameId: v.id("userGames"),
    stores: v.optional(v.array(storeIdValidator)),
    status: v.optional(v.union(gameStatusValidator, v.null())),
    userRating: v.optional(v.union(v.number(), v.null())),
    notes: v.optional(v.union(v.string(), v.null())),
    gogId: v.optional(v.union(v.string(), v.null())),
    epicAppName: v.optional(v.union(v.string(), v.null())),
    customMetadata: v.optional(v.union(customGameMetadataValidator, v.null())),
    linkConfirmed: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);

    if (
      args.userRating !== undefined &&
      args.userRating !== null &&
      (args.userRating < 1 || args.userRating > 5)
    ) {
      throw new Error("Personal rating must be between 1 and 5.");
    }

    const userGame = await ctx.db.get(args.userGameId);
    if (!userGame || userGame.userId !== userId) {
      throw new Error("Game not found in your collection.");
    }

    const currentStores = getEffectiveStores(userGame);
    const nextStores =
      args.stores !== undefined ? normalizeStores(args.stores) : currentStores;

    await ctx.db.patch(userGame._id, {
      stores: nextStores,
      ownedOnSteam: undefined,
      ownedOnEpic: undefined,
      ownedOnGog: undefined,
      ...(args.status !== undefined
        ? { status: args.status ?? undefined }
        : {}),
      ...(args.userRating !== undefined
        ? { userRating: args.userRating ?? undefined }
        : {}),
      ...(args.notes !== undefined
        ? { notes: args.notes?.trim() ? args.notes.trim() : undefined }
        : {}),
      ...(args.gogId !== undefined
        ? { gogId: args.gogId?.trim() ? args.gogId.trim() : undefined }
        : {}),
      ...(args.epicAppName !== undefined
        ? {
            epicAppName: args.epicAppName?.trim()
              ? args.epicAppName.trim()
              : undefined,
          }
        : {}),
      ...(args.customMetadata !== undefined
        ? { customMetadata: sanitizeCustomMetadata(args.customMetadata) }
        : {}),
      ...(args.linkConfirmed !== undefined
        ? { linkConfirmed: args.linkConfirmed }
        : {}),
    });

    return null;
  },
});

export const updateOwnedGameByRawgId = mutation({
  args: {
    rawgId: v.number(),
    stores: v.array(storeIdValidator),
    status: v.optional(gameStatusValidator),
  },
  returns: v.object({
    userGameId: v.id("userGames"),
    gameId: v.id("games"),
    alreadyOwned: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const game = await ctx.db
      .query("games")
      .withIndex("by_rawg_id", (q) => q.eq("rawgId", args.rawgId))
      .unique();

    if (!game) {
      throw new Error("Game not found in catalog.");
    }

    return await linkExistingGameToUser(ctx, {
      userId,
      gameId: game._id,
      stores: args.stores,
      storeMergeMode: "replace",
      status: args.status,
      rawgLinkState: "manual",
      linkConfirmed: true,
    });
  },
});

export const mergeUserGames = mutation({
  args: {
    targetUserGameId: v.id("userGames"),
    sourceUserGameIds: v.array(v.id("userGames")),
  },
  returns: v.object({
    targetUserGameId: v.id("userGames"),
  }),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    return await mergeUserGameRows(ctx, {
      userId,
      targetUserGameId: args.targetUserGameId,
      sourceUserGameIds: args.sourceUserGameIds,
    });
  },
});

/**
 * Splits a single synced store copy (`userStoreItems`) out of a merged catalog
 * row into its own unlinked `userGames` entry.
 */
export const splitStoreItem = mutation({
  args: {
    userGameId: v.id("userGames"),
    storeItemId: v.id("userStoreItems"),
  },
  returns: v.object({
    newUserGameId: v.id("userGames"),
  }),
  handler: async (ctx, { userGameId, storeItemId }) => {
    const userId = await requireUserId(ctx);
    return await splitStoreItemForUser(ctx, {
      userId,
      userGameId,
      storeItemId,
    });
  },
});

export const removeFromLibrary = mutation({
  args: { userGameId: v.id("userGames") },
  returns: v.null(),
  handler: async (ctx, { userGameId }) => {
    const userId = await requireUserId(ctx);
    const userGame = await ctx.db.get(userGameId);
    if (!userGame || userGame.userId !== userId) {
      throw new Error("Game not found in your collection.");
    }

    const storeItems = await ctx.db
      .query("userStoreItems")
      .withIndex("by_user_game", (q) => q.eq("userGameId", userGameId))
      .collect();
    for (const item of storeItems) {
      await ctx.db.delete(item._id);
    }

    await ctx.db.delete(userGameId);
    return null;
  },
});

export const getPreferences = query({
  args: {},
  returns: v.object({
    viewMode: v.union(v.literal("grid"), v.literal("table")),
    visibleFields: v.array(v.string()),
    itemsPerPage: v.number(),
  }),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const pref = await ctx.db
      .query("userPreferences")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();

    if (!pref) {
      return {
        viewMode: "grid" as const,
        visibleFields: DEFAULT_VISIBLE_FIELDS,
        itemsPerPage: 24,
      };
    }

    return {
      viewMode: pref.viewMode,
      visibleFields: pref.visibleFields,
      itemsPerPage: pref.itemsPerPage,
    };
  },
});

export const updatePreferences = mutation({
  args: {
    viewMode: v.optional(v.union(v.literal("grid"), v.literal("table"))),
    visibleFields: v.optional(v.array(v.string())),
    itemsPerPage: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const existing = await ctx.db
      .query("userPreferences")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();

    const safeItemsPerPage =
      args.itemsPerPage !== undefined
        ? Math.min(96, Math.max(12, Math.floor(args.itemsPerPage)))
        : undefined;

    if (existing) {
      await ctx.db.patch(existing._id, {
        ...(args.viewMode !== undefined ? { viewMode: args.viewMode } : {}),
        ...(args.visibleFields !== undefined
          ? { visibleFields: args.visibleFields }
          : {}),
        ...(safeItemsPerPage !== undefined
          ? { itemsPerPage: safeItemsPerPage }
          : {}),
      });
    } else {
      await ctx.db.insert("userPreferences", {
        userId,
        viewMode: args.viewMode ?? "grid",
        visibleFields: args.visibleFields ?? DEFAULT_VISIBLE_FIELDS,
        itemsPerPage: safeItemsPerPage ?? 24,
      });
    }

    return null;
  },
});
