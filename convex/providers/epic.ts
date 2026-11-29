import type { StoreGameMetadata } from "../lib/domain";

export interface EpicTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  accountId: string;
  displayName?: string;
}

export interface EpicOwnedGame {
  catalogItemId: string;
  namespace: string;
  name: string;
  appName?: string;
  imageUrl?: string;
  storeMetadata?: StoreGameMetadata;
}

export const EPIC_CLIENT_ID = "34a02cf8f4414e29b15921876da36f9a";
const EPIC_CLIENT_SECRET = "daafbccc737745039dffe53d94fc76cf";

const EPIC_REDIRECT_TARGET = `https://www.epicgames.com/id/api/redirect?clientId=${EPIC_CLIENT_ID}&responseType=code`;
export const EPIC_AUTH_URL = `https://www.epicgames.com/id/login?redirectUrl=${encodeURIComponent(EPIC_REDIRECT_TARGET)}`;

const EPIC_TOKEN_URL =
  "https://account-public-service-prod03.ol.epicgames.com/account/api/oauth/token";
const EPIC_LIBRARY_URL =
  "https://library-service.live.use1a.on.epicgames.com/library/api/public/items";
const EPIC_CATALOG_BASE_URL =
  "https://catalog-public-service-prod06.ol.epicgames.com/catalog/api/shared/namespace";

const EPIC_BASIC_AUTH = `Basic ${btoa(`${EPIC_CLIENT_ID}:${EPIC_CLIENT_SECRET}`)}`;

const EXCLUDED_EPIC_CATEGORIES = new Set([
  "addons",
  "addons/durable",
  "addons/consumable",
  "plugins",
  "engines",
  "assets",
  "digitalextras",
  "applications",
]);

interface EpicTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  expires_at?: string;
  account_id?: string;
  displayName?: string;
  errorMessage?: string;
  errorCode?: string;
}

interface EpicLibraryRecord {
  namespace?: string;
  catalogItemId?: string;
  appName?: string;
  recordType?: string;
  sandboxType?: string;
}

interface EpicLibraryResponse {
  records?: EpicLibraryRecord[];
  responseMetadata?: {
    nextCursor?: string;
  };
}

interface EpicCatalogItem {
  id?: string;
  title?: string;
  namespace?: string;
  description?: string;
  developer?: string;
  keyImages?: Array<{ type?: string; url?: string }>;
  releaseInfo?: Array<{ dateAdded?: string; platform?: string[] }>;
  categories?: Array<{ path?: string }>;
  mainGameItem?: { id?: string };
}

const PREFERRED_EPIC_IMAGE_TYPES = [
  "DieselGameBoxWide",
  "OfferImageWide",
  "DieselStoreFrontWide",
  "FeaturedMedia",
  "Thumbnail",
  "DieselGameBox",
  "OfferImageTall",
];

function extractEpicImageUrl(
  keyImages?: Array<{ type?: string; url?: string }>,
): string | undefined {
  if (!Array.isArray(keyImages) || keyImages.length === 0) return undefined;
  for (const preferred of PREFERRED_EPIC_IMAGE_TYPES) {
    const match = keyImages.find(
      (img) => img.type === preferred && img.url?.trim(),
    );
    if (match?.url) return match.url.trim();
  }
  return keyImages.find((img) => img.url?.trim())?.url?.trim();
}

function extractEpicStoreMetadata(
  item: EpicCatalogItem,
): StoreGameMetadata | undefined {
  const description = item.description?.trim() || undefined;
  const developer = item.developer?.trim() || undefined;
  const rawDate = item.releaseInfo?.[0]?.dateAdded;
  let released: string | undefined;
  if (rawDate) {
    const parsed = new Date(rawDate);
    if (!Number.isNaN(parsed.getTime())) {
      released = parsed.toISOString().slice(0, 10);
    }
  }
  const platforms = new Set<string>();
  for (const info of item.releaseInfo ?? []) {
    for (const p of info.platform ?? []) {
      if (/win/i.test(p)) platforms.add("PC");
      else if (/mac/i.test(p)) platforms.add("macOS");
      else if (/linux/i.test(p)) platforms.add("Linux");
    }
  }

  const metadata: StoreGameMetadata = {
    ...(description ? { description } : {}),
    ...(released ? { released } : {}),
    ...(developer ? { developers: [developer] } : {}),
    ...(platforms.size > 0 ? { platforms: Array.from(platforms) } : {}),
  };

  return Object.keys(metadata).length > 0 ? metadata : undefined;
}

