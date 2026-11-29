import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import {
  gameStatusValidator,
  getEffectiveStores,
  linkableStoreValidator,
  mergeStores,
  normalizeGameName,
  normalizedGameValidator,
  rawgLinkStateValidator,
  storeGameMetadataValidator,
  storeIdValidator,
} from "./lib/domain";
import {
  attachStoreItemToUserGame,
  ensureGameDocument,
  linkExistingGameToUser,
  mergeStoreMetadata,
  mergeUserGameRows,
  resolveLinkConfirmed,
  resolvePlaytimeMinutes,
  resolveUserGameDisplay,
  upsertGameForUser,
  upsertUnlinkedStoreGameForUser,
} from "./lib/userGames";

export const storeEntitlementValidator = v.object({
  store: linkableStoreValidator,
  externalId: v.string(),
  storeTitle: v.string(),
  storeImageUrl: v.optional(v.string()),
  storeMetadata: v.optional(storeGameMetadataValidator),
  playtimeMinutes: v.optional(v.number()),
  steamAppId: v.optional(v.number()),
  gogId: v.optional(v.string()),
  epicAppName: v.optional(v.string()),
});

export const getGameByRawgId = internalQuery({
  args: { rawgId: v.number() },
  returns: v.union(
    v.object({
      _id: v.id("games"),
      rawgId: v.number(),
      name: v.string(),
    }),
    v.null(),
  ),
  handler: async (ctx, { rawgId }) => {
    const game = await ctx.db
      .query("games")
      .withIndex("by_rawg_id", (q) => q.eq("rawgId", rawgId))
      .unique();
    if (!game) return null;
    return { _id: game._id, rawgId: game.rawgId, name: game.name };
  },
});

export const getUserGameContextForAction = internalQuery({
  args: {
    userId: v.id("users"),
    userGameId: v.id("userGames"),
  },
  returns: v.union(
    v.object({
      userGameId: v.id("userGames"),
      gameId: v.optional(v.id("games")),
      rawgId: v.optional(v.number()),
      name: v.string(),
      storeItems: v.array(
        v.object({
          _id: v.id("userStoreItems"),
          store: linkableStoreValidator,
          externalId: v.string(),
          storeTitle: v.string(),
          steamAppId: v.optional(v.number()),
          gogId: v.optional(v.string()),
          epicAppName: v.optional(v.string()),
          hasStoreMetadata: v.boolean(),
        }),
      ),
    }),
    v.null(),
  ),
  handler: async (ctx, { userId, userGameId }) => {
    const userGame = await ctx.db.get(userGameId);
    if (!userGame || userGame.userId !== userId) return null;

    const game = userGame.gameId ? await ctx.db.get(userGame.gameId) : null;
    const storeItems = await ctx.db
      .query("userStoreItems")
      .withIndex("by_user_game", (q) => q.eq("userGameId", userGameId))
      .collect();

    const resolved = resolveUserGameDisplay(userGame, game, storeItems);

    return {
      userGameId: userGame._id,
      gameId: game?._id,
      rawgId: game?.rawgId,
      name: resolved.name,
      storeItems: storeItems.map((item) => ({
        _id: item._id,
        store: item.store,
        externalId: item.externalId,
        storeTitle: item.storeTitle,
        steamAppId: item.steamAppId,
        gogId: item.gogId,
        epicAppName: item.epicAppName,
        hasStoreMetadata: Boolean(
          item.storeMetadata &&
            (item.storeMetadata.description || item.storeMetadata.released),
        ),
      })),
    };
  },
});

/**
 * Checks local shared `games` cache by normalized title only.
 * Per-store IDs are tracked per user in `userStoreItems` so a bad auto-match
 * never poisons the shared catalog cache across users.
 */
export const findLocalGameMatch = internalQuery({
  args: {
    name: v.string(),
  },
  returns: v.union(
    v.object({
      _id: v.id("games"),
      name: v.string(),
      rawgId: v.number(),
    }),
    v.null(),
  ),
  handler: async (ctx, { name }) => {
    const normalized = normalizeGameName(name);
    if (normalized) {
      const byNormalized = await ctx.db
        .query("games")
        .withIndex("by_normalized_name", (q) =>
          q.eq("normalizedName", normalized),
        )
        .first();
      if (byNormalized) {
        return {
          _id: byNormalized._id,
          name: byNormalized.name,
          rawgId: byNormalized.rawgId,
        };
      }
    }

    return null;
  },
});

