import { STORE_META, type StoreId } from "./catalog";

export const HEROIC_SUPPORTED_STORES = ["epic", "gog"] as const;
export type HeroicStoreId = (typeof HEROIC_SUPPORTED_STORES)[number];
export type HeroicRunner = "legendary" | "gog";

export const HEROIC_RUNNER_BY_STORE: Record<HeroicStoreId, HeroicRunner> = {
  epic: "legendary",
  gog: "gog",
};

export interface HeroicLaunchTarget {
  store: HeroicStoreId;
  runner: HeroicRunner;
  appName: string;
  url: string;
  storeLabel: string;
  shortLabel: string;
}

export interface HeroicLaunchableGame {
  stores: readonly StoreId[];
  epicAppName?: string;
  gogId?: string;
}

/**
 * Builds a Heroic Games Launcher protocol URL using Heroic's current query-param
 * format (`heroic://launch?appName=<id>&runner=<runner>`), which safely encodes
 * identifiers and prompts installation in Heroic if the game is not yet installed.
 */
export function buildHeroicLaunchUrl(
  runner: HeroicRunner,
  appName: string,
): string {
  const trimmed = appName.trim();
  if (!trimmed) {
    throw new Error("Heroic appName must be non-empty.");
  }
  const params = new URLSearchParams({
    appName: trimmed,
    runner,
  });
  return `heroic://launch?${params.toString()}`;
}

/**
 * Returns all Heroic Games Launcher launch targets available for the user's
 * owned stores on this game. Only stores present in `game.stores` with a
 * non-empty launcher identifier are included.
 */
export function getHeroicLaunchTargets(
  game: HeroicLaunchableGame,
): HeroicLaunchTarget[] {
  const owned = new Set<StoreId>(game.stores);
  const targets: HeroicLaunchTarget[] = [];

  const epicAppName = game.epicAppName?.trim();
  if (owned.has("epic") && epicAppName) {
    targets.push({
      store: "epic",
      runner: HEROIC_RUNNER_BY_STORE.epic,
      appName: epicAppName,
      url: buildHeroicLaunchUrl(HEROIC_RUNNER_BY_STORE.epic, epicAppName),
      storeLabel: STORE_META.epic.label,
      shortLabel: STORE_META.epic.shortLabel,
    });
  }

  const gogId = game.gogId?.trim();
  if (owned.has("gog") && gogId) {
    targets.push({
      store: "gog",
      runner: HEROIC_RUNNER_BY_STORE.gog,
      appName: gogId,
      url: buildHeroicLaunchUrl(HEROIC_RUNNER_BY_STORE.gog, gogId),
      storeLabel: STORE_META.gog.label,
      shortLabel: STORE_META.gog.shortLabel,
    });
  }

  return targets;
}

/**
 * Returns Heroic-compatible stores the user owns this game on that are still
 * missing a launcher identifier (e.g. manually added games or pre-feature syncs).
 */
export function getMissingHeroicIdStores(
  game: HeroicLaunchableGame,
): HeroicStoreId[] {
  const owned = new Set<StoreId>(game.stores);
  const missing: HeroicStoreId[] = [];

  if (owned.has("epic") && !game.epicAppName?.trim()) {
    missing.push("epic");
  }
  if (owned.has("gog") && !game.gogId?.trim()) {
    missing.push("gog");
  }

  return missing;
}