/**
 * Extracts an Epic `authorizationCode` from:
 * - the raw JSON page returned by Epic's redirect endpoint
 * - a redirect URL containing `?code=`
 * - or the bare authorization code string itself
 */
export function extractEpicAuthCode(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error(
      "Paste the Epic Games JSON response or authorizationCode.",
    );
  }

  // 1. Full JSON pasted from Epic's /id/api/redirect page
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as {
        authorizationCode?: string | null;
        code?: string | null;
        redirectUrl?: string | null;
      };
      if (parsed.authorizationCode?.trim()) {
        return parsed.authorizationCode.trim();
      }
      if (parsed.code?.trim()) {
        return parsed.code.trim();
      }
      if (parsed.redirectUrl) {
        const url = new URL(parsed.redirectUrl);
        const fromUrl = url.searchParams.get("code")?.trim();
        if (fromUrl) return fromUrl;
      }
      throw new Error(
        "The pasted JSON has a null or missing `authorizationCode`. Make sure you are signed into Epic Games and reload the redirect link.",
      );
    } catch (error) {
      if (error instanceof Error && error.message.includes("authorizationCode")) {
        throw error;
      }
      // Fall through to regex extraction for partial JSON snippets
    }
  }

  const jsonSnippetMatch = trimmed.match(
    /"?authorizationCode"?\s*:\s*"([^"]+)"/i,
  );
  if (jsonSnippetMatch?.[1]) {
    return jsonSnippetMatch[1].trim();
  }

  // 2. URL containing ?code=
  if (trimmed.includes("://") || trimmed.includes("code=")) {
    try {
      const normalized = trimmed.includes("://")
        ? trimmed
        : `https://www.epicgames.com/id/api/redirect?${trimmed.replace(/^\?/, "")}`;
      const parsed = new URL(normalized);
      const code = parsed.searchParams.get("code")?.trim();
      if (code) return code;
    } catch {
      const match = trimmed.match(/[?&]code=([^&\s#]+)/i);
      if (match?.[1]) return decodeURIComponent(match[1]);
    }
  }

  // 3. Raw authorization code token
  const cleaned = trimmed.replace(/^["']|["']$/g, "");
  if (/\s/.test(cleaned) || cleaned.length < 8) {
    throw new Error(
      "Invalid Epic authorization code. Paste the full JSON response or the authorizationCode value.",
    );
  }
  return cleaned;
}

async function requestEpicToken(body: URLSearchParams): Promise<EpicTokens> {
  const res = await fetch(EPIC_TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: EPIC_BASIC_AUTH,
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: body.toString(),
    signal: AbortSignal.timeout(15_000),
  });

  const data = (await res.json().catch(() => ({}))) as EpicTokenResponse;
  if (!res.ok || !data.access_token || !data.refresh_token || !data.account_id) {
    const detail =
      data.errorMessage || data.errorCode || `HTTP ${res.status}`;
    throw new Error(`Epic Games authentication failed: ${detail}`);
  }

  const parsedExpiresAt = data.expires_at ? Date.parse(data.expires_at) : NaN;
  const expiresAt = Number.isFinite(parsedExpiresAt)
    ? parsedExpiresAt
    : Date.now() +
      (typeof data.expires_in === "number" && data.expires_in > 0
        ? data.expires_in
        : 7200) *
        1000;

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt,
    accountId: data.account_id,
    displayName: data.displayName?.trim() || undefined,
  };
}

export async function exchangeEpicAuthCode(code: string): Promise<EpicTokens> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    token_type: "eg1",
  });
  return await requestEpicToken(body);
}

export async function refreshEpicTokens(
  refreshToken: string,
): Promise<EpicTokens> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    token_type: "eg1",
  });
  return await requestEpicToken(body);
}

function isCatalogGameItem(item: EpicCatalogItem): boolean {
  if (!item.title?.trim()) return false;
  // Skip DLC/add-on items that point to a parent main game
  if (item.mainGameItem?.id) return false;

  const paths = (item.categories ?? [])
    .map((c) => c.path?.toLowerCase() ?? "")
    .filter(Boolean);

  if (paths.length === 0) return true;
  if (paths.includes("games") || paths.includes("games/edition/base")) {
    return true;
  }
  const onlyExcluded = paths.every((p) => EXCLUDED_EPIC_CATEGORIES.has(p));
  return !onlyExcluded;
}

