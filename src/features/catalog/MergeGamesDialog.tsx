import { useMutation } from "convex/react";
import { Check, Gamepad2, GitMerge, Search, Star } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import {
  STORE_META,
  formatPlaytime,
  type LibraryGame,
  type StoreId,
} from "@/lib/catalog";
import { cn } from "@/lib/utils";

export interface MergeGamesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  allGames: readonly LibraryGame[];
  /**
   * Pre-selected row IDs (1 when launched from a game's detail modal; 2+ when
   * launched from multi-select mode in the catalog).
   */
  initialSelectedIds: readonly Id<"userGames">[];
  onMerged: (targetUserGameId: Id<"userGames">) => void;
}

export function MergeGamesDialog({
  open,
  onOpenChange,
  allGames,
  initialSelectedIds,
  onMerged,
}: MergeGamesDialogProps) {
  const key = `${open ? "open" : "closed"}:${initialSelectedIds.join(",")}`;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        {open && (
          <MergeGamesDialogInner
            key={key}
            allGames={allGames}
            initialSelectedIds={initialSelectedIds}
            onClose={() => onOpenChange(false)}
            onMerged={onMerged}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function MergeGamesDialogInner({
  allGames,
  initialSelectedIds,
  onClose,
  onMerged,
}: {
  allGames: readonly LibraryGame[];
  initialSelectedIds: readonly Id<"userGames">[];
  onClose: () => void;
  onMerged: (targetUserGameId: Id<"userGames">) => void;
}) {
  const mergeUserGames = useMutation(api.games.mergeUserGames);

  const gameById = useMemo(() => {
    const map = new Map<Id<"userGames">, LibraryGame>();
    for (const g of allGames) map.set(g._id, g);
    return map;
  }, [allGames]);

  const initialValidIds = useMemo(
    () => initialSelectedIds.filter((id) => gameById.has(id)),
    [initialSelectedIds, gameById],
  );

  // Prefer a RAWG-linked row as default primary target
  const defaultTargetId = useMemo(() => {
    const linked = initialValidIds.find(
      (id) => gameById.get(id)?.rawgLinkState !== "unlinked",
    );
    return linked ?? initialValidIds[0] ?? null;
  }, [gameById, initialValidIds]);

  const [selectedIds, setSelectedIds] =
    useState<Id<"userGames">[]>(initialValidIds);
  const [targetId, setTargetId] = useState<Id<"userGames"> | null>(
    defaultTargetId,
  );
  const [search, setSearch] = useState("");
  const [isMerging, setIsMerging] = useState(false);

  const selectedGames = useMemo(
    () =>
      selectedIds
        .map((id) => gameById.get(id))
        .filter((g): g is LibraryGame => g !== undefined),
    [selectedIds, gameById],
  );

  const effectiveTargetId =
    targetId && selectedIds.includes(targetId)
      ? targetId
      : (selectedIds[0] ?? null);

  const candidateGames = useMemo(() => {
    const selectedSet = new Set(selectedIds);
    const q = search.trim().toLowerCase();
    return allGames
      .filter((game) => {
        if (selectedSet.has(game._id)) return false;
        if (!q) return true;
        return (
          game.name.toLowerCase().includes(q) ||
          (game.storeTitles ?? []).some((t) => t.toLowerCase().includes(q))
        );
      })
      .slice(0, 30);
  }, [allGames, search, selectedIds]);

  const mergedPreview = useMemo(() => {
    const storeSet = new Set<StoreId>();
    let totalPlaytime = 0;
    for (const g of selectedGames) {
      for (const s of g.stores) storeSet.add(s);
      totalPlaytime += g.playtimeMinutes ?? 0;
    }
    return {
      stores: Array.from(storeSet),
      totalPlaytime,
    };
  }, [selectedGames]);

  const addSelection = (id: Id<"userGames">) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    if (!targetId) setTargetId(id);
  };

  const removeSelection = (id: Id<"userGames">) => {
    setSelectedIds((prev) => {
      const next = prev.filter((item) => item !== id);
      if (targetId === id) {
        setTargetId(next[0] ?? null);
      }
      return next;
    });
  };

  const handleConfirmMerge = async () => {
    if (!effectiveTargetId || selectedIds.length < 2) return;
    const sourceUserGameIds = selectedIds.filter(
      (id) => id !== effectiveTargetId,
    );
    setIsMerging(true);
    try {
      const res = await mergeUserGames({
        targetUserGameId: effectiveTargetId,
        sourceUserGameIds,
      });
      const targetName = gameById.get(effectiveTargetId)?.name ?? "game";
      toast.success(
        `Merged ${sourceUserGameIds.length + 1} entries into "${targetName}"`,
      );
      onClose();
      onMerged(res.targetUserGameId);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to merge games",
      );
    } finally {
      setIsMerging(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle className="font-display flex items-center gap-2 text-lg font-bold text-ink">
          <GitMerge className="size-5 text-primary" />
          Merge Duplicate Entries
        </DialogTitle>
        <DialogDescription className="mt-0.5 text-sm text-ink-secondary">
          Combine differently-named copies from multiple stores into one catalog
          entry. Store IDs stay linked so future syncs won&apos;t split them
          apart.
        </DialogDescription>
      </DialogHeader>

      <DialogBody className="space-y-5">
        {/* Selected entries & primary target selector */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-[0.07em] text-ink-muted">
              Entries to merge ({selectedGames.length}) — pick the primary row
            </span>
          </div>

          <div className="space-y-2">
            {selectedGames.map((game) => {
              const isPrimary = game._id === effectiveTargetId;
              return (
                <div
                  key={game._id}
                  className={cn(
                    "flex items-center gap-3 rounded-2xl border p-3 transition-colors",
                    isPrimary
                      ? "border-primary bg-primary-soft/25 ring-1 ring-inset ring-primary/30"
                      : "border-border-subtle bg-surface-subtle/50",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => setTargetId(game._id)}
                    aria-label={`Set ${game.name} as primary`}
                    className={cn(
                      "flex size-5 shrink-0 items-center justify-center rounded-full border transition-colors",
                      isPrimary
                        ? "border-primary bg-primary text-white"
                        : "border-border-strong bg-surface text-transparent hover:border-primary",
                    )}
                  >
                    <Check className="size-3 stroke-[3]" />
                  </button>

                  <div className="h-11 w-16 shrink-0 overflow-hidden rounded-lg border border-border-subtle bg-surface-muted">
                    {game.backgroundImage ? (
                      <img
                        src={game.backgroundImage}
                        alt={game.name}
                        className="size-full object-cover"
                      />
                    ) : (
                      <div className="flex size-full items-center justify-center text-ink-muted">
                        <Gamepad2 className="size-4" />
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-display truncate text-sm font-bold text-ink">
                        {game.name}
                      </span>
                      {isPrimary && <Badge tone="primary">Primary</Badge>}
                      {game.rawgLinkState === "unlinked" && (
                        <Badge tone="warning">Unlinked</Badge>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      {game.stores.map((s) => (
                        <span
                          key={s}
                          className={cn(
                            "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold",
                            STORE_META[s].badgeClass,
                          )}
                        >
                          {STORE_META[s].shortLabel}
                        </span>
                      ))}
                      {formatPlaytime(game.playtimeMinutes) && (
                        <span className="font-mono text-[11px] text-ink-muted">
                          {formatPlaytime(game.playtimeMinutes)}
                        </span>
                      )}
                      {game.rating !== undefined && game.rating > 0 && (
                        <span className="inline-flex items-center gap-0.5 font-mono text-[11px] text-ink-muted">
                          <Star className="size-2.5 fill-amber-400 text-amber-400" />
                          {game.rating.toFixed(1)}
                        </span>
                      )}
                    </div>
                  </div>

                  {selectedGames.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeSelection(game._id)}
                      className="rounded-lg px-2 py-1 text-xs font-medium text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink"
                    >
                      Remove
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Result preview */}
        {selectedGames.length >= 2 && (
          <div className="rounded-2xl border border-border-subtle bg-surface-subtle/70 p-3.5 text-xs">
            <div className="font-semibold text-ink">
              Combined result preview
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-ink-secondary">
              <span>Stores:</span>
              {mergedPreview.stores.length > 0 ? (
                mergedPreview.stores.map((s) => (
                  <span
                    key={s}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold",
                      STORE_META[s].badgeClass,
                    )}
                  >
                    {STORE_META[s].shortLabel}
                  </span>
                ))
              ) : (
                <span className="text-ink-muted">None</span>
              )}
              {mergedPreview.totalPlaytime > 0 && (
                <span className="ml-auto font-mono font-semibold text-ink">
                  Total playtime: {formatPlaytime(mergedPreview.totalPlaytime)}
                </span>
              )}
            </div>
          </div>
        )}

        {/* Picker to add more games to merge */}
        <div className="space-y-2.5">
          <label className="block text-[11px] font-bold uppercase tracking-[0.07em] text-ink-muted">
            Add another game from your library to merge
          </label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter your library by title or store title..."
              className="input-field pl-9 text-xs"
            />
          </div>

          <div className="max-h-52 divide-y divide-border-subtle/60 overflow-y-auto rounded-2xl border border-border-subtle bg-surface">
            {candidateGames.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-ink-muted">
                No matching games left in your library.
              </div>
            ) : (
              candidateGames.map((game) => (
                <button
                  key={game._id}
                  type="button"
                  onClick={() => addSelection(game._id)}
                  className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-surface-subtle/80"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-xs font-semibold text-ink">
                        {game.name}
                      </span>
                      {game.rawgLinkState === "unlinked" && (
                        <Badge tone="warning">Unlinked</Badge>
                      )}
                    </div>
                    {game.stores.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {game.stores.map((s) => (
                          <span
                            key={s}
                            className="text-[10px] font-medium text-ink-muted"
                          >
                            {STORE_META[s].shortLabel}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <span className="shrink-0 text-xs font-semibold text-primary">
                    + Add
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      </DialogBody>

      <DialogFooter>
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="primary"
          disabled={selectedGames.length < 2 || isMerging}
          onClick={() => void handleConfirmMerge()}
        >
          <GitMerge className="size-4" />
          {isMerging
            ? "Merging..."
            : `Merge ${selectedGames.length} ${selectedGames.length === 1 ? "game" : "games"}`}
        </Button>
      </DialogFooter>
    </>
  );
}
