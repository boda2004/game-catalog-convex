import type { StoreGameMetadata } from "../lib/domain";

export interface SteamOwnedGame {
  appid: number;
  name: string;
  playtimeMinutes: number;
  imageUrl: string;
}

export function getSteamHeaderImageUrl(appId: number): string {
  return `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`;
}

export interface SteamPlayerSummary {
  steamId: string;
  displayName?: string;
  avatarUrl?: string;
  profileUrl?: string;
}

interface SteamOwnedGamesResponse {
  response?: {
    game_count?: number;
    games?: Array<{
      appid: number;
      name?: string;
      playtime_forever?: number;
    }>;
  };
}

interface SteamPlayerSummariesResponse {
  response?: {
    players?: Array<{
      steamid?: string;
      personaname?: string;
      avatarfull?: string;
      avatarmedium?: string;
      profileurl?: string;
    }>;
  };
}

const STEAM_OPENID_ENDPOINT = "https://steamcommunity.com/openid/login";
const STEAM_CLAIMED_ID_REGEX =
  /^https?:\/\/steamcommunity\.com\/openid\/id\/(\d{17})\/?$/i;

export function buildSteamOpenIdLoginUrl({
  returnTo,
  realm,
}: {
  returnTo: string;
  realm: string;
}): string {
  const params = new URLSearchParams({
    "openid.ns": "http://specs.openid.net/auth/2.0",
    "openid.mode": "checkid_setup",
    "openid.return_to": returnTo,
    "openid.realm": realm,
    "openid.identity": "http://specs.openid.net/auth/2.0/identifier_select",
    "openid.claimed_id": "http://specs.openid.net/auth/2.0/identifier_select",
  });
  return `${STEAM_OPENID_ENDPOINT}?${params.toString()}`;
}

export function extractSteamIdFromClaimedId(claimedId: string): string | null {
  const match = claimedId.trim().match(STEAM_CLAIMED_ID_REGEX);
  return match ? match[1] : null;
}

/**
 * Verifies a Steam OpenID 2.0 callback via `check_authentication` and returns the verified 17-digit SteamID64.
 */
export async function verifySteamOpenIdCallback(
  params: URLSearchParams,
  expectedReturnToPrefix: string,
): Promise<string> {
  const mode = params.get("openid.mode");
  if (mode === "cancel") {
    throw new Error("Steam sign-in was cancelled.");
  }
  if (mode !== "id_res") {
    throw new Error("Invalid Steam OpenID response mode.");
  }

  const returnTo = params.get("openid.return_to") ?? "";
  if (!returnTo.startsWith(expectedReturnToPrefix)) {
    throw new Error("Steam OpenID return URL mismatch.");
  }

  const claimedId = params.get("openid.claimed_id") ?? "";
  const steamId = extractSteamIdFromClaimedId(claimedId);
  if (!steamId) {
    throw new Error("Could not extract a valid SteamID from Steam response.");
  }

  const verifyBody = new URLSearchParams();
  for (const [key, value] of params.entries()) {
    if (key.startsWith("openid.")) {
      verifyBody.set(key, value);
    }
  }
  verifyBody.set("openid.mode", "check_authentication");

  const res = await fetch(STEAM_OPENID_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: verifyBody.toString(),
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    throw new Error(`Steam OpenID verification failed (HTTP ${res.status}).`);
  }

  const text = await res.text();
  if (!/^is_valid\s*:\s*true$/im.test(text)) {
    throw new Error("Steam OpenID signature verification was rejected.");
  }

  return steamId;
}

