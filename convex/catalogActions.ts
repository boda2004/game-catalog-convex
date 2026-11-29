import { v } from "convex/values";
import { action } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  gameStatusValidator,
  storeIdValidator,
  type StoreGameMetadata,
} from "./lib/domain";
import { fetchGogProductDetails } from "./providers/gog";
import { fetchRawgGameDetails, searchRawgGames } from "./providers/rawg";
import { fetchSteamAppDetails } from "./providers/steam";

function getRawgApiKey(): string {
  const apiKey = process.env.RAWG_API_KEY;
  if (!apiKey) {
    throw new Error("RAWG API key is not configured on the server.");
  }
  return apiKey;
}

export const searchExternalGames = action({
  args: { query: v.string() },
  returns: v.array(
    v.object({
      rawgId: v.number(),
      name: v.string(),
      slug: v.string(),
      backgroundImage: v.optional(v.string()),
      released: v.optional(v.string()),
      rating: v.optional(v.number()),
      metacritic: v.optional(v.number()),
      platforms: v.array(v.string()),
      genres: v.array(v.string()),
    }),
  ),
  handler: async (ctx, { query }) => {
    const userId = await ctx.runQuery(internal.auth.getCurrentUserId, {});
    if (!userId) {
      throw new Error("Unauthorized");
    }

    const trimmed = query.trim();
    if (!trimmed) return [];

    return await searchRawgGames(trimmed, getRawgApiKey(), 10);
  },
});

export const addGameByRawgId = action({
  args: {
    rawgId: v.number(),
    stores: v.optional(v.array(storeIdValidator)),
    status: v.optional(gameStatusValidator),
  },
  returns: v.object({
    userGameId: v.id("userGames"),
    gameId: v.id("games"),
    alreadyOwned: v.boolean(),
  }),
  handler: async (
    ctx,
    args,
  ): Promise<{
    userGameId: Id<"userGames">;
    gameId: Id<"games">;
    alreadyOwned: boolean;
  }> => {
    const userId = await ctx.runQuery(internal.auth.getCurrentUserId, {});
    if (!userId) {
      throw new Error("Unauthorized");
    }

    // Check shared local games cache before calling RAWG
    const cached = await ctx.runQuery(internal.gamesInternal.getGameByRawgId, {
      rawgId: args.rawgId,
    });

    if (cached) {
      return await ctx.runMutation(
        internal.gamesInternal.linkExistingGameForUserInternal,
        {
          userId,
          gameId: cached._id,
          stores: args.stores ?? [],
          storeMergeMode: "replace",
          status: args.status,
          rawgLinkState: "manual",
          linkConfirmed: true,
        },
      );
    }

    const game = await fetchRawgGameDetails(args.rawgId, getRawgApiKey());
    return await ctx.runMutation(
      internal.gamesInternal.upsertGameForUserInternal,
      {
        userId,
        game,
        stores: args.stores ?? [],
        storeMergeMode: "replace",
        status: args.status,
        rawgLinkState: "manual",
        linkConfirmed: true,
      },
    );
  },
});

export const refreshGameMetadata = action({
  args: { userGameId: v.id("userGames") },
  returns: v.null(),
  handler: async (ctx, { userGameId }) => {
    const userId = await ctx.runQuery(internal.auth.getCurrentUserId, {});
    if (!userId) {
      throw new Error("Unauthorized");
    }

    const context = await ctx.runQuery(
      internal.gamesInternal.getUserGameContextForAction,
      { userId, userGameId },
    );
    if (!context) {
      throw new Error("Game not found in your collection.");
    }
    if (!context.gameId || context.rawgId === undefined) {
      throw new Error("This game is not linked to RAWG.");
    }

    const fresh = await fetchRawgGameDetails(context.rawgId, getRawgApiKey());

    await ctx.runMutation(internal.gamesInternal.patchGameMetadataInternal, {
      gameId: context.gameId,
      game: fresh,
    });
    return null;
  },
});

/**
 * Manually relinks a user's catalog entry to a chosen RAWG game.
 * Marks `rawgLinkState = "manual"` so future store syncs never overwrite it.
 * If another row in the user's library is already linked to that RAWG game,
 * either returns `duplicate_exists` for confirmation or merges them when
 * `mergeIfDuplicate` is true.
 */
type RelinkResult =
  | {
      status: "relinked";
      userGameId: Id<"userGames">;
      gameId: Id<"games">;
    }
  | {
      status: "merged";
      userGameId: Id<"userGames">;
      gameId: Id<"games">;
    }
  | {
      status: "duplicate_exists";
      existingUserGameId: Id<"userGames">;
      existingName: string;
    };