export async function fetchEpicOwnedGames(
  accessToken: string,
): Promise<EpicOwnedGame[]> {
  const maxPages = 50;
  let cursor: string | undefined;
  let pageCount = 0;
  const idsByNamespace = new Map<string, Set<string>>();
  const appNameByItemKey = new Map<string, string>();

  do {
    pageCount += 1;
    const params = new URLSearchParams({ includeMetadata: "true" });
    if (cursor) params.set("cursor", cursor);

    const res = await fetch(`${EPIC_LIBRARY_URL}?${params.toString()}`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(20_000),
    });

    if (res.status === 401 || res.status === 403) {
      throw new Error(
        "Epic Games session expired or was revoked. Please reconnect your Epic account.",
      );
    }
    if (!res.ok) {
      throw new Error(
        `Failed to fetch Epic Games library (HTTP ${res.status}).`,
      );
    }

    const data = (await res.json()) as EpicLibraryResponse;
    for (const record of data.records ?? []) {
      const ns = record.namespace?.trim();
      const itemId = record.catalogItemId?.trim();
      if (!ns || !itemId) continue;
      // Skip Unreal Engine assets & non-application entries
      if (ns === "ue") continue;
      if (record.recordType && record.recordType !== "APPLICATION") continue;

      let set = idsByNamespace.get(ns);
      if (!set) {
        set = new Set<string>();
        idsByNamespace.set(ns, set);
      }
      set.add(itemId);

      const appName = record.appName?.trim();
      if (appName) {
        appNameByItemKey.set(`${ns}:${itemId}`, appName);
      }
    }

    cursor = data.responseMetadata?.nextCursor;
  } while (cursor && pageCount < maxPages);

  // Resolve titles from Epic's catalog service in bounded concurrent batches per namespace
  const batches: Array<{ namespace: string; ids: string[] }> = [];
  for (const [namespace, idSet] of idsByNamespace.entries()) {
    const allIds = [...idSet];
    for (let i = 0; i < allIds.length; i += 50) {
      batches.push({ namespace, ids: allIds.slice(i, i + 50) });
    }
  }

  const seenTitles = new Set<string>();
  const games: EpicOwnedGame[] = [];
  let batchCursor = 0;

  async function runCatalogWorker(): Promise<void> {
    while (batchCursor < batches.length) {
      const batch = batches[batchCursor];
      batchCursor += 1;

      const params = new URLSearchParams({
        includeDLCDetails: "false",
        includeMainGameDetails: "true",
        country: "US",
        locale: "en-US",
      });
      for (const id of batch.ids) {
        params.append("id", id);
      }

      try {
        const res = await fetch(
          `${EPIC_CATALOG_BASE_URL}/${encodeURIComponent(batch.namespace)}/bulk/items?${params.toString()}`,
          {
            headers: {
              Authorization: `Bearer ${accessToken}`,
              Accept: "application/json",
            },
            signal: AbortSignal.timeout(15_000),
          },
        );
        if (!res.ok) continue;

        const catalogMap = (await res.json()) as Record<string, EpicCatalogItem>;
        for (const [catalogItemId, item] of Object.entries(catalogMap)) {
          if (!isCatalogGameItem(item)) continue;
          const title = item.title?.trim();
          if (!title) continue;
          const dedupeKey = title.toLowerCase();
          if (seenTitles.has(dedupeKey)) continue;
          seenTitles.add(dedupeKey);
          games.push({
            catalogItemId,
            namespace: batch.namespace,
            name: title,
            appName: appNameByItemKey.get(`${batch.namespace}:${catalogItemId}`),
            imageUrl: extractEpicImageUrl(item.keyImages),
            storeMetadata: extractEpicStoreMetadata(item),
          });
        }
      } catch {
        // Skip failing namespace batch without aborting the rest of the library
      }
    }
  }

  const workerCount = Math.min(4, batches.length);
  await Promise.all(
    Array.from({ length: workerCount }, () => runCatalogWorker()),
  );

  return games;
}
