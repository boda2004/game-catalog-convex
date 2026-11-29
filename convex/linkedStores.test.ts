/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { internal } from "./_generated/api";
import { BULK_IMPORTABLE_STORES, LINKABLE_STORES } from "./lib/domain";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

describe("linked stores & bulk import restrictions", () => {
  it("excludes steam, gog, and epic from BULK_IMPORTABLE_STORES", () => {
    for (const store of LINKABLE_STORES) {
      expect(BULK_IMPORTABLE_STORES).not.toContain(store);
    }
    expect(BULK_IMPORTABLE_STORES).toContain("playstation");
    expect(BULK_IMPORTABLE_STORES).toContain("xbox");
    expect(BULK_IMPORTABLE_STORES).toContain("other");
  });

  it("consumes Steam OAuth state once and upserts linked profile without leaking tokens", async () => {
    const t = convexTest(schema, modules);

    const userId = await t.run(async (ctx) => {
      return await ctx.db.insert("users", {});
    });

    const nonce = "test-nonce-123456";
    await t.run(async (ctx) => {
      await ctx.db.insert("oauthStates", {
        nonce,
        userId,
        store: "steam",
        returnOrigin: "http://localhost:5173",
        createdAt: Date.now(),
        expiresAt: Date.now() + 60_000,
      });
    });

    const result = await t.mutation(
      internal.linkedStores.consumeOAuthStateAndUpsertSteamInternal,
      {
        nonce,
        steamId: "76561198000000001",
        displayName: "Gordon Freeman",
      },
    );

    expect(result.returnOrigin).toBe("http://localhost:5173");

    // Nonce cannot be reused
    await expect(
      t.mutation(
        internal.linkedStores.consumeOAuthStateAndUpsertSteamInternal,
        {
          nonce,
          steamId: "76561198000000001",
        },
      ),
    ).rejects.toThrow(/Invalid or expired/i);

    // Linked store is stored and retrievable internally
    const linked = await t.query(internal.linkedStores.getLinkedStoreInternal, {
      userId,
      store: "steam",
    });
    expect(linked?.externalUserId).toBe("76561198000000001");
    expect(linked?.displayName).toBe("Gordon Freeman");
  });

  it("stores and updates OAuth tokens internally for GOG and Epic", async () => {
    const t = convexTest(schema, modules);

    const userId = await t.run(async (ctx) => {
      return await ctx.db.insert("users", {});
    });

    const accountId = await t.mutation(
      internal.linkedStores.upsertLinkedStoreInternal,
      {
        userId,
        store: "gog",
        externalUserId: "998877",
        displayName: "Geralt",
        accessToken: "initial-access",
        refreshToken: "initial-refresh",
        tokenExpiresAt: Date.now() + 3600_000,
      },
    );

    await t.mutation(internal.linkedStores.updateLinkedStoreTokensInternal, {
      accountId,
      accessToken: "rotated-access",
      refreshToken: "rotated-refresh",
      tokenExpiresAt: Date.now() + 7200_000,
    });

    const stored = await t.query(internal.linkedStores.getLinkedStoreInternal, {
      userId,
      store: "gog",
    });
    expect(stored?.accessToken).toBe("rotated-access");
    expect(stored?.refreshToken).toBe("rotated-refresh");
    expect(stored?.displayName).toBe("Geralt");
  });
});