export const relinkUserGameToRawg = action({
  args: {
    userGameId: v.id("userGames"),
    rawgId: v.number(),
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
  handler: async (ctx, args): Promise<RelinkResult> => {
    const userId = await ctx.runQuery(internal.auth.getCurrentUserId, {});
    if (!userId) {
      throw new Error("Unauthorized");
    }

    const context = await ctx.runQuery(
      internal.gamesInternal.getUserGameContextForAction,
      { userId, userGameId: args.userGameId },
    );
    if (!context) {
      throw new Error("Game not found in your collection.");
    }

    const cached = await ctx.runQuery(internal.gamesInternal.getGameByRawgId, {
      rawgId: args.rawgId,
    });

    if (cached) {
      return await ctx.runMutation(
        internal.gamesInternal.relinkUserGameInternal,
        {
          userId,
          userGameId: args.userGameId,
          existingGameId: cached._id,
          mergeIfDuplicate: args.mergeIfDuplicate,
        },
      );
    }

    const fetched = await fetchRawgGameDetails(args.rawgId, getRawgApiKey());
    return await ctx.runMutation(
      internal.gamesInternal.relinkUserGameInternal,
      {
        userId,
        userGameId: args.userGameId,
        game: fetched,
        mergeIfDuplicate: args.mergeIfDuplicate,
      },
    );
  },
});

async function fetchMissingStorefrontMetadata(
  storeItems: ReadonlyArray<{
    _id: Id<"userStoreItems">;
    store: "steam" | "gog" | "epic";
    externalId: string;
    steamAppId?: number;
    gogId?: string;
    hasStoreMetadata: boolean;
  }>,
  forceRefresh: boolean,
): Promise<
  Array<{
    storeItemId: Id<"userStoreItems">;
    imageUrl?: string;
    metadata: StoreGameMetadata;
  }>
> {
  const updates: Array<{
    storeItemId: Id<"userStoreItems">;
    imageUrl?: string;
    metadata: StoreGameMetadata;
  }> = [];

  for (const item of storeItems) {
    if (!forceRefresh && item.hasStoreMetadata) continue;

    if (item.store === "steam") {
      const appId = item.steamAppId ?? Number(item.externalId);
      if (Number.isInteger(appId) && appId > 0) {
        const details = await fetchSteamAppDetails(appId);
        if (details) {
          updates.push({
            storeItemId: item._id,
            imageUrl: details.imageUrl,
            metadata: details.metadata,
          });
        }
      }
    } else if (item.store === "gog") {
      const gogId = item.gogId ?? item.externalId;
      if (gogId) {
        const details = await fetchGogProductDetails(gogId);
        if (details) {
          updates.push({
            storeItemId: item._id,
            imageUrl: details.imageUrl,
            metadata: details.metadata,
          });
        }
      }
    }
  }

  return updates;
}

/**
 * Unlinks a catalog entry from RAWG, marking `rawgLinkState = "unlinked"` so
 * future syncs don't re-attach it. Automatically fetches fallback metadata from
 * Steam or GOG if linked store items don't have rich metadata yet.
 */
export const unlinkUserGameFromRawg = action({
  args: {
    userGameId: v.id("userGames"),
    fetchStoreMetadata: v.optional(v.boolean()),
  },
  returns: v.object({
    fetchedStoreInfo: v.boolean(),
  }),
  handler: async (
    ctx,
    { userGameId, fetchStoreMetadata },
  ): Promise<{ fetchedStoreInfo: boolean }> => {
    const userId = await ctx.runQuery(internal.auth.getCurrentUserId, {});
    if (!userId) {
      throw new Error("Unauthorized");
    }

    const context = await ctx.runQuery(
      internal.gamesInternal.getUserGameContextForAction,
      { userId, userGameId },
    );
    if (!context) {
      throw new Error("Game not found in your collection.");
    }

    const updates =
      fetchStoreMetadata === false
        ? []
        : await fetchMissingStorefrontMetadata(context.storeItems, false);

    await ctx.runMutation(internal.gamesInternal.unlinkUserGameInternal, {
      userId,
      userGameId,
      fetchedStoreUpdates: updates,
    });

    return { fetchedStoreInfo: updates.length > 0 };
  },
});

/**
 * Fetches/refreshes fallback metadata directly from linked Steam or GOG storefronts.
 */
export const refreshStoreMetadata = action({
  args: { userGameId: v.id("userGames") },
  returns: v.object({
    updatedCount: v.number(),
  }),
  handler: async (
    ctx,
    { userGameId },
  ): Promise<{ updatedCount: number }> => {
    const userId = await ctx.runQuery(internal.auth.getCurrentUserId, {});
    if (!userId) {
      throw new Error("Unauthorized");
    }

    const context = await ctx.runQuery(
      internal.gamesInternal.getUserGameContextForAction,
      { userId, userGameId },
    );
    if (!context) {
      throw new Error("Game not found in your collection.");
    }

    const updates = await fetchMissingStorefrontMetadata(
      context.storeItems,
      true,
    );

    if (updates.length > 0) {
      await ctx.runMutation(
        internal.gamesInternal.patchStoreItemMetadataInternal,
        {
          userId,
          updates,
        },
      );
    }

    return { updatedCount: updates.length };
  },
});