/**
 * First-priority lookup during store sync: checks whether this user ALREADY has
 * a `userStoreItems` record for `(store, externalId)` (or a legacy `userGames`
 * row with matching `gogId`/`epicAppName`).
 *
 * When found, updates store metadata/playtime WITHOUT changing `gameId`,
 * `rawgLinkState`, or splitting merged rows — preserving all manual user edits.
 */
export const syncExistingStoreItemInternal = internalMutation({
  args: {
    userId: v.id("users"),
    storeItem: storeEntitlementValidator,
  },
  returns: v.union(
    v.object({
      userGameId: v.id("userGames"),
      matchedGameId: v.optional(v.id("games")),
      matchedGameName: v.string(),
      unlinked: v.boolean(),
    }),
    v.null(),
  ),
  handler: async (ctx, { userId, storeItem }) => {
    const existingItem = await ctx.db
      .query("userStoreItems")
      .withIndex("by_user_store_external", (q) =>
        q
          .eq("userId", userId)
          .eq("store", storeItem.store)
          .eq("externalId", storeItem.externalId),
      )
      .first();

    let targetUserGame = existingItem
      ? await ctx.db.get(existingItem.userGameId)
      : null;

    if (existingItem && (!targetUserGame || targetUserGame.userId !== userId)) {
      // Orphaned entitlement pointing to a deleted row — clean up so sync can recreate
      await ctx.db.delete(existingItem._id);
      targetUserGame = null;
    }

    // Legacy migration bridge: match pre-entitlement userGames rows by gogId / epicAppName
    if (!targetUserGame && storeItem.gogId) {
      targetUserGame = await ctx.db
        .query("userGames")
        .withIndex("by_user_and_gog_id", (q) =>
          q.eq("userId", userId).eq("gogId", storeItem.gogId),
        )
        .first();
    }
    if (!targetUserGame && storeItem.epicAppName) {
      targetUserGame = await ctx.db
        .query("userGames")
        .withIndex("by_user_and_epic_app", (q) =>
          q.eq("userId", userId).eq("epicAppName", storeItem.epicAppName),
        )
        .first();
    }

    if (!targetUserGame) {
      return null;
    }

    await attachStoreItemToUserGame(
      ctx,
      userId,
      targetUserGame._id,
      storeItem,
    );

    const allItems = await ctx.db
      .query("userStoreItems")
      .withIndex("by_user_game", (q) => q.eq("userGameId", targetUserGame._id))
      .collect();

    const nextStores = mergeStores(
      getEffectiveStores(targetUserGame),
      allItems.map((i) => i.store),
    );
    const nextPlaytime = resolvePlaytimeMinutes(targetUserGame, allItems);
    const linkedGameForSync = targetUserGame.gameId
      ? await ctx.db.get(targetUserGame.gameId)
      : null;
    const backfillLinkConfirmed =
      targetUserGame.linkConfirmed === undefined
        ? resolveLinkConfirmed(targetUserGame, linkedGameForSync, allItems)
        : undefined;

    await ctx.db.patch(targetUserGame._id, {
      stores: nextStores,
      ownedOnSteam: undefined,
      ownedOnEpic: undefined,
      ownedOnGog: undefined,
      ...(nextPlaytime !== undefined ? { playtimeMinutes: nextPlaytime } : {}),
      ...(storeItem.gogId && !targetUserGame.gogId
        ? { gogId: storeItem.gogId }
        : {}),
      ...(storeItem.epicAppName && !targetUserGame.epicAppName
        ? { epicAppName: storeItem.epicAppName }
        : {}),
      ...(backfillLinkConfirmed !== undefined
        ? { linkConfirmed: backfillLinkConfirmed }
        : {}),
    });

    const refreshedRow = await ctx.db.get(targetUserGame._id);
    const game = refreshedRow?.gameId
      ? await ctx.db.get(refreshedRow.gameId)
      : null;
    const display = refreshedRow
      ? resolveUserGameDisplay(refreshedRow, game, allItems)
      : null;

    return {
      userGameId: targetUserGame._id,
      matchedGameId: game?._id,
      matchedGameName: display?.name ?? storeItem.storeTitle,
      unlinked: !game,
    };
  },
});

