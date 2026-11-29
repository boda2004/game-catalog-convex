import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import {
  gameStatusValidator,
  normalizeGameName,
  normalizedGameValidator,
  storeIdValidator,
} from "./lib/domain";
import { linkExistingGameToUser, upsertGameForUser } from "./lib/userGames";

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

export const getGameMetaForRefresh = internalQuery({
  args: { gameId: v.id("games") },
  returns: v.union(
    v.object({
      _id: v.id("games"),
      rawgId: v.number(),
      steamAppId: v.optional(v.number()),
      gogId: v.optional(v.string()),
      epicAppName: v.optional(v.string()),
    }),
    v.null(),
  ),
  handler: async (ctx, { gameId }) => {
    const game = await ctx.db.get(gameId);
    if (!game) return null;
    return {
      _id: game._id,
      rawgId: game.rawgId,
      steamAppId: game.steamAppId,
      gogId: game.gogId,
      epicAppName: game.epicAppName,
    };
  },
});

/**
 * Checks local cached `games` before hitting external APIs:
 * 1. Exact Steam App ID / GOG ID / Epic App Name match (indexed)
 * 2. Exact normalized title match (indexed)
 */
export const findLocalGameMatch = internalQuery({
  args: {
    name: v.string(),
    steamAppId: v.optional(v.number()),
    gogId: v.optional(v.string()),
    epicAppName: v.optional(v.string()),
  },
  returns: v.union(
    v.object({
      _id: v.id("games"),
      name: v.string(),
      rawgId: v.number(),
    }),
    v.null(),
  ),
  handler: async (ctx, { name, steamAppId, gogId, epicAppName }) => {
    if (steamAppId !== undefined) {
      const bySteam = await ctx.db
        .query("games")
        .withIndex("by_steam_app_id", (q) => q.eq("steamAppId", steamAppId))
        .first();
      if (bySteam) {
        return { _id: bySteam._id, name: bySteam.name, rawgId: bySteam.rawgId };
      }
    }

    const cleanGogId = gogId?.trim();
    if (cleanGogId) {
      const byGog = await ctx.db
        .query("games")
        .withIndex("by_gog_id", (q) => q.eq("gogId", cleanGogId))
        .first();
      if (byGog) {
        return { _id: byGog._id, name: byGog.name, rawgId: byGog.rawgId };
      }
    }

    const cleanEpicAppName = epicAppName?.trim();
    if (cleanEpicAppName) {
      const byEpic = await ctx.db
        .query("games")
        .withIndex("by_epic_app_name", (q) =>
          q.eq("epicAppName", cleanEpicAppName),
        )
        .first();
      if (byEpic) {
        return { _id: byEpic._id, name: byEpic.name, rawgId: byEpic.rawgId };
      }
    }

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
  },
  returns: v.object({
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
    steamAppId: v.optional(v.number()),
    gogId: v.optional(v.string()),
    epicAppName: v.optional(v.string()),
    stores: v.optional(v.array(storeIdValidator)),
    storeMergeMode: v.optional(v.union(v.literal("merge"), v.literal("replace"))),
    status: v.optional(gameStatusValidator),
    playtimeMinutes: v.optional(v.number()),
  },
  returns: v.object({
    gameId: v.id("games"),
    alreadyOwned: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const cleanGogId = args.gogId?.trim() || undefined;
    const cleanEpicAppName = args.epicAppName?.trim() || undefined;

    if (
      args.steamAppId !== undefined ||
      cleanGogId !== undefined ||
      cleanEpicAppName !== undefined
    ) {
      const game = await ctx.db.get(args.gameId);
      if (game) {
        const patch: Record<string, unknown> = {};
        if (args.steamAppId !== undefined && game.steamAppId === undefined) {
          patch.steamAppId = args.steamAppId;
        }
        if (cleanGogId !== undefined && game.gogId === undefined) {
          patch.gogId = cleanGogId;
        }
        if (cleanEpicAppName !== undefined && game.epicAppName === undefined) {
          patch.epicAppName = cleanEpicAppName;
        }
        if (Object.keys(patch).length > 0) {
          await ctx.db.patch(args.gameId, patch);
        }
      }
    }
    return await linkExistingGameToUser(ctx, {
      userId: args.userId,
      gameId: args.gameId,
      stores: args.stores,
      storeMergeMode: args.storeMergeMode,
      status: args.status,
      playtimeMinutes: args.playtimeMinutes,
      gogId: cleanGogId,
      epicAppName: cleanEpicAppName,
    });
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
      ...(game.steamAppId !== undefined ? { steamAppId: game.steamAppId } : {}),
      ...(game.gogId !== undefined ? { gogId: game.gogId } : {}),
      ...(game.epicAppName !== undefined
        ? { epicAppName: game.epicAppName }
        : {}),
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
