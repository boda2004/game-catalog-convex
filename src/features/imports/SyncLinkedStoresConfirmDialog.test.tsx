// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SyncLinkedStoresConfirmDialog } from "./SyncLinkedStoresConfirmDialog";

afterEach(() => {
  cleanup();
});

describe("SyncLinkedStoresConfirmDialog", () => {
  it("lists connected stores and invokes onConfirm when confirmed", () => {
    const onOpenChange = vi.fn();
    const onConfirm = vi.fn();

    render(
      <SyncLinkedStoresConfirmDialog
        open
        onOpenChange={onOpenChange}
        linkedStores={[
          { store: "steam", displayName: "PlayerOne", externalUserId: "12345" },
          { store: "gog", externalUserId: "gog-user-9" },
        ]}
        onConfirm={onConfirm}
      />,
    );

    expect(screen.getByText("Sync linked stores?")).toBeInTheDocument();
    expect(screen.getByText("Steam")).toBeInTheDocument();
    expect(screen.getByText("PlayerOne")).toBeInTheDocument();
    expect(screen.getByText("GOG")).toBeInTheDocument();
    expect(screen.getByText("gog-user-9")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Sync 2 stores" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("closes without confirming when Cancel is clicked", () => {
    const onOpenChange = vi.fn();
    const onConfirm = vi.fn();

    render(
      <SyncLinkedStoresConfirmDialog
        open
        onOpenChange={onOpenChange}
        linkedStores={[
          { store: "epic", displayName: "EpicUser", externalUserId: "e-1" },
        ]}
        onConfirm={onConfirm}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("disables confirming while already syncing", () => {
    const onConfirm = vi.fn();

    render(
      <SyncLinkedStoresConfirmDialog
        open
        onOpenChange={vi.fn()}
        linkedStores={[
          { store: "steam", displayName: "PlayerOne", externalUserId: "12345" },
        ]}
        isSyncing
        onConfirm={onConfirm}
      />,
    );

    const confirmBtn = screen.getByRole("button", { name: "Sync 1 store" });
    expect(confirmBtn).toBeDisabled();
    fireEvent.click(confirmBtn);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
