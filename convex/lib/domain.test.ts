import { describe, expect, it } from "vitest";
import {
  RAWG_AUTO_MATCH_THRESHOLD,
  getEffectiveStores,
  isExactGameNameMatch,
  mergeStores,
  normalizeCoreGameName,
  normalizeGameName,
  normalizeStores,
  scoreTitleSimilarity,
} from "./domain";

describe("normalizeGameName", () => {
  it("strips trademark symbols, punctuation, accents, and collapses whitespace", () => {
    expect(normalizeGameName("The Witcher® 3: Wild Hunt™")).toBe(
      "the witcher 3 wild hunt",
    );
    expect(normalizeGameName("Pokémon: Legends — Arceus")).toBe(
      "pokemon legends arceus",
    );
    expect(normalizeGameName("  Half-Life  2  ")).toBe("half life 2");
  });
});

describe("store helpers", () => {
  it("derives stores from legacy ownedOn* booleans when stores array is absent", () => {
    expect(
      getEffectiveStores({
        ownedOnSteam: true,
        ownedOnEpic: false,
        ownedOnGog: true,
      }),
    ).toEqual(["steam", "gog"]);
  });

  it("prefers the canonical stores array even when empty", () => {
    expect(
      getEffectiveStores({
        stores: [],
        ownedOnSteam: true,
      }),
    ).toEqual([]);

    expect(
      getEffectiveStores({
        stores: ["gog", "steam", "gog"],
      }),
    ).toEqual(["steam", "gog"]);
  });

  it("merges and canonically orders stores without duplicates", () => {
    expect(mergeStores(["gog", "playstation"], ["steam", "gog"])).toEqual([
      "steam",
      "gog",
      "playstation",
    ]);
    expect(normalizeStores(["other", "steam", "epic", "steam"])).toEqual([
      "steam",
      "epic",
      "other",
    ]);
  });
});

describe("title similarity matching", () => {
  it("strips edition suffixes to find core title", () => {
    expect(normalizeCoreGameName("Control Ultimate Edition")).toBe("control");
    expect(
      normalizeCoreGameName("Batman: Arkham Asylum Game of the Year Edition"),
    ).toBe("batman arkham asylum");
  });

  it("scores exact and edition variants above auto-match threshold", () => {
    expect(
      scoreTitleSimilarity("The Witcher® 3: Wild Hunt", "The Witcher 3: Wild Hunt"),
    ).toBe(1);
    expect(
      scoreTitleSimilarity("Control Ultimate Edition", "Control"),
    ).toBeGreaterThanOrEqual(RAWG_AUTO_MATCH_THRESHOLD);
    expect(
      scoreTitleSimilarity(
        "Sid Meier's Civilization VI",
        "Civilization VI",
      ),
    ).toBeGreaterThanOrEqual(RAWG_AUTO_MATCH_THRESHOLD);
  });

  it("rejects unrelated titles and sequel mismatches", () => {
    expect(scoreTitleSimilarity("Darkwood", "Dark Souls")).toBeLessThan(
      RAWG_AUTO_MATCH_THRESHOLD,
    );
    expect(scoreTitleSimilarity("Cyber Hook", "Cyberpunk 2077")).toBeLessThan(
      RAWG_AUTO_MATCH_THRESHOLD,
    );
    expect(scoreTitleSimilarity("Portal 2", "Portal")).toBeLessThan(
      RAWG_AUTO_MATCH_THRESHOLD,
    );
    expect(
      scoreTitleSimilarity("Dark Souls III", "Dark Souls II"),
    ).toBeLessThan(RAWG_AUTO_MATCH_THRESHOLD);
  });

  it("checks exact title matches after standard normalization without stripping editions", () => {
    expect(isExactGameNameMatch("Hades", "Hades")).toBe(true);
    expect(isExactGameNameMatch("Hades™", "hades")).toBe(true);
    expect(
      isExactGameNameMatch(
        "The Witcher® 3: Wild Hunt",
        "The Witcher 3: Wild Hunt",
      ),
    ).toBe(true);
    expect(
      isExactGameNameMatch("Control Ultimate Edition", "Control"),
    ).toBe(false);
    expect(
      isExactGameNameMatch("Sid Meier's Civilization VI", "Civilization VI"),
    ).toBe(false);
    expect(isExactGameNameMatch("Portal 2", "Portal")).toBe(false);
    expect(isExactGameNameMatch("", "")).toBe(false);
  });
});
