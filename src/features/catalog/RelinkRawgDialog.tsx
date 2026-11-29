import { useAction } from "convex/react";
import { AlertTriangle, Gamepad2, GitMerge, Link2, Search, Star } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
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
import { Spinner } from "@/components/ui/Spinner";
import { formatReleaseYear, getMetacriticClass } from "@/lib/catalog";
import { cn } from "@/lib/utils";

interface RawgCandidate {
  rawgId: number;
  name: string;
  slug: string;
  backgroundImage?: string;
  released?: string;
  rating?: number;
  metacritic?: number;
  platforms: string[];
  genres: string[];
}

export interface RelinkRawgDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userGameId: Id<"userGames">;
  currentName: string;
  currentRawgId?: number;
  onLinked: (targetUserGameId: Id<"userGames">, merged: boolean) => void;
}

export function RelinkRawgDialog({
  open,
  onOpenChange,
  userGameId,
  currentName,
  currentRawgId,
  onLinked,
}: RelinkRawgDialogProps) {
  const searchExternal = useAction(api.catalogActions.searchExternalGames);
  const relinkToRawg = useAction(api.catalogActions.relinkUserGameToRawg);

  const [query, setQuery] = useState(currentName);
  const [results, setResults] = useState<RawgCandidate[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [linkingRawgId, setLinkingRawgId] = useState<number | null>(null);
  const [duplicatePrompt, setDuplicatePrompt] = useState<{
    rawgId: number;
    candidateName: string;
    existingName: string;
  } | null>(null);

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setQuery(currentName);
      setResults([]);
      setHasSearched(false);
      setDuplicatePrompt(null);
    }
    onOpenChange(next);
  };

  const handleSearch = async () => {
    const trimmed = query.trim();
    if (!trimmed) return;
    setIsSearching(true);
    setDuplicatePrompt(null);
    try {
      const data = await searchExternal({ query: trimmed });
      setResults(data);
      setHasSearched(true);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to search RAWG",
      );
    } finally {
      setIsSearching(false);
    }
  };

  const handleSelectCandidate = async (
    candidate: RawgCandidate,
    mergeIfDuplicate = false,
  ) => {
    setLinkingRawgId(candidate.rawgId);
    try {
      const res = await relinkToRawg({
        userGameId,
        rawgId: candidate.rawgId,
        mergeIfDuplicate,
      });

      if (res.status === "duplicate_exists") {
        setDuplicatePrompt({
          rawgId: candidate.rawgId,
          candidateName: candidate.name,
          existingName: res.existingName,
        });
        return;
      }

      if (res.status === "merged") {
        toast.success(`Merged into "${candidate.name}"`);
        onOpenChange(false);
        onLinked(res.userGameId, true);
      } else {
        toast.success(`Linked to "${candidate.name}"`);
        onOpenChange(false);
        onLinked(res.userGameId, false);
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to relink game",
      );
    } finally {
      setLinkingRawgId(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="font-display text-lg font-bold text-ink">
            {currentRawgId !== undefined
              ? "Change RAWG Match"
              : "Link Game to RAWG"}
          </DialogTitle>
          <DialogDescription className="mt-0.5 text-sm text-ink-secondary">
            Search RAWG to pick the exact game for &ldquo;{currentName}&rdquo;.
            Future store syncs will remember this manual match.
          </DialogDescription>
          <form
            className="mt-4 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void handleSearch();
            }}
          >
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-ink-muted" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search RAWG by exact title..."
                className="input-field pl-10"
                autoFocus
              />
            </div>
            <Button
              type="submit"
              variant="primary"
              size="lg"
              disabled={isSearching || !query.trim()}
            >
              {isSearching ? (
                <Spinner className="size-4 border-white/35 border-t-white" />
              ) : (
                "Search"
              )}
            </Button>
          </form>
        </DialogHeader>

        <DialogBody className="space-y-3">
          {duplicatePrompt && (
            <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-500" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-ink">
                    &ldquo;{duplicatePrompt.existingName}&rdquo; is already in
                    your library
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                    Linking to this RAWG game would duplicate an existing entry.
                    You can merge both rows into one entry, combining stores,
                    playtime, and notes.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={linkingRawgId !== null}
                      onClick={() => {
                        const candidate = results.find(
                          (r) => r.rawgId === duplicatePrompt.rawgId,
                        );
                        if (candidate) {
                          void handleSelectCandidate(candidate, true);
                        }
                      }}
                    >
                      <GitMerge className="size-3.5" />
                      Merge into existing game
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={linkingRawgId !== null}
                      onClick={() => setDuplicatePrompt(null)}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {isSearching ? (
            <div className="flex flex-col items-center justify-center gap-3 py-12">
              <Spinner className="size-7" />
              <p className="text-sm text-ink-secondary">Searching RAWG...</p>
            </div>
          ) : results.length > 0 ? (
            results.map((candidate) => {
              const year = formatReleaseYear(candidate.released);
              const isCurrent = candidate.rawgId === currentRawgId;
              const isLinking = linkingRawgId === candidate.rawgId;

              return (
                <div
                  key={candidate.rawgId}
                  className={cn(
                    "flex items-center gap-3.5 rounded-2xl border p-3 transition-colors",
                    isCurrent
                      ? "border-primary/50 bg-primary-soft/20"
                      : "border-border-subtle bg-surface-subtle/40 hover:border-border-strong",
                  )}
                >
                  <div className="h-14 w-22 shrink-0 overflow-hidden rounded-xl border border-border-subtle bg-surface-muted">
                    {candidate.backgroundImage ? (
                      <img
                        src={candidate.backgroundImage}
                        alt={candidate.name}
                        className="size-full object-cover"
                      />
                    ) : (
                      <div className="flex size-full items-center justify-center text-ink-muted">
                        <Gamepad2 className="size-5" />
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="font-display truncate text-sm font-bold text-ink">
                        {candidate.name}
                      </h4>
                      <span className="font-mono text-[10px] text-ink-muted">
                        #{candidate.rawgId}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-secondary">
                      {year && <span className="font-mono">{year}</span>}
                      {candidate.rating !== undefined &&
                        candidate.rating > 0 && (
                          <span className="inline-flex items-center gap-1 font-mono font-semibold text-ink">
                            <Star className="size-3 fill-amber-400 text-amber-400" />
                            {candidate.rating.toFixed(1)}
                          </span>
                        )}
                      {candidate.metacritic !== undefined && (
                        <span
                          className={cn(
                            "rounded px-1.5 py-0.5 font-mono text-[10px] font-bold",
                            getMetacriticClass(candidate.metacritic),
                          )}
                        >
                          {candidate.metacritic}
                        </span>
                      )}
                      {candidate.platforms.length > 0 && (
                        <span className="truncate text-ink-muted">
                          {candidate.platforms.slice(0, 3).join(", ")}
                        </span>
                      )}
                    </div>
                  </div>

                  <Button
                    variant={isCurrent ? "secondary" : "primary"}
                    size="sm"
                    disabled={isCurrent || linkingRawgId !== null}
                    onClick={() => void handleSelectCandidate(candidate)}
                  >
                    {isLinking ? (
                      <Spinner className="size-3.5 border-white/35 border-t-white" />
                    ) : (
                      <Link2 className="size-3.5" />
                    )}
                    {isCurrent ? "Current" : "Link"}
                  </Button>
                </div>
              );
            })
          ) : hasSearched ? (
            <div className="py-10 text-center">
              <p className="text-sm font-medium text-ink">
                No RAWG results for &ldquo;{query}&rdquo;
              </p>
              <p className="mt-1 text-xs text-ink-muted">
                Try a shorter title, or leave this game unlinked and edit its
                details manually.
              </p>
            </div>
          ) : (
            <div className="py-10 text-center text-sm text-ink-secondary">
              Click Search to browse matching RAWG entries.
            </div>
          )}
        </DialogBody>

        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
