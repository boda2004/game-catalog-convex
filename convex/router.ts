import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import {
  fetchSteamPlayerSummary,
  verifySteamOpenIdCallback,
} from "./providers/steam";

const http = httpRouter();

function redirectResponse(targetUrl: string): Response {
  return new Response(null, {
    status: 302,
    headers: {
      Location: targetUrl,
      "Cache-Control": "no-store",
    },
  });
}

function getFallbackReturnUrl(): string {
  const configured = (process.env.SITE_URL ?? "http://localhost:5173").replace(
    /\/+$/,
    "",
  );
  try {
    const parsed = new URL(configured);
    const normalizedPath = parsed.pathname.endsWith("/")
      ? parsed.pathname
      : `${parsed.pathname}/`;
    return `${parsed.origin}${normalizedPath}`;
  } catch {
    return "http://localhost:5173/";
  }
}

http.route({
  path: "/auth/steam/callback",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const url = new URL(request.url);
    const nonce = url.searchParams.get("state")?.trim() ?? "";

    let returnOrigin = getFallbackReturnUrl();
    if (nonce) {
      const state = await ctx.runQuery(
        internal.linkedStores.getOAuthStateInternal,
        { nonce },
      );
      if (state) {
        returnOrigin = state.returnOrigin;
      }
    }

    const redirectWithError = (message: string) => {
      const target = new URL(returnOrigin);
      target.searchParams.set("link_store", "steam");
      target.searchParams.set("link_error", message);
      return redirectResponse(target.toString());
    };

    if (!nonce) {
      return redirectWithError("Missing Steam link state. Please try again.");
    }

    const convexSiteUrl = process.env.CONVEX_SITE_URL?.replace(/\/+$/, "");
    const expectedReturnToPrefix = convexSiteUrl
      ? `${convexSiteUrl}/auth/steam/callback`
      : `${url.origin}/auth/steam/callback`;

    try {
      const steamId = await verifySteamOpenIdCallback(
        url.searchParams,
        expectedReturnToPrefix,
      );

      const steamApiKey = process.env.STEAM_API_KEY;
      const summary = steamApiKey
        ? await fetchSteamPlayerSummary(steamId, steamApiKey)
        : { steamId };

      const result = await ctx.runMutation(
        internal.linkedStores.consumeOAuthStateAndUpsertSteamInternal,
        {
          nonce,
          steamId,
          displayName: summary.displayName,
          avatarUrl: summary.avatarUrl,
          profileUrl: summary.profileUrl,
        },
      );

      const target = new URL(result.returnOrigin);
      target.searchParams.set("linked", "steam");
      return redirectResponse(target.toString());
    } catch (error) {
      await ctx.runMutation(internal.linkedStores.deleteOAuthStateInternal, {
        nonce,
      });
      const message =
        error instanceof Error
          ? error.message
          : "Failed to complete Steam account linking.";
      return redirectWithError(message);
    }
  }),
});

export default http;
