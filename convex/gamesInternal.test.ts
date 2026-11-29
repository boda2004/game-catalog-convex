/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  mergeUserGameRows,
  resolveUserGameDisplay,
  splitStoreItemForUser,
} from "./lib/userGames";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

function createTest() {
  return convexTest(schema, modules);
}

async function readResolvedDetail(
  t: ReturnType<typeof createTest>,
  userGameId: Id<"userGames">,
) {
  return await t.run(async (ctx) => {
    const userGame = await ctx.db.get(userGameId);
    if (!userGame) return null;
    const game = userGame.gameId ? await ctx.db.get(userGame.gameId) : null;
    const storeItems = await ctx.db
      .query("userStoreItems")
      .withIndex("by_user_game", (q) => q.eq("userGameId", userGameId))
      .collect();
    return {
      ...resolveUserGameDisplay(userGame, game, storeItems),
      storeItems,
    };
  });
}

describe("Convex backend games, relink/unlink, merge/split & migrations", () => {
  it("upserts games, tracks per-user store entitlements without poisoning shared cache, and preserves playtime", async () => {
    const t = createTest();

    const userId = await t.run(async (ctx) => {
      return await ctx.db.insert("users", {});
    });

    const first = await t.mutation(
      internal.gamesInternal.upsertGameForUserInternal,
      {
        userId,
        game: {
          rawgId: 3328,
          name: "The Witcher® 3: Wild Hunt",
          slug: "the-witcher-3-wild-hunt",
          platforms: ["PC"],
          genres: ["RPG"],
          developers: ["CD PROJEKT RED"],
          publishers: ["CD PROJEKT RED"],
          tags: ["Open World"],
        },
        stores: ["steam"],
        playtimeMinutes: 120,
        storeItem: {
          store: "steam",
          externalId: "292030",
          storeTitle: "The Witcher 3: Wild Hunt",
          steamAppId: 292030,
          playtimeMinutes: 120,
        },
      },
    );

    expect(first.alreadyOwned).toBe(false);

    // Local shared cache hits by normalizedName (stripped trademark symbol)
    const byName = await t.query(internal.gamesInternal.findLocalGameMatch, {
      name: "The Witcher 3: Wild Hunt",
    });
    expect(byName?._id).toBe(first.gameId);

    // Shared `games` document stays free of per-store IDs
    const sharedGame = await t.run(async (ctx) => ctx.db.get(first.gameId));
    expect(sharedGame?.steamAppId).toBeUndefined();

    // Re-syncing Steam entitlement hits userStoreItems directly & updates playtime
    const resynced = await t.mutation(
      internal.gamesInternal.syncExistingStoreItemInternal,
      {
        userId,
        storeItem: {
          store: "steam",
          externalId: "292030",
          storeTitle: "The Witcher 3: Wild Hunt",
          steamAppId: 292030,
          playtimeMinutes: 300,
        },
      },
    );
    expect(resynced?.userGameId).toBe(first.userGameId);

    // Linking a GOG copy onto the same game combines stores cleanly
    const second = await t.mutation(
      internal.gamesInternal.linkExistingGameForUserInternal,
      {
        userId,
        gameId: first.gameId,
        stores: ["gog"],
        storeMergeMode: "merge",
        gogId: "1207664663",
        storeItem: {
          store: "gog",
          externalId: "1207664663",
          storeTitle: "The Witcher 3: Wild Hunt - Complete Edition",
          gogId: "1207664663",
        },
      },
    );

    expect(second.alreadyOwned).toBe(true);
    expect(second.userGameId).toBe(first.userGameId);

    const userGame = await t.run(async (ctx) => ctx.db.get(first.userGameId));
    expect(userGame?.stores).toEqual(["steam", "gog"]);
    expect(userGame?.playtimeMinutes).toBe(300);
    expect(userGame?.gogId).toBe("1207664663");
  });

  it("backfills legacy ownedOn* flags and games.normalizedName non-destructively", async () => {
    const t = createTest();

    const { gameId, userGameId } = await t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", {});
      const gId = await ctx.db.insert("games", {
        rawgId: 99,
        name: "Hades™",
        slug: "hades",
        platforms: ["PC"],
        genres: ["Indie"],
        developers: ["Supergiant Games"],
        publishers: ["Supergiant Games"],
        tags: [],
        addedAt: Date.now(),
      });
      const ugId = await ctx.db.insert("userGames", {
        userId,
        gameId: gId,
        addedAt: Date.now(),
        ownedOnSteam: true,
        ownedOnEpic: false,
        ownedOnGog: true,
      });
      return { gameId: gId, userGameId: ugId };
    });

    const gameMigration = await t.mutation(
      internal.migrations.backfillGamesNormalizedName,
      { cursor: null },
    );
    expect(gameMigration.updated).toBe(1);
    expect(gameMigration.isDone).toBe(true);

    const storeMigration = await t.mutation(
      internal.migrations.backfillUserGameStores,
      { cursor: null },
    );
    expect(storeMigration.updated).toBe(1);
    expect(storeMigration.isDone).toBe(true);

    const migrated = await t.run(async (ctx) => {
      const game = await ctx.db.get(gameId);
      const userGame = await ctx.db.get(userGameId);
      return { game, userGame };
    });

    expect(migrated.game?.normalizedName).toBe("hades");
    expect(migrated.userGame?.stores).toEqual(["steam", "gog"]);
    expect(migrated.userGame?.ownedOnSteam).toBeUndefined();
    expect(migrated.userGame?.ownedOnEpic).toBeUndefined();
    expect(migrated.userGame?.ownedOnGog).toBeUndefined();
  });

  it("supports unlinking from RAWG with store metadata fallback and preserves unlink on re-sync", async () => {
    const t = createTest();
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));

    const created = await t.mutation(
      internal.gamesInternal.upsertGameForUserInternal,
      {
        userId,
        game: {
          rawgId: 500,
          name: "Wrong RAWG Match",
          slug: "wrong-rawg-match",
          platforms: ["PC"],
          genres: ["Action"],
          developers: ["Wrong Studio"],
          publishers: [],
          tags: [],
        },
        stores: ["steam"],
        playtimeMinutes: 45,
        storeItem: {
          store: "steam",
          externalId: "777777",
          storeTitle: "My True Indie Game",
          storeImageUrl: "https://cdn.steam.test/777777/header.jpg",
          steamAppId: 777777,
          playtimeMinutes: 45,
        },
      },
    );

    const storeItemId = await t.run(async (ctx) => {
      const items = await ctx.db
        .query("userStoreItems")
        .withIndex("by_user_game", (q) =>
          q.eq("userGameId", created.userGameId),
        )
        .collect();
      return items[0]._id;
    });

    // Unlink from RAWG and attach Steam fallback metadata
    await t.mutation(internal.gamesInternal.unlinkUserGameInternal, {
      userId,
      userGameId: created.userGameId,
      fetchedStoreUpdates: [
        {
          storeItemId,
          imageUrl: "https://cdn.steam.test/777777/header.jpg",
          metadata: {
            description: "Steam fallback description",
            genres: ["Indie"],
            platforms: ["PC"],
            developers: ["True Indie Dev"],
          },
        },
      ],
    });

    const detail = await readResolvedDetail(t, created.userGameId);
    expect(detail?.rawgLinkState).toBe("unlinked");
    expect(detail?.rawgId).toBeUndefined();
    expect(detail?.name).toBe("My True Indie Game");
    expect(detail?.backgroundImage).toBe(
      "https://cdn.steam.test/777777/header.jpg",
    );
    expect(detail?.description).toBe("Steam fallback description");
    expect(detail?.developers).toEqual(["True Indie Dev"]);

    // Subsequent Steam re-sync updates playtime WITHOUT re-linking to RAWG
    const resync = await t.mutation(
      internal.gamesInternal.syncExistingStoreItemInternal,
      {
        userId,
        storeItem: {
          store: "steam",
          externalId: "777777",
          storeTitle: "My True Indie Game",
          steamAppId: 777777,
          playtimeMinutes: 90,
        },
      },
    );
    expect(resync?.unlinked).toBe(true);
    expect(resync?.userGameId).toBe(created.userGameId);

    const afterResync = await readResolvedDetail(t, created.userGameId);
    expect(afterResync?.rawgLinkState).toBe("unlinked");
    expect(afterResync?.playtimeMinutes).toBe(90);

    // Custom metadata overrides take precedence over store fallback
    await t.run(async (ctx) => {
      await ctx.db.patch(created.userGameId, {
        customMetadata: {
          name: "My Custom Title",
          genres: ["Puzzle", "Indie"],
        },
      });
    });
    const afterCustom = await readResolvedDetail(t, created.userGameId);
    expect(afterCustom?.name).toBe("My Custom Title");
    expect(afterCustom?.genres).toEqual(["Puzzle", "Indie"]);
  });

  it("relinks to a different RAWG game, detects duplicates, and merges cleanly", async () => {
    const t = createTest();
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));

    // Row 1: Steam copy matched to wrong RAWG game
    const steamRow = await t.mutation(
      internal.gamesInternal.upsertGameForUserInternal,
      {
        userId,
        game: {
          rawgId: 111,
          name: "Wrong Game",
          slug: "wrong-game",
          platforms: ["PC"],
          genres: [],
          developers: [],
          publishers: [],
          tags: [],
        },
        stores: ["steam"],
        playtimeMinutes: 60,
        storeItem: {
          store: "steam",
          externalId: "870780",
          storeTitle: "Control Ultimate Edition",
          steamAppId: 870780,
          playtimeMinutes: 60,
        },
      },
    );

    // Row 2: Epic copy already matched to real RAWG game "Control"
    const epicRow = await t.mutation(
      internal.gamesInternal.upsertGameForUserInternal,
      {
        userId,
        game: {
          rawgId: 58175,
          name: "Control",
          slug: "control",
          platforms: ["PC"],
          genres: ["Action"],
          developers: ["Remedy Entertainment"],
          publishers: ["505 Games"],
          tags: [],
        },
        stores: ["epic"],
        epicAppName: "Calluna",
        storeItem: {
          store: "epic",
          externalId: "Calluna",
          storeTitle: "Control",
          epicAppName: "Calluna",
        },
      },
    );

    // Relinking steamRow to RAWG #58175 detects duplicate first
    const dupCheck = await t.mutation(
      internal.gamesInternal.relinkUserGameInternal,
      {
        userId,
        userGameId: steamRow.userGameId,
        existingGameId: epicRow.gameId,
      },
    );
    expect(dupCheck).toEqual({
      status: "duplicate_exists",
      existingUserGameId: epicRow.userGameId,
      existingName: "Control",
    });

    // Confirming merge combines both rows into epicRow
    const merged = await t.mutation(
      internal.gamesInternal.relinkUserGameInternal,
      {
        userId,
        userGameId: steamRow.userGameId,
        existingGameId: epicRow.gameId,
        mergeIfDuplicate: true,
      },
    );
    expect(merged).toEqual({
      status: "merged",
      userGameId: epicRow.userGameId,
      gameId: epicRow.gameId,
    });

    const remainingRows = await t.run(async (ctx) =>
      ctx.db
        .query("userGames")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect(),
    );
    expect(remainingRows).toHaveLength(1);

    const mergedDetail = await readResolvedDetail(t, epicRow.userGameId);
    expect(mergedDetail?.stores).toEqual(["steam", "epic"]);
    expect(mergedDetail?.epicAppName).toBe("Calluna");
    expect(mergedDetail?.playtimeMinutes).toBe(60);

    // Re-syncing Steam later routes into the merged row without creating a duplicate
    const steamResync = await t.mutation(
      internal.gamesInternal.syncExistingStoreItemInternal,
      {
        userId,
        storeItem: {
          store: "steam",
          externalId: "870780",
          storeTitle: "Control Ultimate Edition",
          steamAppId: 870780,
          playtimeMinutes: 150,
        },
      },
    );
    expect(steamResync?.userGameId).toBe(epicRow.userGameId);

    const detail = await readResolvedDetail(t, epicRow.userGameId);
    expect(detail?.playtimeMinutes).toBe(150);
    expect(detail?.storeItems).toHaveLength(2);
  });

  it("merges multiple differently-named rows and splits a store copy back out", async () => {
    const t = createTest();
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));

    const rowA = await t.mutation(
      internal.gamesInternal.upsertUnlinkedStoreGameInternal,
      {
        userId,
        stores: ["steam"],
        storeItem: {
          store: "steam",
          externalId: "1001",
          storeTitle: "Game Alpha: Director's Cut",
          steamAppId: 1001,
          playtimeMinutes: 100,
        },
      },
    );
    const rowB = await t.mutation(
      internal.gamesInternal.upsertUnlinkedStoreGameInternal,
      {
        userId,
        stores: ["gog"],
        storeItem: {
          store: "gog",
          externalId: "2002",
          storeTitle: "Game Alpha Classic",
          gogId: "2002",
        },
      },
    );

    await t.run(async (ctx) => {
      await ctx.db.patch(rowA.userGameId, {
        notes: "Note from Steam",
        status: "playing",
      });
      await ctx.db.patch(rowB.userGameId, {
        notes: "Note from GOG",
        userRating: 5,
      });
      await mergeUserGameRows(ctx, {
        userId,
        targetUserGameId: rowA.userGameId,
        sourceUserGameIds: [rowB.userGameId],
      });
    });

    const mergedDetail = await readResolvedDetail(t, rowA.userGameId);
    expect(mergedDetail?.stores).toEqual(["steam", "gog"]);
    expect(mergedDetail?.gogId).toBe("2002");
    expect(mergedDetail?.status).toBe("playing");
    expect(mergedDetail?.userRating).toBe(5);
    expect(mergedDetail?.notes).toBe("Note from Steam\n\nNote from GOG");
    expect(mergedDetail?.storeItems).toHaveLength(2);

    // Split the GOG copy back out into its own unlinked entry
    const gogStoreItem = mergedDetail!.storeItems.find(
      (item) => item.store === "gog",
    )!;
    const splitRes = await t.run(async (ctx) =>
      splitStoreItemForUser(ctx, {
        userId,
        userGameId: rowA.userGameId,
        storeItemId: gogStoreItem._id,
      }),
    );

    const allRows = await t.run(async (ctx) =>
      ctx.db
        .query("userGames")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect(),
    );
    expect(allRows).toHaveLength(2);

    const originalAfter = await readResolvedDetail(t, rowA.userGameId);
    const splitRow = await readResolvedDetail(t, splitRes.newUserGameId);
    expect(originalAfter?.stores).toEqual(["steam"]);
    expect(splitRow?.stores).toEqual(["gog"]);
    expect(splitRow?.name).toBe("Game Alpha Classic");
    expect(splitRow?.gogId).toBe("2002");
    expect(splitRow?.linkConfirmed).toBe(false);
  });

  it("auto-confirms exact title matches, flags fuzzy/unlinked rows, and supports backfill", async () => {
    const t = createTest();
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));

    // Exact title match (ignoring trademark symbol) -> auto-confirmed
    const exactMatch = await t.mutation(
      internal.gamesInternal.upsertGameForUserInternal,
      {
        userId,
        game: {
          rawgId: 1001,
          name: "Hades",
          slug: "hades",
          platforms: ["PC"],
          genres: ["Action"],
          developers: ["Supergiant Games"],
          publishers: ["Supergiant Games"],
          tags: [],
        },
        stores: ["steam"],
        storeItem: {
          store: "steam",
          externalId: "1145360",
          storeTitle: "Hades™",
          steamAppId: 1145360,
        },
      },
    );

    // Fuzzy / edition mismatch -> NOT auto-confirmed (needs manual review)
    const fuzzyMatch = await t.mutation(
      internal.gamesInternal.upsertGameForUserInternal,
      {
        userId,
        game: {
          rawgId: 1002,
          name: "Control",
          slug: "control",
          platforms: ["PC"],
          genres: ["Action"],
          developers: ["Remedy Entertainment"],
          publishers: ["505 Games"],
          tags: [],
        },
        stores: ["steam"],
        storeItem: {
          store: "steam",
          externalId: "870780",
          storeTitle: "Control Ultimate Edition",
          steamAppId: 870780,
        },
      },
    );

    // Auto-unlinked store game -> NOT confirmed
    const unlinkedRow = await t.mutation(
      internal.gamesInternal.upsertUnlinkedStoreGameInternal,
      {
        userId,
        stores: ["gog"],
        storeItem: {
          store: "gog",
          externalId: "9999",
          storeTitle: "Obscure DRM-Free Indie",
          gogId: "9999",
        },
      },
    );

    const exactDetail = await readResolvedDetail(t, exactMatch.userGameId);
    const fuzzyDetail = await readResolvedDetail(t, fuzzyMatch.userGameId);
    const unlinkedDetail = await readResolvedDetail(t, unlinkedRow.userGameId);

    expect(exactDetail?.linkConfirmed).toBe(true);
    expect(fuzzyDetail?.linkConfirmed).toBe(false);
    expect(unlinkedDetail?.linkConfirmed).toBe(false);

    // Manual relink confirms linkage automatically
    await t.mutation(internal.gamesInternal.relinkUserGameInternal, {
      userId,
      userGameId: fuzzyMatch.userGameId,
      existingGameId: fuzzyMatch.gameId,
    });
    const relinkedDetail = await readResolvedDetail(t, fuzzyMatch.userGameId);
    expect(relinkedDetail?.rawgLinkState).toBe("manual");
    expect(relinkedDetail?.linkConfirmed).toBe(true);

    // Manual unlink marks decision confirmed
    await t.mutation(internal.gamesInternal.unlinkUserGameInternal, {
      userId,
      userGameId: exactMatch.userGameId,
    });
    const manuallyUnlinked = await readResolvedDetail(t, exactMatch.userGameId);
    expect(manuallyUnlinked?.rawgLinkState).toBe("unlinked");
    expect(manuallyUnlinked?.linkConfirmed).toBe(true);

    // Legacy rows without linkConfirmed are resolved and backfilled accurately
    const { legacyExactId, legacyFuzzyId } = await t.run(async (ctx) => {
      const gExact = await ctx.db.insert("games", {
        rawgId: 2001,
        name: "Celeste",
        slug: "celeste",
        platforms: ["PC"],
        genres: ["Platformer"],
        developers: [],
        publishers: [],
        tags: [],
        addedAt: Date.now(),
      });
      const ugExact = await ctx.db.insert("userGames", {
        userId,
        gameId: gExact,
        rawgLinkState: "auto",
        addedAt: Date.now(),
        stores: ["steam"],
      });
      await ctx.db.insert("userStoreItems", {
        userId,
        userGameId: ugExact,
        store: "steam",
        externalId: "504230",
        storeTitle: "Celeste",
        lastSyncedAt: Date.now(),
      });

      const gFuzzy = await ctx.db.insert("games", {
        rawgId: 2002,
        name: "Skyrim",
        slug: "skyrim",
        platforms: ["PC"],
        genres: ["RPG"],
        developers: [],
        publishers: [],
        tags: [],
        addedAt: Date.now(),
      });
      const ugFuzzy = await ctx.db.insert("userGames", {
        userId,
        gameId: gFuzzy,
        rawgLinkState: "auto",
        addedAt: Date.now(),
        stores: ["steam"],
      });
      await ctx.db.insert("userStoreItems", {
        userId,
        userGameId: ugFuzzy,
        store: "steam",
        externalId: "489830",
        storeTitle: "The Elder Scrolls V: Skyrim Special Edition",
        lastSyncedAt: Date.now(),
      });

      return { legacyExactId: ugExact, legacyFuzzyId: ugFuzzy };
    });

    const backfill = await t.mutation(
      internal.migrations.backfillUserGameLinkConfirmed,
      { cursor: null },
    );
    expect(backfill.updated).toBe(2);
    expect(backfill.isDone).toBe(true);

    const [migratedExact, migratedFuzzy] = await t.run(async (ctx) => [
      await ctx.db.get(legacyExactId),
      await ctx.db.get(legacyFuzzyId),
    ]);
    expect(migratedExact?.linkConfirmed).toBe(true);
    expect(migratedFuzzy?.linkConfirmed).toBe(false);
  });
});
