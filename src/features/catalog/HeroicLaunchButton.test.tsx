// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getHeroicLaunchTargets } from "@/lib/heroic";
import { HeroicLaunchButton } from "./HeroicLaunchButton";

afterEach(() => {
  cleanup();
});

describe("HeroicLaunchButton", () => {
  it("renders nothing when no Heroic launch targets exist", () => {
    const { container } = render(<HeroicLaunchButton targets={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders a direct heroic:// link when available on a single Heroic store", () => {
    const targets = getHeroicLaunchTargets({
      stores: ["epic"],
      epicAppName: "Calluna",
    });

    render(<HeroicLaunchButton targets={targets} mode="full" />);

    const link = screen.getByRole("link", {
      name: "Launch in Heroic (Epic Games)",
    });
    expect(link).toHaveAttribute(
      "href",
      "heroic://launch?appName=Calluna&runner=legendary",
    );
    expect(link).not.toHaveAttribute("target");
  });

  it("renders a DropdownButton with store choices when available on both Epic and GOG", () => {
    const targets = getHeroicLaunchTargets({
      stores: ["epic", "gog"],
      epicAppName: "Calluna",
      gogId: "1495134320",
    });

    render(<HeroicLaunchButton targets={targets} mode="full" />);

    const trigger = screen.getByRole("button", {
      name: "Launch in Heroic (choose store)",
    });
    expect(trigger).toBeInTheDocument();

    // Radix DropdownMenu opens on pointerDown or Enter/Space
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });

    const epicItem = screen.getByRole("menuitem", { name: "Epic Games" });
    const gogItem = screen.getByRole("menuitem", { name: "GOG" });

    expect(epicItem).toHaveAttribute(
      "href",
      "heroic://launch?appName=Calluna&runner=legendary",
    );
    expect(gogItem).toHaveAttribute(
      "href",
      "heroic://launch?appName=1495134320&runner=gog",
    );
  });

  it("stops click propagation when stopPropagation is enabled", () => {
    const onParentClick = vi.fn();
    const targets = getHeroicLaunchTargets({
      stores: ["gog"],
      gogId: "1207664663",
    });

    render(
      <div onClick={onParentClick}>
        <HeroicLaunchButton
          targets={targets}
          mode="compact"
          stopPropagation
        />
      </div>,
    );

    const link = screen.getByRole("link", { name: "Launch in Heroic (GOG)" });
    // Prevent jsdom navigation warning while still testing React click bubbling
    link.addEventListener("click", (e) => e.preventDefault());
    fireEvent.click(link);
    expect(onParentClick).not.toHaveBeenCalled();
  });
});
