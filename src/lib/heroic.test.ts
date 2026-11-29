import { describe, expect, it } from "vitest";
import {
  buildHeroicLaunchUrl,
  getHeroicLaunchTargets,
  getMissingHeroicIdStores,
} from "./heroic";

describe("Heroic Games Launcher deeplink helpers", () => {
  it("builds valid heroic://launch URLs for legendary and gog runners", () => {
    expect(buildHeroicLaunchUrl("legendary", "Quail")).toBe(
      "heroic://launch?appName=Quail&runner=legendary",
    );
    expect(buildHeroicLaunchUrl("gog", "1097893768")).toBe(
      "heroic://launch?appName=1097893768&runner=gog",
    );
    expect(buildHeroicLaunchUrl("legendary", "  028263f54a874e35  ")).toBe(
      "heroic://launch?appName=028263f54a874e35&runner=legendary",
    );
    expect(() => buildHeroicLaunchUrl("gog", "   ")).toThrow(/non-empty/i);
  });

  it("returns a single launch target when owned on one Heroic store", () => {
    const epicOnly = getHeroicLaunchTargets({
      stores: ["steam", "epic"],
      epicAppName: "Calluna",
      gogId: "1495134320", // ignored because GOG is not owned by the user
    });

    expect(epicOnly).toEqual([
      {
        store: "epic",
        runner: "legendary",
        appName: "Calluna",
        url: "heroic://launch?appName=Calluna&runner=legendary",
        storeLabel: "Epic Games",
        shortLabel: "Epic",
      },
    ]);

    const gogOnly = getHeroicLaunchTargets({
      stores: ["gog"],
      gogId: "1207664663",
    });

    expect(gogOnly).toEqual([
      {
        store: "gog",
        runner: "gog",
        appName: "1207664663",
        url: "heroic://launch?appName=1207664663&runner=gog",
        storeLabel: "GOG",
        shortLabel: "GOG",
      },
    ]);
  });

  it("returns multiple launch targets when owned on both Epic and GOG", () => {
    const targets = getHeroicLaunchTargets({
      stores: ["gog", "epic", "steam"],
      epicAppName: "Heather",
      gogId: "1441974651",
    });

    expect(targets.map((t) => t.store)).toEqual(["epic", "gog"]);
    expect(targets[0].url).toBe(
      "heroic://launch?appName=Heather&runner=legendary",
    );
    expect(targets[1].url).toBe(
      "heroic://launch?appName=1441974651&runner=gog",
    );
  });

  it("returns empty targets and reports missing Heroic IDs cleanly", () => {
    expect(
      getHeroicLaunchTargets({
        stores: ["steam", "playstation"],
        epicAppName: "Ignored",
      }),
    ).toEqual([]);

    expect(
      getMissingHeroicIdStores({
        stores: ["epic", "gog", "steam"],
        epicAppName: "  ",
        gogId: "1207664663",
      }),
    ).toEqual(["epic"]);

    expect(
      getMissingHeroicIdStores({
        stores: ["epic", "gog"],
      }),
    ).toEqual(["epic", "gog"]);
  });
});
