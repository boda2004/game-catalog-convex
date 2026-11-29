export interface SteamOwnedGame {
  appid: number;
  name: string;
  playtimeMinutes: number;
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
    });
  }

  return games;
}