export const upsertGameForUserInternal = internalMutation({
  args: {
    userId: v.id("users"),
    game: normalizedGameValidator,
    stores: v.optional(v.array(storeIdValidator)),
    storeMergeMode: v.optional(v.union(v.literal("merge"), v.literal("replace"))),
    status: v.optional(gameStatusValidator),
    playtimeMinutes: v.optional(v.number()),
    gogId: v.optional(v.string()),
    epicAppName: v.optional(v.string()),
    rawgLinkState: v.optional(rawgLinkStateValidator),
    linkConfirmed: v.optional(v.boolean()),
    storeItem: v.optional(storeEntitlementValidator),
  },
  returns: v.object({
    userGameId: v.id("userGames"),
    gameId: v.id("games"),
    alreadyOwned: v.boolean(),
  }),
  handler: async (ctx, args) => {
    return await upsertGameForUser(ctx, args);
  },
});

export const linkExistingGameForUserInternal = internalMutation({
  args: {
    userId: v.id("users"),
    gameId: v.id("games"),
    gogId: v.optional(v.string()),
    epicAppName: v.optional(v.string()),
    stores: v.optional(v.array(storeIdValidator)),
    storeMergeMode: v.optional(v.union(v.literal("merge"), v.literal("replace"))),
    status: v.optional(gameStatusValidator),
    playtimeMinutes: v.optional(v.number()),
    rawgLinkState: v.optional(rawgLinkStateValidator),
    linkConfirmed: v.optional(v.boolean()),
    storeItem: v.optional(storeEntitlementValidator),
  },
  returns: v.object({
    userGameId: v.id("userGames"),
    gameId: v.id("games"),
    alreadyOwned: v.boolean(),
  }),
  handler: async (ctx, args) => {
    return await linkExistingGameToUser(ctx, {
      userId: args.userId,
      gameId: args.gameId,
      stores: args.stores,
      storeMergeMode: args.storeMergeMode,
      status: args.status,
      playtimeMinutes: args.playtimeMinutes,
      gogId: args.gogId,
      epicAppName: args.epicAppName,
      rawgLinkState: args.rawgLinkState,
      linkConfirmed: args.linkConfirmed,
      storeItem: args.storeItem,
    });
  },
});

export const upsertUnlinkedStoreGameInternal = internalMutation({
  args: {
    userId: v.id("users"),
    storeItem: storeEntitlementValidator,
    stores: v.array(storeIdValidator),
  },
  returns: v.object({
    userGameId: v.id("userGames"),
    alreadyOwned: v.boolean(),
  }),
  handler: async (ctx, args) => {
    return await upsertUnlinkedStoreGameForUser(ctx, args);
  },
});

