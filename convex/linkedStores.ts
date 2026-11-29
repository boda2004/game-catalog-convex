import { v } from "convex/values";
import {
  action,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type ActionCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { requireUserId } from "./lib/auth";
import {
  LINKABLE_STORES,
  linkableStoreValidator,
  type LinkableStoreId,
  type StoreGameMetadata,
  type StoreId,
} from "./lib/domain";
import {
  buildSteamOpenIdLoginUrl,
  fetchSteamOwnedGames,
} from "./providers/steam";
import {
  exchangeGogAuthCode,
  extractGogAuthCode,
  fetchGogOwnedGames,
  fetchGogUserProfile,
  refreshGogTokens,
} from "./providers/gog";
import {
  exchangeEpicAuthCode,
  extractEpicAuthCode,
  fetchEpicOwnedGames,
  refreshEpicTokens,
} from "./providers/epic";

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000;

const publicLinkedStoreValidator = v.object({
  _id: v.id("linkedStoreAccounts"),
  store: linkableStoreValidator,
  externalUserId: v.string(),
  displayName: v.optional(v.string()),
  avatarUrl: v.optional(v.string()),
  profileUrl: v.optional(v.string()),
  linkedAt: v.number(),
  lastSyncedAt: v.optional(v.number()),
  lastSyncJobId: v.optional(v.id("importJobs")),
  lastSyncError: v.optional(v.string()),
});

const internalLinkedStoreValidator = v.object({
  _id: v.id("linkedStoreAccounts"),
  userId: v.id("users"),
  store: linkableStoreValidator,
  externalUserId: v.string(),
  displayName: v.optional(v.string()),
  avatarUrl: v.optional(v.string()),
  profileUrl: v.optional(v.string()),
  accessToken: v.optional(v.string()),
  refreshToken: v.optional(v.string()),
  tokenExpiresAt: v.optional(v.number()),
  linkedAt: v.number(),
  lastSyncedAt: v.optional(v.number()),
  lastSyncJobId: v.optional(v.id("importJobs")),
  lastSyncError: v.optional(v.string()),
});

function generateNonce(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function getAllowedReturnUrl(requestedUrl?: string): string {
  const configuredSiteUrl = (
    process.env.SITE_URL ?? "http://localhost:5173"
  ).replace(/\/+$/, "");

  let configuredOrigin: string;
  try {
    configuredOrigin = new URL(configuredSiteUrl).origin;
  } catch {
    configuredOrigin = "http://localhost:5173";
  }

  if (!requestedUrl) {
    return `${configuredSiteUrl}/`;
  }

  try {
    const parsed = new URL(requestedUrl);
    const isAllowed =
      parsed.origin === configuredOrigin ||
      (parsed.protocol === "http:" &&
        (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1"));
    if (isAllowed) {
      const normalizedPath = parsed.pathname.endsWith("/")
        ? parsed.pathname
        : `${parsed.pathname}/`;
      return `${parsed.origin}${normalizedPath}`;
    }
  } catch {
    // Fall back to configured site URL
  }

  return `${configuredSiteUrl}/`;
}

/**
 * Public list of the current user's linked store profiles.
 * Never returns OAuth access or refresh tokens.
 */
export const listLinkedStores = query({
  args: {},
  returns: v.array(publicLinkedStoreValidator),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const rows = await ctx.db
      .query("linkedStoreAccounts")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    const order = new Map<LinkableStoreId, number>(
      LINKABLE_STORES.map((s, idx) => [s, idx]),
    );
    rows.sort(
      (a, b) => (order.get(a.store) ?? 99) - (order.get(b.store) ?? 99),
    );

    return rows.map((row) => ({
      _id: row._id,
      store: row.store,
      externalUserId: row.externalUserId,
      displayName: row.displayName,
      avatarUrl: row.avatarUrl,
      profileUrl: row.profileUrl,
      linkedAt: row.linkedAt,
      lastSyncedAt: row.lastSyncedAt,
      lastSyncJobId: row.lastSyncJobId,
      lastSyncError: row.lastSyncError,
    }));
  },
});

/**
 * Starts a Steam OpenID 2.0 linking flow and returns the Steam redirect URL.
 */
export const beginSteamLink = mutation({
  args: {
    returnOrigin: v.optional(v.string()),
  },
  returns: v.object({
    authUrl: v.string(),
  }),
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const convexSiteUrl = process.env.CONVEX_SITE_URL?.replace(/\/+$/, "");
    if (!convexSiteUrl) {
      throw new Error("CONVEX_SITE_URL is not configured on the server.");
    }

    const now = Date.now();
    // Clean up expired states for this user
    const existingStates = await ctx.db
      .query("oauthStates")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    for (const st of existingStates) {
      if (st.expiresAt < now) {
        await ctx.db.delete(st._id);
      }
    }

    const nonce = generateNonce();
    const returnOrigin = getAllowedReturnUrl(args.returnOrigin);
    await ctx.db.insert("oauthStates", {
      nonce,
      userId,
      store: "steam",
      returnOrigin,
      createdAt: now,
      expiresAt: now + OAUTH_STATE_TTL_MS,
    });

    const returnTo = `${convexSiteUrl}/auth/steam/callback?state=${encodeURIComponent(nonce)}`;
    const authUrl = buildSteamOpenIdLoginUrl({
      returnTo,
      realm: `${convexSiteUrl}/`,
    });

    return { authUrl };
  },
});

export const getOAuthStateInternal = internalQuery({
  args: { nonce: v.string() },
  returns: v.union(
    v.object({
      _id: v.id("oauthStates"),
      userId: v.id("users"),
      store: linkableStoreValidator,
      returnOrigin: v.string(),
      expiresAt: v.number(),
    }),
    v.null(),
  ),
  handler: async (ctx, { nonce }) => {
    const state = await ctx.db
      .query("oauthStates")
      .withIndex("by_nonce", (q) => q.eq("nonce", nonce))
      .unique();
    if (!state) return null;
    return {
      _id: state._id,
      userId: state.userId,
      store: state.store,
      returnOrigin: state.returnOrigin,
      expiresAt: state.expiresAt,
    };
  },
});

export const consumeOAuthStateAndUpsertSteamInternal = internalMutation({
  args: {
    nonce: v.string(),
    steamId: v.string(),
    displayName: v.optional(v.string()),
    avatarUrl: v.optional(v.string()),
    profileUrl: v.optional(v.string()),
  },
  returns: v.object({
    returnOrigin: v.string(),
  }),
  handler: async (ctx, args) => {
    const state = await ctx.db
      .query("oauthStates")
      .withIndex("by_nonce", (q) => q.eq("nonce", args.nonce))
      .unique();

    if (!state) {
      throw new Error("Invalid or expired Steam link session. Please try again.");
    }

    await ctx.db.delete(state._id);

    if (state.expiresAt < Date.now() || state.store !== "steam") {
      throw new Error("Steam link session expired. Please try again.");
    }

    const now = Date.now();
    const existing = await ctx.db
      .query("linkedStoreAccounts")
      .withIndex("by_user_and_store", (q) =>
        q.eq("userId", state.userId).eq("store", "steam"),
      )
      .unique();

    if (existing) {
      await ctx.db.patch(existing._id, {
        externalUserId: args.steamId,
        displayName: args.displayName,
        avatarUrl: args.avatarUrl,
        profileUrl: args.profileUrl,
        linkedAt: now,
        lastSyncError: undefined,
      });
    } else {
      await ctx.db.insert("linkedStoreAccounts", {
        userId: state.userId,
        store: "steam",
        externalUserId: args.steamId,
        displayName: args.displayName,
        avatarUrl: args.avatarUrl,
        profileUrl: args.profileUrl,
        linkedAt: now,
      });
    }

    return { returnOrigin: state.returnOrigin };
  },
});

export const deleteOAuthStateInternal = internalMutation({
  args: { nonce: v.string() },
  returns: v.null(),
  handler: async (ctx, { nonce }) => {
    const state = await ctx.db
      .query("oauthStates")
      .withIndex("by_nonce", (q) => q.eq("nonce", nonce))
      .unique();
    if (state) {
      await ctx.db.delete(state._id);
    }
    return null;
  },
});

export const upsertLinkedStoreInternal = internalMutation({
  args: {
    userId: v.id("users"),
    store: linkableStoreValidator,
    externalUserId: v.string(),
    displayName: v.optional(v.string()),
    avatarUrl: v.optional(v.string()),
    profileUrl: v.optional(v.string()),
    accessToken: v.optional(v.string()),
    refreshToken: v.optional(v.string()),
    tokenExpiresAt: v.optional(v.number()),
  },
  returns: v.id("linkedStoreAccounts"),
  handler: async (ctx, args) => {
    const now = Date.now();
    const existing = await ctx.db
      .query("linkedStoreAccounts")
      .withIndex("by_user_and_store", (q) =>
        q.eq("userId", args.userId).eq("store", args.store),
      )
      .unique();

    if (existing) {
      await ctx.db.patch(existing._id, {
        externalUserId: args.externalUserId,
        displayName: args.displayName,
        avatarUrl: args.avatarUrl,
        profileUrl: args.profileUrl,
        accessToken: args.accessToken,
        refreshToken: args.refreshToken,
        tokenExpiresAt: args.tokenExpiresAt,
        linkedAt: now,
        lastSyncError: undefined,
      });
      return existing._id;
    }

    return await ctx.db.insert("linkedStoreAccounts", {
      userId: args.userId,
      store: args.store,
      externalUserId: args.externalUserId,
      displayName: args.displayName,
      avatarUrl: args.avatarUrl,
      profileUrl: args.profileUrl,
      accessToken: args.accessToken,
      refreshToken: args.refreshToken,
      tokenExpiresAt: args.tokenExpiresAt,
      linkedAt: now,
    });
  },
});

export const updateLinkedStoreTokensInternal = internalMutation({
  args: {
    accountId: v.id("linkedStoreAccounts"),
    accessToken: v.string(),
    refreshToken: v.string(),
    tokenExpiresAt: v.number(),
    displayName: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const existing = await ctx.db.get(args.accountId);
    if (!existing) return null;
    await ctx.db.patch(args.accountId, {
      accessToken: args.accessToken,
      refreshToken: args.refreshToken,
      tokenExpiresAt: args.tokenExpiresAt,
      ...(args.displayName ? { displayName: args.displayName } : {}),
    });
    return null;
  },
});

export const recordSyncStatusInternal = internalMutation({
  args: {
    accountId: v.id("linkedStoreAccounts"),
    lastSyncedAt: v.optional(v.number()),
    lastSyncJobId: v.optional(v.id("importJobs")),
    lastSyncError: v.optional(v.string()),
    clearError: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const existing = await ctx.db.get(args.accountId);
    if (!existing) return null;
    await ctx.db.patch(args.accountId, {
      ...(args.lastSyncedAt !== undefined
        ? { lastSyncedAt: args.lastSyncedAt }
        : {}),
      ...(args.lastSyncJobId !== undefined
        ? { lastSyncJobId: args.lastSyncJobId }
        : {}),
      ...(args.clearError
        ? { lastSyncError: undefined }
        : args.lastSyncError !== undefined
          ? { lastSyncError: args.lastSyncError }
          : {}),
    });
    return null;
  },
});

export const getLinkedStoreInternal = internalQuery({
  args: {
    userId: v.id("users"),
    store: linkableStoreValidator,
  },
  returns: v.union(internalLinkedStoreValidator, v.null()),
  handler: async (ctx, { userId, store }) => {
    const row = await ctx.db
      .query("linkedStoreAccounts")
      .withIndex("by_user_and_store", (q) =>
        q.eq("userId", userId).eq("store", store),
      )
      .unique();
    if (!row) return null;
    return {
      _id: row._id,
      userId: row.userId,
      store: row.store,
      externalUserId: row.externalUserId,
      displayName: row.displayName,
      avatarUrl: row.avatarUrl,
      profileUrl: row.profileUrl,
      accessToken: row.accessToken,
      refreshToken: row.refreshToken,
      tokenExpiresAt: row.tokenExpiresAt,
      linkedAt: row.linkedAt,
      lastSyncedAt: row.lastSyncedAt,
      lastSyncJobId: row.lastSyncJobId,
      lastSyncError: row.lastSyncError,
    };
  },
});

export const listLinkedStoresForUserInternal = internalQuery({
  args: {
    userId: v.id("users"),
  },
  returns: v.array(linkableStoreValidator),
  handler: async (ctx, { userId }) => {
    const rows = await ctx.db
      .query("linkedStoreAccounts")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    return rows.map((r) => r.store);
  },
});

/**
 * Links a GOG account via its OAuth authorization code (or redirect URL).
 */
export const linkGogAccount = action({
  args: {
    codeOrUrl: v.string(),
  },
  returns: v.object({
    store: v.literal("gog"),
    displayName: v.optional(v.string()),
    externalUserId: v.string(),
  }),
  handler: async (ctx, args) => {
    const userId = await ctx.runQuery(internal.auth.getCurrentUserId, {});
    if (!userId) {
      throw new Error("Unauthorized");
    }

    const code = extractGogAuthCode(args.codeOrUrl);
    const tokens = await exchangeGogAuthCode(code);
    const profile = await fetchGogUserProfile(tokens.accessToken);

    await ctx.runMutation(internal.linkedStores.upsertLinkedStoreInternal, {
      userId,
      store: "gog",
      externalUserId: tokens.userId || profile.displayName || "gog-user",
      displayName: profile.displayName,
      avatarUrl: profile.avatarUrl,
      profileUrl: profile.profileUrl,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      tokenExpiresAt: tokens.expiresAt,
    });

    return {
      store: "gog" as const,
      displayName: profile.displayName,
      externalUserId: tokens.userId || profile.displayName || "gog-user",
    };
  },
});

/**
 * Links an Epic Games account via its OAuth authorization code (or redirect JSON).
 */
export const linkEpicAccount = action({
  args: {
    codeOrJson: v.string(),
  },
  returns: v.object({
    store: v.literal("epic"),
    displayName: v.optional(v.string()),
    externalUserId: v.string(),
  }),
  handler: async (ctx, args) => {
    const userId = await ctx.runQuery(internal.auth.getCurrentUserId, {});
    if (!userId) {
      throw new Error("Unauthorized");
    }

    const code = extractEpicAuthCode(args.codeOrJson);
    const tokens = await exchangeEpicAuthCode(code);

    await ctx.runMutation(internal.linkedStores.upsertLinkedStoreInternal, {
      userId,
      store: "epic",
      externalUserId: tokens.accountId,
      displayName: tokens.displayName,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      tokenExpiresAt: tokens.expiresAt,
    });

    return {
      store: "epic" as const,
      displayName: tokens.displayName,
      externalUserId: tokens.accountId,
    };
  },
});

/**
 * Disconnects a linked store profile (keeps already-imported games in the catalog).
 */
export const unlinkStoreAccount = mutation({
  args: {
    store: linkableStoreValidator,
  },
  returns: v.null(),
  handler: async (ctx, { store }) => {
    const userId = await requireUserId(ctx);
    const existing = await ctx.db
      .query("linkedStoreAccounts")
      .withIndex("by_user_and_store", (q) =>
        q.eq("userId", userId).eq("store", store),
      )
      .unique();
    if (existing) {
      await ctx.db.delete(existing._id);
    }
    return null;
  },
});

async function runSingleStoreSync(
  ctx: ActionCtx,
  userId: Id<"users">,
  store: LinkableStoreId,
): Promise<{ jobId: Id<"importJobs">; total: number }> {
  if (!process.env.RAWG_API_KEY) {
    throw new Error("RAWG API key is not configured on the server.");
  }

  const linked = await ctx.runQuery(
    internal.linkedStores.getLinkedStoreInternal,
    { userId, store },
  );
  if (!linked) {
    throw new Error(`No ${store.toUpperCase()} account is linked.`);
  }

  try {
    let queue: Array<{
      queryName: string;
      store?: LinkableStoreId;
      externalId?: string;
      steamAppId?: number;
      gogId?: string;
      epicAppName?: string;
      playtimeMinutes?: number;
      storeImageUrl?: string;
      storeMetadata?: StoreGameMetadata;
    }> = [];

    if (store === "steam") {
      const steamApiKey = process.env.STEAM_API_KEY;
      if (!steamApiKey) {
        throw new Error("Steam API key is not configured on the server.");
      }
      const ownedGames = await fetchSteamOwnedGames(
        linked.externalUserId,
        steamApiKey,
      );
      queue = ownedGames.map((game) => ({
        queryName: game.name,
        store: "steam" as const,
        externalId: String(game.appid),
        steamAppId: game.appid,
        playtimeMinutes: game.playtimeMinutes,
        storeImageUrl: game.imageUrl,
      }));
    } else if (store === "gog") {
      let accessToken = linked.accessToken;
      const needsRefresh =
        !accessToken ||
        !linked.tokenExpiresAt ||
        linked.tokenExpiresAt < Date.now() + TOKEN_REFRESH_BUFFER_MS;

      if (needsRefresh) {
        if (!linked.refreshToken) {
          throw new Error(
            "GOG session expired. Please reconnect your GOG account.",
          );
        }
        const refreshed = await refreshGogTokens(linked.refreshToken);
        accessToken = refreshed.accessToken;
        await ctx.runMutation(
          internal.linkedStores.updateLinkedStoreTokensInternal,
          {
            accountId: linked._id,
            accessToken: refreshed.accessToken,
            refreshToken: refreshed.refreshToken,
            tokenExpiresAt: refreshed.expiresAt,
          },
        );
      }

      let ownedGames;
      try {
        ownedGames = await fetchGogOwnedGames(accessToken as string);
      } catch (err) {
        if (!needsRefresh && linked.refreshToken) {
          const refreshed = await refreshGogTokens(linked.refreshToken);
          await ctx.runMutation(
            internal.linkedStores.updateLinkedStoreTokensInternal,
            {
              accountId: linked._id,
              accessToken: refreshed.accessToken,
              refreshToken: refreshed.refreshToken,
              tokenExpiresAt: refreshed.expiresAt,
            },
          );
          ownedGames = await fetchGogOwnedGames(refreshed.accessToken);
        } else {
          throw err;
        }
      }

      queue = ownedGames.map((game) => ({
        queryName: game.name,
        store: "gog" as const,
        externalId: String(game.gogId),
        gogId: String(game.gogId),
        storeImageUrl: game.imageUrl,
        storeMetadata: game.storeMetadata,
      }));
    } else {
      let accessToken = linked.accessToken;
      const needsRefresh =
        !accessToken ||
        !linked.tokenExpiresAt ||
        linked.tokenExpiresAt < Date.now() + TOKEN_REFRESH_BUFFER_MS;

      if (needsRefresh) {
        if (!linked.refreshToken) {
          throw new Error(
            "Epic Games session expired. Please reconnect your Epic account.",
          );
        }
        const refreshed = await refreshEpicTokens(linked.refreshToken);
        accessToken = refreshed.accessToken;
        await ctx.runMutation(
          internal.linkedStores.updateLinkedStoreTokensInternal,
          {
            accountId: linked._id,
            accessToken: refreshed.accessToken,
            refreshToken: refreshed.refreshToken,
            tokenExpiresAt: refreshed.expiresAt,
            displayName: refreshed.displayName,
          },
        );
      }

      let ownedGames;
      try {
        ownedGames = await fetchEpicOwnedGames(accessToken as string);
      } catch (err) {
        if (!needsRefresh && linked.refreshToken) {
          const refreshed = await refreshEpicTokens(linked.refreshToken);
          await ctx.runMutation(
            internal.linkedStores.updateLinkedStoreTokensInternal,
            {
              accountId: linked._id,
              accessToken: refreshed.accessToken,
              refreshToken: refreshed.refreshToken,
              tokenExpiresAt: refreshed.expiresAt,
              displayName: refreshed.displayName,
            },
          );
          ownedGames = await fetchEpicOwnedGames(refreshed.accessToken);
        } else {
          throw err;
        }
      }

      queue = ownedGames.map((game) => ({
        queryName: game.name,
        store: "epic" as const,
        externalId:
          game.appName?.trim() || `${game.namespace}:${game.catalogItemId}`,
        epicAppName: game.appName,
        storeImageUrl: game.imageUrl,
        storeMetadata: game.storeMetadata,
      }));
    }

    const stores: StoreId[] = [store];
    const label = linked.displayName || linked.externalUserId;
    const jobId = await ctx.runMutation(
      internal.imports.createImportJobInternal,
      {
        userId,
        type: store,
        total: queue.length,
        sourceLabel: label,
        defaultStores: stores,
      },
    );

    if (queue.length > 0) {
      await ctx.scheduler.runAfter(0, internal.imports.processImportChunk, {
        jobId,
        userId,
        stores,
        items: queue,
      });
    }

    await ctx.runMutation(internal.linkedStores.recordSyncStatusInternal, {
      accountId: linked._id,
      lastSyncedAt: Date.now(),
      lastSyncJobId: jobId,
      clearError: true,
    });

    return { jobId, total: queue.length };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to sync store library.";
    await ctx.runMutation(internal.linkedStores.recordSyncStatusInternal, {
      accountId: linked._id,
      lastSyncError: message,
    });
    throw error;
  }
}

/**
 * Internal action to sync a single linked store for a specific user (e.g. CLI maintenance).
 */
export const syncLinkedStoreForUserInternal = internalAction({
  args: {
    userId: v.id("users"),
    store: linkableStoreValidator,
  },
  returns: v.object({
    jobId: v.id("importJobs"),
    total: v.number(),
  }),
  handler: async (
    ctx,
    args,
  ): Promise<{ jobId: Id<"importJobs">; total: number }> => {
    return await runSingleStoreSync(ctx, args.userId, args.store);
  },
});

/**
 * Syncs owned games from a single linked store account (Steam, GOG, or Epic).
 */
export const syncLinkedStore = action({
  args: {
    store: linkableStoreValidator,
  },
  returns: v.object({
    jobId: v.id("importJobs"),
    total: v.number(),
  }),
  handler: async (
    ctx,
    args,
  ): Promise<{ jobId: Id<"importJobs">; total: number }> => {
    const userId = await ctx.runQuery(internal.auth.getCurrentUserId, {});
    if (!userId) {
      throw new Error("Unauthorized");
    }
    return await runSingleStoreSync(ctx, userId, args.store);
  },
});

/**
 * Syncs all currently linked store accounts for the user in one click.
 */
export const syncAllLinkedStores = action({
  args: {},
  returns: v.array(
    v.object({
      store: linkableStoreValidator,
      jobId: v.optional(v.id("importJobs")),
      total: v.optional(v.number()),
      error: v.optional(v.string()),
    }),
  ),
  handler: async (ctx) => {
    const userId = await ctx.runQuery(internal.auth.getCurrentUserId, {});
    if (!userId) {
      throw new Error("Unauthorized");
    }

    const stores = await ctx.runQuery(
      internal.linkedStores.listLinkedStoresForUserInternal,
      { userId },
    );

    const results: Array<{
      store: LinkableStoreId;
      jobId?: Id<"importJobs">;
      total?: number;
      error?: string;
    }> = [];

    for (const store of stores) {
      try {
        const { jobId, total } = await runSingleStoreSync(ctx, userId, store);
        results.push({ store, jobId, total });
      } catch (error) {
        results.push({
          store,
          error:
            error instanceof Error
              ? error.message
              : `Failed to sync ${store}`,
        });
      }
    }

    return results;
  },
});
