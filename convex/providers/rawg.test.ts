import { afterEach, describe, expect, it, vi } from "vitest";
import {
  normalizeRawgGame,
  normalizeRawgSearchItem,
  searchAndFetchBestRawgGame,
} from "./rawg";

describe("normalizeRawgGame", () => {
  it("normalizes a complete RAWG game payload with steamAppId and normalizedName", () => {
    const result = normalizeRawgGame(
      {
        id: 123,
        name: "The Witcher® 3: Wild Hunt",
        slug: "the-witcher-3-wild-hunt",
        background_image: "https://example.com/image.jpg",
        released: "2015-05-18",
        rating: 4.7,
        metacritic: 93,
        platforms: [
          { platform: { name: "PC" } },
          { platform: { name: "PlayStation 5" } },
        ],
        genres: [{ name: "Action" }, { name: "RPG" }],
        developers: [{ name: "CD PROJEKT RED" }],
        publishers: [{ name: "CD PROJEKT RED" }],
        esrb_rating: { name: "Mature" },
        playtime: 46,
        description_raw: "An open-world RPG.",
        website: "https://thewitcher.com",
        tags: [{ name: "Singleplayer" }],
      },
      { steamAppId: 292030 },
    );

    expect(result).toEqual({
      rawgId: 123,
      name: "The Witcher® 3: Wild Hunt",
      slug: "the-witcher-3-wild-hunt",
      normalizedName: "the witcher 3 wild hunt",
      steamAppId: 292030,
      backgroundImage: "https://example.com/image.jpg",
      released: "2015-05-18",
      rating: 4.7,
      metacritic: 93,
      platforms: ["PC", "PlayStation 5"],
      genres: ["Action", "RPG"],
      developers: ["CD PROJEKT RED"],
      publishers: ["CD PROJEKT RED"],
      esrbRating: "Mature",
      playtime: 46,
      description: "An open-world RPG.",
      website: "https://thewitcher.com",
      tags: ["Singleplayer"],
    });
  });

  it("handles missing and null optional fields safely", () => {
    const result = normalizeRawgGame({
      id: 456,
      name: "Incomplete Game",
      slug: "incomplete-game",
      background_image: null,
      released: null,
      rating: null,
      metacritic: null,
      platforms: null,
      genres: undefined,
      developers: null,
      publishers: undefined,
      esrb_rating: null,
      playtime: null,
      description_raw: null,
      website: null,
      tags: [],
    });

    expect(result).toEqual({
      rawgId: 456,
      name: "Incomplete Game",
      slug: "incomplete-game",
      normalizedName: "incomplete game",
      steamAppId: undefined,
      backgroundImage: undefined,
      released: undefined,
      rating: undefined,
      metacritic: undefined,
      platforms: [],
      genres: [],
      developers: [],
      publishers: [],
      esrbRating: undefined,
      playtime: undefined,
      description: undefined,
      website: undefined,
      tags: [],
    });
  });

  it("normalizes RAWG search preview items", () => {
    expect(
      normalizeRawgSearchItem({
        id: 10,
        name: "Hades",
        slug: "hades",
        background_image: null,
        rating: 4.6,
        platforms: [{ platform: { name: "PC" } }],
        genres: [{ name: "Indie" }],
      }),
    ).toEqual({
      rawgId: 10,
      name: "Hades",
      slug: "hades",
      backgroundImage: undefined,
      released: undefined,
      rating: 4.6,
      metacritic: undefined,
      platforms: ["PC"],
      genres: ["Indie"],
    });
  });
});

describe("searchAndFetchBestRawgGame confidence threshold", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns null instead of blindly choosing results[0] when RAWG returns unrelated games", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          results: [
            {
              id: 999,
              name: "Totally Different Game",
              slug: "totally-different-game",
              platforms: [],
              genres: [],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const match = await searchAndFetchBestRawgGame(
      "My Obscure Store Indie",
      "fake-key",
    );
    expect(match).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("picks the highest-confidence match even when edition suffixes differ", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            results: [
              {
                id: 100,
                name: "Control 2",
                slug: "control-2",
                platforms: [],
                genres: [],
              },
              {
                id: 58175,
                name: "Control",
                slug: "control",
                platforms: [],
                genres: [],
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 58175,
            name: "Control",
            slug: "control",
            platforms: [{ platform: { name: "PC" } }],
            genres: [{ name: "Action" }],
            developers: [],
            publishers: [],
            tags: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

    const match = await searchAndFetchBestRawgGame(
      "Control Ultimate Edition",
      "fake-key",
    );
    expect(match?.rawgId).toBe(58175);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
