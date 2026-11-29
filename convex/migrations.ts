import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import {
  getEffectiveStores,
  mergeStores,
  normalizeGameName,
  type StoreId,
} from "./lib/domain";
import { resolveLinkConfirmed, resolveUserGameDisplay } from "./lib/userGames";

const BATCH_SIZE = 100;

/**
 * Idempotent paginated migration that:
 * 1. Backfills `games.normalizedName` for fast local cache matching.
 * 2. Migrates legacy `userGames.ownedOnSteam/Epic/Gog` booleans into `stores[]`.
 */
export const backfillGamesNormalizedName = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.object({ updated: v.number(), isDone: v.boolean() }),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db
      .query("games")
      .paginate({ numItems: BATCH_SIZE, cursor: cursor ?? null });

    let updated = 0;
    for (const game of page.page) {
      if (!game.normalizedName) {
        await ctx.db.patch(game._id, {
          normalizedName: normalizeGameName(game.name),
        });
        updated += 1;
      }
    }

    if (!page.isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.migrations.backfillGamesNormalizedName,
        { cursor: page.continueCursor },
      );
    }

    return { updated, isDone: page.isDone };
  },
});

export const backfillUserGameStores = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.object({ updated: v.number(), isDone: v.boolean() }),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db
      .query("userGames")
      .paginate({ numItems: BATCH_SIZE, cursor: cursor ?? null });

    let updated = 0;
    for (const row of page.page) {
      const hasLegacyFields =
        row.ownedOnSteam !== undefined ||
        row.ownedOnEpic !== undefined ||
        row.ownedOnGog !== undefined;

      if (row.stores === undefined || hasLegacyFields) {
        await ctx.db.patch(row._id, {
          stores: getEffectiveStores(row),
          ownedOnSteam: undefined,
          ownedOnEpic: undefined,
          ownedOnGog: undefined,
        });
        updated += 1;
      }
    }

    if (!page.isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.migrations.backfillUserGameStores,
        { cursor: page.continueCursor },
      );
    }

    return { updated, isDone: page.isDone };
  },
});

export const backfillUserGameLinkConfirmed = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.object({ updated: v.number(), isDone: v.boolean() }),
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db
      .query("userGames")
      .paginate({ numItems: BATCH_SIZE, cursor: cursor ?? null });

    let updated = 0;
    for (const row of page.page) {
      if (row.linkConfirmed !== undefined) continue;
      const [game, storeItems] = await Promise.all([
        row.gameId ? ctx.db.get(row.gameId) : Promise.resolve(null),
        ctx.db
          .query("userStoreItems")
          .withIndex("by_user_game", (q) => q.eq("userGameId", row._id))
          .collect(),
      ]);
      const linkConfirmed = resolveLinkConfirmed(row, game, storeItems);
      await ctx.db.patch(row._id, { linkConfirmed });
      updated += 1;
    }

    if (!page.isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.migrations.backfillUserGameLinkConfirmed,
        { cursor: page.continueCursor },
      );
    }

    return { updated, isDone: page.isDone };
  },
});

/**
 * Convenience entrypoint to schedule all non-destructive backfills.
 */
export const runCatalogBackfill = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await ctx.scheduler.runAfter(
      0,
      internal.migrations.backfillGamesNormalizedName,
      { cursor: null },
    );
    await ctx.scheduler.runAfter(
      0,
      internal.migrations.backfillUserGameStores,
      { cursor: null },
    );
    await ctx.scheduler.runAfter(
      0,
      internal.migrations.backfillUserGameLinkConfirmed,
      { cursor: null },
    );
    return null;
  },
});

/**
 * Removes games (or strips store tags) for connected stores (`linkedStoreAccounts`)
 * that are no longer backed by a synced `userStoreItems` entitlement.
 * Leaves "No store" entries and non-connected stores untouched.
 */
export const pruneUnbackedConnectedStoreGames = internalMutation({
  args: {
    userId: v.id("users"),
    dryRun: v.optional(v.boolean()),
  },
  returns: v.object({
    connectedStores: v.array(v.string()),
    deletedCount: v.number(),
    trimmedCount: v.number(),
    untouchedNoStoreCount: v.number(),
    deletedNames: v.array(v.string()),
    trimmedEntries: v.array(
      v.object({
        name: v.string(),
        removedStores: v.array(v.string()),
        keptStores: v.array(v.string()),
      }),
    ),
  }),
  handler: async (ctx, { userId, dryRun }) => {
    const linkedAccounts = await ctx.db
      .query("linkedStoreAccounts")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    const connectedStores = new Set<StoreId>(
      linkedAccounts.map((account) => account.store),
    );
    if (connectedStores.size === 0) {
      return {
        connectedStores: [],
        deletedCount: 0,
        trimmedCount: 0,
        untouchedNoStoreCount: 0,
        deletedNames: [],
        trimmedEntries: [],
      };
    }

    const userGames = await ctx.db
      .query("userGames")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    let deletedCount = 0;
    let trimmedCount = 0;
    let untouchedNoStoreCount = 0;
    const deletedNames: string[] = [];
    const trimmedEntries: Array<{
      name: string;
      removedStores: string[];
      keptStores: string[];
    }> = [];

    for (const row of userGames) {
      const storeItems = await ctx.db
        .query("userStoreItems")
        .withIndex("by_user_game", (q) => q.eq("userGameId", row._id))
        .collect();

      const effectiveStores = getEffectiveStores(row);
      if (effectiveStores.length === 0 && storeItems.length === 0) {
        untouchedNoStoreCount += 1;
        continue;
      }

      const backedStores = new Set<StoreId>(storeItems.map((i) => i.store));
      const keptStores = mergeStores(
        effectiveStores.filter(
          (store) => !connectedStores.has(store) || backedStores.has(store),
        ),
        storeItems.map((i) => i.store),
      );

      if (keptStores.length === 0 && storeItems.length === 0) {
        const game = row.gameId ? await ctx.db.get(row.gameId) : null;
        const display = resolveUserGameDisplay(row, game, storeItems);
        if (!dryRun) {
          await ctx.db.delete(row._id);
        }
        deletedCount += 1;
        deletedNames.push(display.name);
        continue;
      }

      const removedStores = effectiveStores.filter(
        (store) => connectedStores.has(store) && !backedStores.has(store),
      );
      if (removedStores.length > 0) {
        const game = row.gameId ? await ctx.db.get(row.gameId) : null;
        const display = resolveUserGameDisplay(row, game, storeItems);
        if (!dryRun) {
          await ctx.db.patch(row._id, {
            stores: keptStores,
            ownedOnSteam: undefined,
            ownedOnEpic: undefined,
            ownedOnGog: undefined,
            ...(removedStores.includes("gog") ? { gogId: undefined } : {}),
            ...(removedStores.includes("epic")
              ? { epicAppName: undefined }
              : {}),
          });
        }
        trimmedCount += 1;
        trimmedEntries.push({
          name: display.name,
          removedStores,
          keptStores,
        });
      }
    }

    return {
      connectedStores: [...connectedStores],
      deletedCount,
      trimmedCount,
      untouchedNoStoreCount,
      deletedNames,
      trimmedEntries,
    };
  },
});
