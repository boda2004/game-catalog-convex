import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import {
  getEffectiveStores,
  mergeStores,
  normalizeGameName,
  normalizeStores,
  type GameStatus,
  type NormalizedGameInput,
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
}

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
    const patch: Record<string, unknown> = {};
    if (!existing.normalizedName) {
      patch.normalizedName = normalizedName;
    }
    if (game.steamAppId !== undefined && existing.steamAppId === undefined) {
      patch.steamAppId = game.steamAppId;
    }
    if (game.gogId !== undefined && existing.gogId === undefined) {
      patch.gogId = game.gogId;
    }
    if (game.epicAppName !== undefined && existing.epicAppName === undefined) {
      patch.epicAppName = game.epicAppName;
    }
    if (Object.keys(patch).length > 0) {
      await ctx.db.patch(existing._id, patch);
    }
    return existing._id;
  }

  const now = Date.now();
  return await ctx.db.insert("games", {
    rawgId: game.rawgId,
    name: game.name,
    slug: game.slug,
    normalizedName,
    steamAppId: game.steamAppId,
    gogId: game.gogId,
    epicAppName: game.epicAppName,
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
  },
): Promise<{ gameId: Id<"games">; alreadyOwned: boolean }> {
  const existingRows = await ctx.db
    .query("userGames")
    .withIndex("by_user_and_game", (q) =>
      q.eq("userId", params.userId).eq("gameId", params.gameId),
    )
    .collect();

  const incomingStores = normalizeStores(params.stores ?? []);
  const cleanGogId = params.gogId?.trim() || undefined;
  const cleanEpicAppName = params.epicAppName?.trim() || undefined;

  if (existingRows.length > 0) {
    const [primary, ...duplicates] = existingRows;
    // Consolidate any legacy duplicate rows cleanly
    let mergedExisting = getEffectiveStores(primary);
    let mergedGogId = primary.gogId;
    let mergedEpicAppName = primary.epicAppName;
    for (const dup of duplicates) {
      mergedExisting = mergeStores(mergedExisting, getEffectiveStores(dup));
      mergedGogId = mergedGogId ?? dup.gogId;
      mergedEpicAppName = mergedEpicAppName ?? dup.epicAppName;
      await ctx.db.delete(dup._id);
    }

    const nextStores =
      params.storeMergeMode === "replace"
        ? incomingStores
        : mergeStores(mergedExisting, incomingStores);

    const nextGogId = cleanGogId ?? mergedGogId;
    const nextEpicAppName = cleanEpicAppName ?? mergedEpicAppName;

    await ctx.db.patch(primary._id, {
      stores: nextStores,
      ownedOnSteam: undefined,
      ownedOnEpic: undefined,
      ownedOnGog: undefined,
      ...(params.status !== undefined ? { status: params.status } : {}),
      ...(params.playtimeMinutes !== undefined
        ? {
            playtimeMinutes: Math.max(
              primary.playtimeMinutes ?? 0,
              params.playtimeMinutes,
            ),
          }
        : {}),
      ...(nextGogId !== undefined ? { gogId: nextGogId } : {}),
      ...(nextEpicAppName !== undefined
        ? { epicAppName: nextEpicAppName }
        : {}),
    });

    return { gameId: params.gameId, alreadyOwned: true };
  }

  await ctx.db.insert("userGames", {
    userId: params.userId,
    gameId: params.gameId,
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

  return { gameId: params.gameId, alreadyOwned: false };
}

export async function upsertGameForUser(
  ctx: MutationCtx,
  params: UpsertGameForUserParams,
): Promise<{ gameId: Id<"games">; alreadyOwned: boolean }> {
  const gameId = await ensureGameDocument(ctx, params.game);
  return await linkExistingGameToUser(ctx, {
    userId: params.userId,
    gameId,
    stores: params.stores,
    storeMergeMode: params.storeMergeMode,
    status: params.status,
    playtimeMinutes: params.playtimeMinutes,
    gogId: params.gogId ?? params.game.gogId,
    epicAppName: params.epicAppName ?? params.game.epicAppName,
  });
}