export const relinkUserGameInternal = internalMutation({
  args: {
    userId: v.id("users"),
    userGameId: v.id("userGames"),
    game: v.optional(normalizedGameValidator),
    existingGameId: v.optional(v.id("games")),
    mergeIfDuplicate: v.optional(v.boolean()),
  },
  returns: v.union(
    v.object({
      status: v.literal("relinked"),
      userGameId: v.id("userGames"),
      gameId: v.id("games"),
    }),
    v.object({
      status: v.literal("merged"),
      userGameId: v.id("userGames"),
      gameId: v.id("games"),
    }),
    v.object({
      status: v.literal("duplicate_exists"),
      existingUserGameId: v.id("userGames"),
      existingName: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    const userGame = await ctx.db.get(args.userGameId);
    if (!userGame || userGame.userId !== args.userId) {
      throw new Error("Game not found in your collection.");
    }

    let targetGameId = args.existingGameId;
    if (!targetGameId) {
      if (!args.game) {
        throw new Error("Missing RAWG game details.");
      }
      targetGameId = await ensureGameDocument(ctx, args.game);
    }

    const existingWithTarget = await ctx.db
      .query("userGames")
      .withIndex("by_user_and_game", (q) =>
        q.eq("userId", args.userId).eq("gameId", targetGameId),
      )
      .collect();

    const duplicate = existingWithTarget.find(
      (row) => row._id !== args.userGameId,
    );

    if (duplicate) {
      if (!args.mergeIfDuplicate) {
        const dupGame = await ctx.db.get(targetGameId);
        const dupItems = await ctx.db
          .query("userStoreItems")
          .withIndex("by_user_game", (q) => q.eq("userGameId", duplicate._id))
          .collect();
        const display = resolveUserGameDisplay(duplicate, dupGame, dupItems);
        return {
          status: "duplicate_exists" as const,
          existingUserGameId: duplicate._id,
          existingName: display.name,
        };
      }

      await mergeUserGameRows(ctx, {
        userId: args.userId,
        targetUserGameId: duplicate._id,
        sourceUserGameIds: [args.userGameId],
      });
      await ctx.db.patch(duplicate._id, {
        gameId: targetGameId,
        rawgLinkState: "manual",
        linkConfirmed: true,
      });

      return {
        status: "merged" as const,
        userGameId: duplicate._id,
        gameId: targetGameId,
      };
    }

    await ctx.db.patch(args.userGameId, {
      gameId: targetGameId,
      rawgLinkState: "manual",
      linkConfirmed: true,
    });

    return {
      status: "relinked" as const,
      userGameId: args.userGameId,
      gameId: targetGameId,
    };
  },
});

export const unlinkUserGameInternal = internalMutation({
  args: {
    userId: v.id("users"),
    userGameId: v.id("userGames"),
    fetchedStoreUpdates: v.optional(
      v.array(
        v.object({
          storeItemId: v.id("userStoreItems"),
          imageUrl: v.optional(v.string()),
          metadata: storeGameMetadataValidator,
        }),
      ),
    ),
  },
  returns: v.null(),
  handler: async (ctx, { userId, userGameId, fetchedStoreUpdates }) => {
    const userGame = await ctx.db.get(userGameId);
    if (!userGame || userGame.userId !== userId) {
      throw new Error("Game not found in your collection.");
    }

    for (const update of fetchedStoreUpdates ?? []) {
      const item = await ctx.db.get(update.storeItemId);
      if (!item || item.userId !== userId || item.userGameId !== userGameId) {
        continue;
      }
      await ctx.db.patch(item._id, {
        ...(update.imageUrl && !item.storeImageUrl
          ? { storeImageUrl: update.imageUrl }
          : {}),
        storeMetadata: mergeStoreMetadata(item.storeMetadata, update.metadata),
      });
    }

    const storeItems = await ctx.db
      .query("userStoreItems")
      .withIndex("by_user_game", (q) => q.eq("userGameId", userGameId))
      .collect();

    // If there are no linked store items to supply a fallback title, preserve the
    // current RAWG name in customMetadata so the row doesn't become "Untitled Game".
    let nextCustomMetadata = userGame.customMetadata;
    if (
      storeItems.length === 0 &&
      !nextCustomMetadata?.name &&
      userGame.gameId
    ) {
      const prevGame = await ctx.db.get(userGame.gameId);
      if (prevGame) {
        nextCustomMetadata = {
          ...(nextCustomMetadata ?? {}),
          name: prevGame.name,
        };
      }
    }

    await ctx.db.patch(userGameId, {
      gameId: undefined,
      rawgLinkState: "unlinked",
      linkConfirmed: true,
      ...(nextCustomMetadata !== userGame.customMetadata
        ? { customMetadata: nextCustomMetadata }
        : {}),
    });

    return null;
  },
});

export const patchStoreItemMetadataInternal = internalMutation({
  args: {
    userId: v.id("users"),
    updates: v.array(
      v.object({
        storeItemId: v.id("userStoreItems"),
        imageUrl: v.optional(v.string()),
        metadata: storeGameMetadataValidator,
      }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, { userId, updates }) => {
    for (const update of updates) {
      const item = await ctx.db.get(update.storeItemId);
      if (!item || item.userId !== userId) continue;
      await ctx.db.patch(item._id, {
        ...(update.imageUrl ? { storeImageUrl: update.imageUrl } : {}),
        storeMetadata: mergeStoreMetadata(item.storeMetadata, update.metadata),
      });
    }
    return null;
  },
});

export const patchGameMetadataInternal = internalMutation({
  args: {
    gameId: v.id("games"),
    game: normalizedGameValidator,
  },
  returns: v.null(),
  handler: async (ctx, { gameId, game }) => {
    const existing = await ctx.db.get(gameId);
    if (!existing) return null;

    await ctx.db.patch(gameId, {
      name: game.name,
      slug: game.slug,
      normalizedName: game.normalizedName ?? normalizeGameName(game.name),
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
      metadataUpdatedAt: Date.now(),
    });
    return null;
  },
});
