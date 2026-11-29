export interface GogTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  userId: string;
}

export interface GogUserProfile {
  displayName?: string;
  avatarUrl?: string;
  profileUrl?: string;
}

export interface GogOwnedGame {
  gogId: number;
  name: string;
}

export const GOG_CLIENT_ID = "46899977096215655";
const GOG_CLIENT_SECRET =
  "9d85c43b1482497dbbce61f6e4aa173a433796eeae2ca8c5f6129f2dc4de46d9";
export const GOG_REDIRECT_URI =
  "https://embed.gog.com/on_login_success?origin=client";
export const GOG_AUTH_URL = `https://auth.gog.com/auth?client_id=${GOG_CLIENT_ID}&redirect_uri=${encodeURIComponent(GOG_REDIRECT_URI)}&response_type=code&layout=client2`;

const GOG_TOKEN_URL = "https://auth.gog.com/token";
const GOG_USER_DATA_URL = "https://embed.gog.com/userData.json";
const GOG_FILTERED_PRODUCTS_URL =
  "https://embed.gog.com/account/getFilteredProducts";

interface GogTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  user_id?: string | number;
  error?: string;
  error_description?: string;
}

interface GogUserDataResponse {
  username?: string;
  userId?: string;
  avatar?: string;
}

interface GogFilteredProductsResponse {
  products?: Array<{
    id?: number;
    title?: string;
    isGame?: boolean;
  }>;
  totalPages?: number;
}

/**
 * Extracts a GOG authorization code from either a raw code string or the full
 * `on_login_success?origin=client&code=...` redirect URL.
 */
export function extractGogAuthCode(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error("Paste the GOG redirect URL or authorization code.");
  }

  if (trimmed.includes("://") || trimmed.includes("code=")) {
    try {
      const normalized = trimmed.includes("://")
        ? trimmed
        : `https://embed.gog.com/on_login_success?${trimmed.replace(/^\?/, "")}`;
      const parsed = new URL(normalized);
      const code = parsed.searchParams.get("code")?.trim();
      if (code) return code;
    } catch {
      const match = trimmed.match(/[?&]code=([^&\s#]+)/i);
      if (match?.[1]) return decodeURIComponent(match[1]);
    }
    throw new Error(
      "Could not find a `code` parameter in the pasted GOG URL. Copy the full URL after signing in.",
    );
  }

  if (/\s/.test(trimmed) || trimmed.length < 8) {
    throw new Error(
      "Invalid GOG authorization code. Paste the full redirect URL or code parameter.",
    );
  }

  return trimmed;
}

async function requestGogToken(params: URLSearchParams): Promise<GogTokens> {
  const url = `${GOG_TOKEN_URL}?${params.toString()}`;
  const res = await fetch(url, {
    method: "GET",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(15_000),
  });

  const data = (await res.json().catch(() => ({}))) as GogTokenResponse;
  if (!res.ok || !data.access_token || !data.refresh_token) {
    const detail =
      data.error_description || data.error || `HTTP ${res.status}`;
    throw new Error(`GOG authentication failed: ${detail}`);
  }

  const expiresInSec =
    typeof data.expires_in === "number" && data.expires_in > 0
      ? data.expires_in
      : 3600;

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + expiresInSec * 1000,
    userId: String(data.user_id ?? ""),
  };
}

export async function exchangeGogAuthCode(code: string): Promise<GogTokens> {
  const params = new URLSearchParams({
    client_id: GOG_CLIENT_ID,
    client_secret: GOG_CLIENT_SECRET,
    grant_type: "authorization_code",
    code,
    redirect_uri: GOG_REDIRECT_URI,
  });
  return await requestGogToken(params);
}

export async function refreshGogTokens(
  refreshToken: string,
): Promise<GogTokens> {
  const params = new URLSearchParams({
    client_id: GOG_CLIENT_ID,
    client_secret: GOG_CLIENT_SECRET,
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
  return await requestGogToken(params);
}

export async function fetchGogUserProfile(
  accessToken: string,
): Promise<GogUserProfile> {
  try {
    const res = await fetch(GOG_USER_DATA_URL, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return {};
    const data = (await res.json()) as GogUserDataResponse;
    const username = data.username?.trim() || undefined;
    const avatarUrl =
      data.avatar && data.avatar.startsWith("http")
        ? data.avatar
        : data.avatar
          ? `https:${data.avatar}`
          : undefined;
    return {
      displayName: username,
      avatarUrl,
      profileUrl: username
        ? `https://www.gog.com/u/${encodeURIComponent(username)}`
        : undefined,
    };
  } catch {
    return {};
  }
}

export async function fetchGogOwnedGames(
  accessToken: string,
): Promise<GogOwnedGame[]> {
  const maxPages = 100;
  const seenIds = new Set<number>();
  const games: GogOwnedGame[] = [];
  let page = 1;
  let totalPages = 1;

  while (page <= totalPages && page <= maxPages) {
    const url = `${GOG_FILTERED_PRODUCTS_URL}?mediaType=1&page=${page}`;
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(20_000),
    });

    if (res.status === 401 || res.status === 403) {
      throw new Error(
        "GOG session expired or was revoked. Please reconnect your GOG account.",
      );
    }
    if (!res.ok) {
      throw new Error(`Failed to fetch GOG library (HTTP ${res.status}).`);
    }

    const data = (await res.json()) as GogFilteredProductsResponse;
    if (typeof data.totalPages === "number" && data.totalPages > 0) {
      totalPages = data.totalPages;
    }

    const products = data.products ?? [];
    for (const product of products) {
      if (product.isGame === false) continue;
      const title = product.title?.trim();
      const id = product.id;
      if (!title || typeof id !== "number" || seenIds.has(id)) continue;
      seenIds.add(id);
      games.push({ gogId: id, name: title });
    }

    if (products.length === 0) break;
    page += 1;
  }

  return games;
}