export async function fetchSteamPlayerSummary(
  steamId: string,
  apiKey: string,
): Promise<SteamPlayerSummary> {
  const url = `https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v0002/?key=${encodeURIComponent(apiKey)}&steamids=${encodeURIComponent(steamId)}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) {
      return { steamId };
    }
    const json = (await res.json()) as SteamPlayerSummariesResponse;
    const player = json.response?.players?.[0];
    if (!player) {
      return { steamId };
    }
    return {
      steamId,
      displayName: player.personaname?.trim() || undefined,
      avatarUrl: player.avatarfull || player.avatarmedium || undefined,
      profileUrl: player.profileurl || undefined,
    };
  } catch {
    return { steamId };
  }
}

export async function fetchSteamOwnedGames(
  steamId: string,
  apiKey: string,
): Promise<SteamOwnedGame[]> {
  const url = `https://api.steampowered.com/IPlayerService/GetOwnedGames/v0001/?key=${encodeURIComponent(apiKey)}&steamid=${encodeURIComponent(steamId)}&include_appinfo=1&include_played_free_games=1&format=json`;
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });

  if (!res.ok) {
    // Never log URL since it includes the API key
    throw new Error(
      `Failed to fetch Steam library (HTTP ${res.status}). Ensure your Steam profile game details are set to Public.`,
    );
  }

  const json = (await res.json()) as SteamOwnedGamesResponse;
  const rawGames = json.response?.games ?? [];

  const seenAppIds = new Set<number>();
  const games: SteamOwnedGame[] = [];

  for (const entry of rawGames) {
    const name = entry.name?.trim();
    if (!name || seenAppIds.has(entry.appid)) continue;
    seenAppIds.add(entry.appid);
    games.push({
      appid: entry.appid,
      name,
      playtimeMinutes:
        typeof entry.playtime_forever === "number" ? entry.playtime_forever : 0,
      imageUrl: getSteamHeaderImageUrl(entry.appid),
    });
  }

  return games;
}

interface SteamAppDetailsResponse {
  [appId: string]: {
    success?: boolean;
    data?: {
      name?: string;
      header_image?: string;
      short_description?: string;
      about_the_game?: string;
      website?: string | null;
      developers?: string[];
      publishers?: string[];
      platforms?: { windows?: boolean; mac?: boolean; linux?: boolean };
      genres?: Array<{ description?: string }>;
      metacritic?: { score?: number };
      release_date?: { coming_soon?: boolean; date?: string };
    };
  };
}

function stripHtmlToText(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
  return cleaned || undefined;
}

function normalizeStoreReleaseDate(raw?: string): string | undefined {
  if (!raw?.trim()) return undefined;
  const parsed = new Date(raw.trim());
  if (Number.isNaN(parsed.getTime())) return undefined;
  return parsed.toISOString().slice(0, 10);
}

/**
 * Fetches rich storefront metadata from Steam's public Store API for unlinked
 * or unmatched Steam titles (no API key required).
 */
export async function fetchSteamAppDetails(
  appId: number,
): Promise<{ imageUrl?: string; metadata: StoreGameMetadata } | null> {
  try {
    const res = await fetch(
      `https://store.steampowered.com/api/appdetails?appids=${encodeURIComponent(String(appId))}&l=english`,
      { signal: AbortSignal.timeout(12_000) },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as SteamAppDetailsResponse;
    const entry = json[String(appId)];
    if (!entry?.success || !entry.data) return null;

    const d = entry.data;
    const platforms: string[] = [];
    if (d.platforms?.windows) platforms.push("PC");
    if (d.platforms?.mac) platforms.push("macOS");
    if (d.platforms?.linux) platforms.push("Linux");

    const genres = (d.genres ?? [])
      .map((g) => g.description?.trim())
      .filter((g): g is string => Boolean(g));
    const developers = (d.developers ?? [])
      .map((v) => v.trim())
      .filter(Boolean);
    const publishers = (d.publishers ?? [])
      .map((v) => v.trim())
      .filter(Boolean);

    const metadata: StoreGameMetadata = {
      ...(stripHtmlToText(d.short_description || d.about_the_game)
        ? { description: stripHtmlToText(d.short_description || d.about_the_game) }
        : {}),
      ...(normalizeStoreReleaseDate(d.release_date?.date)
        ? { released: normalizeStoreReleaseDate(d.release_date?.date) }
        : {}),
      ...(platforms.length > 0 ? { platforms } : {}),
      ...(genres.length > 0 ? { genres } : {}),
      ...(developers.length > 0 ? { developers } : {}),
      ...(publishers.length > 0 ? { publishers } : {}),
      ...(typeof d.metacritic?.score === "number"
        ? { metacritic: d.metacritic.score }
        : {}),
      ...(d.website?.trim() ? { website: d.website.trim() } : {}),
    };

    return {
      imageUrl: d.header_image?.trim() || getSteamHeaderImageUrl(appId),
      metadata,
    };
  } catch {
    return null;
  }
}
