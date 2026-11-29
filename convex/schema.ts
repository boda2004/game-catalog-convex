import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import {
  customGameMetadataValidator,
  gameStatusValidator,
  importJobTypeValidator,
  linkableStoreValidator,
  rawgLinkStateValidator,
  storeGameMetadataValidator,
  storeIdValidator,
} from "./lib/domain";

const applicationTables = {
  // Users table - owned by the app in Convex Auth v2
  users: defineTable({}),

  // Shared game metadata catalog (cached across users)
  games: defineTable({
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
    addedAt: v.number(),
    metadataUpdatedAt: v.optional(v.number()),
  })
    .index("by_rawg_id", ["rawgId"])
    .index("by_steam_app_id", ["steamAppId"])
    .index("by_gog_id", ["gogId"])
    .index("by_epic_app_name", ["epicAppName"])
    .index("by_normalized_name", ["normalizedName"])
    .searchIndex("search_games", {
      searchField: "name",
    }),

  // User library entries (canonical catalog rows per user; RAWG link is optional)
  userGames: defineTable({
    userId: v.id("users"),
    gameId: v.optional(v.id("games")),
    rawgLinkState: v.optional(rawgLinkStateValidator),
    linkConfirmed: v.optional(v.boolean()),
    customMetadata: v.optional(customGameMetadataValidator),
    addedAt: v.number(),
    // Extensible store ownership list (manual & synced)
    stores: v.optional(v.array(storeIdValidator)),
    // Optional personal tracking metadata
    status: v.optional(gameStatusValidator),
    userRating: v.optional(v.number()),
    notes: v.optional(v.string()),
    playtimeMinutes: v.optional(v.number()),
    // Per-user storefront launcher identifiers (e.g. Heroic Games Launcher deeplinks)
    gogId: v.optional(v.string()),
    epicAppName: v.optional(v.string()),
    // Legacy store flags retained as optional for zero-downtime data compatibility
    ownedOnSteam: v.optional(v.boolean()),
    ownedOnEpic: v.optional(v.boolean()),
    ownedOnGog: v.optional(v.boolean()),
  })
    .index("by_user", ["userId"])
    .index("by_game", ["gameId"])
    .index("by_user_and_game", ["userId", "gameId"])
    .index("by_user_and_gog_id", ["userId", "gogId"])
    .index("by_user_and_epic_app", ["userId", "epicAppName"]),

  // Per-user synced storefront entitlements (preserves manual relinks, unlinks, and merges across re-syncs)
  userStoreItems: defineTable({
    userId: v.id("users"),
    userGameId: v.id("userGames"),
    store: linkableStoreValidator,
    externalId: v.string(),
    storeTitle: v.string(),
    storeImageUrl: v.optional(v.string()),
    storeMetadata: v.optional(storeGameMetadataValidator),
    playtimeMinutes: v.optional(v.number()),
    steamAppId: v.optional(v.number()),
    gogId: v.optional(v.string()),
    epicAppName: v.optional(v.string()),
    lastSyncedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_game", ["userGameId"])
    .index("by_user_store_external", ["userId", "store", "externalId"]),

  userPreferences: defineTable({
    userId: v.id("users"),
    viewMode: v.union(v.literal("grid"), v.literal("table")),
    visibleFields: v.array(v.string()),
    itemsPerPage: v.number(),
  }).index("by_user", ["userId"]),

  // Durable import job progress tracking
  importJobs: defineTable({
    userId: v.id("users"),
    type: importJobTypeValidator,
    status: v.union(
      v.literal("pending"),
      v.literal("running"),
      v.literal("completed"),
      v.literal("failed"),
    ),
    total: v.number(),
    completed: v.number(),
    addedCount: v.optional(v.number()),
    updatedCount: v.optional(v.number()),
    failedCount: v.optional(v.number()),
    sourceLabel: v.optional(v.string()),
    defaultStores: v.optional(v.array(storeIdValidator)),
    error: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_created", ["userId", "createdAt"]),

  // Per-item persisted import outcomes
  importJobItems: defineTable({
    jobId: v.id("importJobs"),
    userId: v.id("users"),
    queryName: v.string(),
    steamAppId: v.optional(v.number()),
    status: v.union(
      v.literal("added"),
      v.literal("updated"),
      v.literal("not_found"),
      v.literal("failed"),
    ),
    matchedGameId: v.optional(v.id("games")),
    matchedUserGameId: v.optional(v.id("userGames")),
    matchedGameName: v.optional(v.string()),
    unlinked: v.optional(v.boolean()),
    error: v.optional(v.string()),
    createdAt: v.number(),
  }).index("by_job", ["jobId"]),

  // Linked external storefront profiles (server-only OAuth tokens; never exposed directly)
  linkedStoreAccounts: defineTable({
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
  })
    .index("by_user", ["userId"])
    .index("by_user_and_store", ["userId", "store"]),

  // Short-lived CSRF states for redirect-based store linking (e.g. Steam OpenID)
  oauthStates: defineTable({
    nonce: v.string(),
    userId: v.id("users"),
    store: linkableStoreValidator,
    returnOrigin: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_nonce", ["nonce"])
    .index("by_user", ["userId"]),
};

export default defineSchema({
  ...applicationTables,
});
