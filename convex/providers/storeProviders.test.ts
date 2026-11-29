import { describe, expect, it } from "vitest";
import { extractEpicAuthCode } from "./epic";
import { extractGogAuthCode } from "./gog";
import {
  buildSteamOpenIdLoginUrl,
  extractSteamIdFromClaimedId,
} from "./steam";

describe("store provider auth parsers", () => {
  it("extracts GOG authorization code from redirect URL or raw token", () => {
    expect(
      extractGogAuthCode(
        "https://embed.gog.com/on_login_success?origin=client&code=abc123XYZ999",
      ),
    ).toBe("abc123XYZ999");

    expect(extractGogAuthCode("abc123XYZ999")).toBe("abc123XYZ999");

    expect(() =>
      extractGogAuthCode("https://embed.gog.com/on_login_success?origin=client"),
    ).toThrow(/code/i);
  });

  it("extracts Epic authorizationCode from JSON response, URL, or raw code", () => {
    expect(
      extractEpicAuthCode(
        '{"redirectUrl":"https://localhost/launcher/authorized?code=deadbeef12345678","authorizationCode":"deadbeef12345678","sid":null}',
      ),
    ).toBe("deadbeef12345678");

    expect(
      extractEpicAuthCode('"authorizationCode": "cafebabe99887766"'),
    ).toBe("cafebabe99887766");

    expect(
      extractEpicAuthCode(
        "https://www.epicgames.com/id/api/redirect?code=1234567890abcdef",
      ),
    ).toBe("1234567890abcdef");

    expect(extractEpicAuthCode("1234567890abcdef")).toBe("1234567890abcdef");

    expect(() =>
      extractEpicAuthCode(
        '{"redirectUrl":"https://localhost","authorizationCode":null,"sid":null}',
      ),
    ).toThrow(/authorizationCode/i);
  });

  it("builds Steam OpenID login URL and parses claimed SteamID64", () => {
    const loginUrl = buildSteamOpenIdLoginUrl({
      returnTo: "https://example.convex.site/auth/steam/callback?state=nonce123",
      realm: "https://example.convex.site/",
    });
    const parsed = new URL(loginUrl);
    expect(parsed.origin).toBe("https://steamcommunity.com");
    expect(parsed.searchParams.get("openid.mode")).toBe("checkid_setup");
    expect(parsed.searchParams.get("openid.return_to")).toContain("state=nonce123");

    expect(
      extractSteamIdFromClaimedId(
        "https://steamcommunity.com/openid/id/76561198000000001",
      ),
    ).toBe("76561198000000001");
    expect(
      extractSteamIdFromClaimedId("https://evil.example.com/openid/id/12345"),
    ).toBeNull();
  });
});
