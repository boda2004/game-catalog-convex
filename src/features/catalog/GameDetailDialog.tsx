import { useAction, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import {
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Download,
  ExternalLink,
  Gamepad2,
  GitMerge,
  Link2,
  Pencil,
  RefreshCw,
  Save,
  Scissors,
  ShieldAlert,
  Star,
  Trash2,
  Unlink,
  Wrench,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/Dialog";
import { Spinner } from "@/components/ui/Spinner";
import {
  GAME_STATUSES,
  STATUS_META,
  STORE_IDS,
  STORE_META,
  formatDate,
  formatPlaytime,
  formatReleaseYear,
  getMetacriticClass,
  type CustomGameMetadata,
  type GameStatus,
  type StoreId,
} from "@/lib/catalog";
import {
  getHeroicLaunchTargets,
  getMissingHeroicIdStores,
} from "@/lib/heroic";
import { cn } from "@/lib/utils";
import { HeroicLaunchButton } from "./HeroicLaunchButton";
import { RelinkRawgDialog } from "./RelinkRawgDialog";

type GameDetail = NonNullable<
  FunctionReturnType<typeof api.games.getGameDetail>
>;

interface GameDetailDialogProps {
  userGameId: Id<"userGames"> | null;
  onClose: () => void;
  onSelectUserGame: (userGameId: Id<"userGames">) => void;
  onRequestMerge: (userGameId: Id<"userGames">) => void;
}

export function GameDetailDialog({
  userGameId,
  onClose,
  onSelectUserGame,
  onRequestMerge,
}: GameDetailDialogProps) {
  const game = useQuery(
    api.games.getGameDetail,
    userGameId ? { userGameId } : "skip",
  );

  return (
    <Dialog
      open={userGameId !== null}
      onOpenChange={(open) => !open && onClose()}
    >
      <DialogContent
        className="max-w-4xl p-0"
        closeButtonClassName="bg-black/55 border-white/15 text-white hover:bg-black/75 hover:text-white"
      >
        {game === undefined ? (
          <div className="flex h-72 items-center justify-center">
            <DialogTitle className="sr-only">Loading game details</DialogTitle>
            <DialogDescription className="sr-only">
              Loading game details from your library.
            </DialogDescription>
            <Spinner className="size-8" />
          </div>
        ) : game === null ? (
          <div className="flex h-72 flex-col items-center justify-center gap-3 p-6 text-center">
            <DialogTitle className="font-display text-lg font-bold text-ink">
              Game not found
            </DialogTitle>
            <DialogDescription className="text-sm text-ink-secondary">
              This catalog entry may have been removed or merged into another
              game.
            </DialogDescription>
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
          </div>
        ) : (
          <GameDetailContent
            key={`${game._id}:${game.gameId ?? "unlinked"}:${game.rawgLinkState}:${String(game.linkConfirmed)}:${game.stores.join(",")}:${game.status ?? ""}:${game.userRating ?? ""}:${game.notes ?? ""}:${game.gogId ?? ""}:${game.epicAppName ?? ""}:${JSON.stringify(game.customMetadata ?? null)}:${game.storeItems.length}`}
            game={game}
            onClose={onClose}
            onSelectUserGame={onSelectUserGame}
            onRequestMerge={onRequestMerge}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function parseCommaList(value: string): string[] {
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function GameDetailContent({
  game,
  onClose,
  onSelectUserGame,
  onRequestMerge,
}: {
  game: GameDetail;
  onClose: () => void;
  onSelectUserGame: (userGameId: Id<"userGames">) => void;
  onRequestMerge: (userGameId: Id<"userGames">) => void;
}) {
  const updateUserGame = useMutation(api.games.updateUserGame);
  const removeFromLibrary = useMutation(api.games.removeFromLibrary);
  const splitStoreItem = useMutation(api.games.splitStoreItem);
  const refreshMetadata = useAction(api.catalogActions.refreshGameMetadata);
  const unlinkFromRawg = useAction(api.catalogActions.unlinkUserGameFromRawg);
  const refreshStoreMetadata = useAction(
    api.catalogActions.refreshStoreMetadata,
  );

  const [stores, setStores] = useState<StoreId[]>(game.stores);
  const [status, setStatus] = useState<GameStatus | null>(game.status ?? null);
  const [userRating, setUserRating] = useState<number | null>(
    game.userRating ?? null,
  );
  const [hoveredStar, setHoveredStar] = useState<number | null>(null);
  const [notes, setNotes] = useState(game.notes ?? "");
  const [epicAppName, setEpicAppName] = useState(game.epicAppName ?? "");
  const [gogId, setGogId] = useState(game.gogId ?? "");
  const [showHeroicIds, setShowHeroicIds] = useState(false);
  const [showAllTags, setShowAllTags] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isRefreshingStore, setIsRefreshingStore] = useState(false);
  const [isUnlinking, setIsUnlinking] = useState(false);
  const [isUpdatingConfirmation, setIsUpdatingConfirmation] = useState(false);
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [showRelinkDialog, setShowRelinkDialog] = useState(false);
  const [splittingItemId, setSplittingItemId] =
    useState<Id<"userStoreItems"> | null>(null);

  // Custom metadata editor state
  const [showEditMetadata, setShowEditMetadata] = useState(false);
  const [customName, setCustomName] = useState(
    game.customMetadata?.name ?? (game.gameId ? "" : game.name),
  );
  const [customImage, setCustomImage] = useState(
    game.customMetadata?.backgroundImage ??
      (game.gameId ? "" : (game.backgroundImage ?? "")),
  );
  const [customReleased, setCustomReleased] = useState(
    game.customMetadata?.released ?? (game.gameId ? "" : (game.released ?? "")),
  );
  const [customGenres, setCustomGenres] = useState(
    (game.customMetadata?.genres ?? (game.gameId ? [] : game.genres)).join(
      ", ",
    ),
  );
  const [customPlatforms, setCustomPlatforms] = useState(
    (
      game.customMetadata?.platforms ?? (game.gameId ? [] : game.platforms)
    ).join(", "),
  );
  const [customDevelopers, setCustomDevelopers] = useState(
    (
      game.customMetadata?.developers ?? (game.gameId ? [] : game.developers)
    ).join(", "),
  );
  const [customPublishers, setCustomPublishers] = useState(
    (
      game.customMetadata?.publishers ?? (game.gameId ? [] : game.publishers)
    ).join(", "),
  );
  const [customWebsite, setCustomWebsite] = useState(
    game.customMetadata?.website ?? (game.gameId ? "" : (game.website ?? "")),
  );
  const [customDescription, setCustomDescription] = useState(
    game.customMetadata?.description ??
      (game.gameId ? "" : (game.description ?? "")),
  );
  const [isSavingMetadata, setIsSavingMetadata] = useState(false);

  const isLinkedToRawg = game.gameId !== undefined && game.rawgId !== undefined;
  const hasFetchableStore = game.storeItems.some(
    (item) => item.store === "steam" || item.store === "gog",
  );
  const canSplitStoreItems =
    game.storeItems.length > 1 ||
    (game.storeItems.length === 1 && game.stores.length > 1);

  const hasHeroicStore = stores.includes("epic") || stores.includes("gog");
  const heroicTargets = getHeroicLaunchTargets({
    stores,
    epicAppName,
    gogId,
  });
  const missingHeroicStores = getMissingHeroicIdStores({
    stores,
    epicAppName,
    gogId,
  });

  const toggleStore = (store: StoreId) => {
    setIsDirty(true);
    setStores((prev) =>
      prev.includes(store) ? prev.filter((s) => s !== store) : [...prev, store],
    );
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await updateUserGame({
        userGameId: game._id,
        stores,
        status,
        userRating,
        notes: notes.trim() ? notes.trim() : null,
        epicAppName: epicAppName.trim() ? epicAppName.trim() : null,
        gogId: gogId.trim() ? gogId.trim() : null,
      });
      setIsDirty(false);
      toast.success("Changes saved");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to save changes",
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveCustomMetadata = async () => {
    setIsSavingMetadata(true);
    try {
      const payload: CustomGameMetadata = {
        ...(customName.trim() ? { name: customName.trim() } : {}),
        ...(customImage.trim() ? { backgroundImage: customImage.trim() } : {}),
        ...(customReleased.trim() ? { released: customReleased.trim() } : {}),
        ...(parseCommaList(customGenres).length > 0
          ? { genres: parseCommaList(customGenres) }
          : {}),
        ...(parseCommaList(customPlatforms).length > 0
          ? { platforms: parseCommaList(customPlatforms) }
          : {}),
        ...(parseCommaList(customDevelopers).length > 0
          ? { developers: parseCommaList(customDevelopers) }
          : {}),
        ...(parseCommaList(customPublishers).length > 0
          ? { publishers: parseCommaList(customPublishers) }
          : {}),
        ...(customWebsite.trim() ? { website: customWebsite.trim() } : {}),
        ...(customDescription.trim()
          ? { description: customDescription.trim() }
          : {}),
      };

      await updateUserGame({
        userGameId: game._id,
        customMetadata: Object.keys(payload).length > 0 ? payload : null,
      });
      setShowEditMetadata(false);
      toast.success("Custom game details saved");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to save details",
      );
    } finally {
      setIsSavingMetadata(false);
    }
  };

  const handleResetCustomMetadata = async () => {
    setIsSavingMetadata(true);
    try {
      await updateUserGame({
        userGameId: game._id,
        customMetadata: null,
      });
      setShowEditMetadata(false);
      toast.success("Custom overrides cleared");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to clear overrides",
      );
    } finally {
      setIsSavingMetadata(false);
    }
  };

  const handleRefreshMetadata = async () => {
    setIsRefreshing(true);
    try {
      await refreshMetadata({ userGameId: game._id });
      toast.success("Game metadata refreshed from RAWG");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to refresh metadata",
      );
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleRefreshStoreMetadata = async () => {
    setIsRefreshingStore(true);
    try {
      const res = await refreshStoreMetadata({ userGameId: game._id });
      if (res.updatedCount > 0) {
        toast.success("Fetched latest metadata from linked store");
      } else {
        toast.info("No additional store metadata available for this title");
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Failed to fetch store metadata",
      );
    } finally {
      setIsRefreshingStore(false);
    }
  };

  const handleToggleLinkConfirmed = async (confirmed: boolean) => {
    setIsUpdatingConfirmation(true);
    try {
      await updateUserGame({
        userGameId: game._id,
        linkConfirmed: confirmed,
      });
      toast.success(
        confirmed
          ? "Game linkage approved"
          : "Marked linkage as unconfirmed for review",
      );
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Failed to update linkage confirmation",
      );
    } finally {
      setIsUpdatingConfirmation(false);
    }
  };

  const handleUnlinkRawg = async () => {
    setIsUnlinking(true);
    try {
      const res = await unlinkFromRawg({
        userGameId: game._id,
        fetchStoreMetadata: true,
      });
      setConfirmUnlink(false);
      toast.success(
        res.fetchedStoreInfo
          ? "Unlinked from RAWG and loaded store fallback info"
          : "Unlinked from RAWG — you can relink or edit details anytime",
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to unlink from RAWG",
      );
    } finally {
      setIsUnlinking(false);
    }
  };

  const handleSplitStoreItem = async (
    storeItemId: Id<"userStoreItems">,
    storeTitle: string,
  ) => {
    setSplittingItemId(storeItemId);
    try {
      const res = await splitStoreItem({
        userGameId: game._id,
        storeItemId,
      });
      toast.success(`Split "${storeTitle}" into its own entry`, {
        action: {
          label: "View",
          onClick: () => onSelectUserGame(res.newUserGameId),
        },
      });
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to split store copy",
      );
    } finally {
      setSplittingItemId(null);
    }
  };

  const handleRemove = async () => {
    try {
      await removeFromLibrary({ userGameId: game._id });
      toast.success(`Removed "${game.name}" from your collection`);
      onClose();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to remove game",
      );
    }
  };

  const visibleTags = showAllTags ? game.tags : game.tags.slice(0, 14);
  const displayedRating = hoveredStar ?? userRating ?? 0;
  const relinkInitialQuery =
    game.storeItems[0]?.storeTitle || game.name;

  return (
    <div className="flex max-h-[90vh] flex-col overflow-hidden">
      {/* Cinematic Hero Banner */}
      <div className="relative h-56 shrink-0 overflow-hidden bg-surface-muted sm:h-68">
        {game.backgroundImage ? (
          <img
            src={game.backgroundImage}
            alt={game.name}
            className="size-full object-cover"
          />
        ) : (
          <div className="flex size-full items-center justify-center bg-gradient-to-br from-primary/20 via-surface-subtle to-surface-muted text-ink-muted">
            <Gamepad2 className="size-14 opacity-50" />
          </div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-surface via-black/45 to-black/25" />

        <div className="absolute inset-x-6 bottom-5 pr-10">
          <div className="flex flex-wrap items-center gap-2">
            <DialogTitle className="font-display text-2xl font-extrabold tracking-tight text-white drop-shadow-sm sm:text-3xl">
              {game.name}
            </DialogTitle>
            {!isLinkedToRawg && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/25 px-2.5 py-0.5 text-[11px] font-bold text-amber-200 ring-1 ring-inset ring-amber-400/40 backdrop-blur-md">
                <Unlink className="size-3" />
                Unlinked from RAWG
              </span>
            )}
          </div>
          <DialogDescription className="sr-only">
            Details, RAWG link status, store ownership, and personal notes for{" "}
            {game.name}.
          </DialogDescription>

          <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs font-semibold text-white/95">
            {formatReleaseYear(game.released) && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-black/55 px-2.5 py-1 font-mono backdrop-blur-md">
                <Calendar className="size-3 text-white/75" />
                {formatReleaseYear(game.released)}
              </span>
            )}
            {game.rating !== undefined && game.rating > 0 && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-black/55 px-2.5 py-1 font-mono backdrop-blur-md">
                <Star className="size-3.5 fill-amber-400 text-amber-400" />
                {game.rating.toFixed(1)} RAWG
              </span>
            )}
            {game.metacritic !== undefined && (
              <span
                className={cn(
                  "rounded-lg px-2.5 py-1 font-mono font-bold backdrop-blur-md",
                  getMetacriticClass(game.metacritic),
                )}
              >
                Metacritic {game.metacritic}
              </span>
            )}
            {formatPlaytime(game.playtimeMinutes) && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-black/55 px-2.5 py-1 font-mono backdrop-blur-md">
                <Clock className="size-3 text-sky-300" />
                {formatPlaytime(game.playtimeMinutes)} played
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Scrollable Content */}
      <div className="flex-1 overflow-y-auto px-6 pb-6 pt-4">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.45fr_1fr]">
          {/* Left column: About, taxonomy, metadata, RAWG link, linked store copies */}
          <div className="space-y-6">
            {game.description ? (
              <section>
                <h2 className="mb-2 text-[11px] font-bold uppercase tracking-[0.08em] text-ink-muted">
                  About
                </h2>
                <p className="whitespace-pre-line text-sm leading-relaxed text-ink-secondary">
                  {game.description}
                </p>
              </section>
            ) : (
              !isLinkedToRawg && (
                <section className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs leading-relaxed text-ink-secondary">
                  <p className="font-semibold text-ink">
                    This game is not linked to a RAWG entry.
                  </p>
                  <p className="mt-1">
                    Link it to the right RAWG title below, fetch metadata from
                    your connected store, or edit its details manually.
                  </p>
                </section>
              )
            )}

            {game.platforms.length > 0 && (
              <section>
                <h3 className="mb-2 text-[11px] font-bold uppercase tracking-[0.08em] text-ink-muted">
                  Platforms
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {game.platforms.map((platform) => (
                    <Badge key={platform} tone="primary">
                      {platform}
                    </Badge>
                  ))}
                </div>
              </section>
            )}

            {game.genres.length > 0 && (
              <section>
                <h3 className="mb-2 text-[11px] font-bold uppercase tracking-[0.08em] text-ink-muted">
                  Genres
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {game.genres.map((genre) => (
                    <Badge key={genre} tone="neutral">
                      {genre}
                    </Badge>
                  ))}
                </div>
              </section>
            )}

            {game.tags.length > 0 && (
              <section>
                <h3 className="mb-2 text-[11px] font-bold uppercase tracking-[0.08em] text-ink-muted">
                  Tags
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {visibleTags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-lg border border-border-subtle bg-surface-subtle/70 px-2 py-0.5 text-xs text-ink-secondary"
                    >
                      {tag}
                    </span>
                  ))}
                  {game.tags.length > 14 && (
                    <button
                      type="button"
                      onClick={() => setShowAllTags((v) => !v)}
                      className="rounded-lg px-2 py-0.5 text-xs font-semibold text-primary hover:underline"
                    >
                      {showAllTags
                        ? "Show less"
                        : `+${game.tags.length - 14} more`}
                    </button>
                  )}
                </div>
              </section>
            )}

            {/* Metadata + RAWG Link Management */}
            <section className="space-y-4 rounded-2xl border border-border-subtle bg-surface-subtle/50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-[11px] font-bold uppercase tracking-[0.08em] text-ink-muted">
                    Game Metadata
                  </h3>
                  {isLinkedToRawg ? (
                    <Badge
                      tone={
                        game.rawgLinkState === "manual" ? "primary" : "neutral"
                      }
                    >
                      RAWG #{game.rawgId}
                      {game.rawgLinkState === "manual" ? " · Manual" : ""}
                    </Badge>
                  ) : (
                    <Badge tone="warning">Unlinked</Badge>
                  )}
                  {game.linkConfirmed ? (
                    <Badge tone="success">
                      <CheckCircle2 className="size-3" />
                      Confirmed
                    </Badge>
                  ) : (
                    <Badge tone="warning">
                      <ShieldAlert className="size-3" />
                      Unconfirmed
                    </Badge>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {!game.linkConfirmed ? (
                    <button
                      type="button"
                      disabled={isUpdatingConfirmation}
                      onClick={() => void handleToggleLinkConfirmed(true)}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-500/35 transition-colors hover:bg-emerald-500/25 disabled:opacity-50 [html[data-theme='dark']_&]:text-emerald-300"
                    >
                      <CheckCircle2 className="size-3" />
                      {isUpdatingConfirmation
                        ? "Approving..."
                        : isLinkedToRawg
                          ? "Approve link"
                          : "Approve"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isUpdatingConfirmation}
                      onClick={() => void handleToggleLinkConfirmed(false)}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink disabled:opacity-50"
                    >
                      {isUpdatingConfirmation ? "Updating..." : "Unconfirm"}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowRelinkDialog(true)}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-primary-soft-ink transition-colors hover:bg-primary-soft"
                  >
                    <Link2 className="size-3" />
                    {isLinkedToRawg ? "Change RAWG" : "Link RAWG"}
                  </button>

                  {isLinkedToRawg && (
                    <>
                      <button
                        type="button"
                        disabled={isRefreshing}
                        onClick={() => void handleRefreshMetadata()}
                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-ink-secondary transition-colors hover:bg-surface-muted hover:text-ink disabled:opacity-50"
                      >
                        <RefreshCw
                          className={cn(
                            "size-3",
                            isRefreshing && "animate-spin",
                          )}
                        />
                        {isRefreshing ? "Refreshing..." : "Refresh"}
                      </button>

                      {!confirmUnlink ? (
                        <button
                          type="button"
                          onClick={() => setConfirmUnlink(true)}
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-ink-secondary transition-colors hover:bg-amber-500/15 hover:text-amber-500"
                        >
                          <Unlink className="size-3" />
                          Unlink
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-lg bg-amber-500/15 px-2 py-0.5 text-xs">
                          <button
                            type="button"
                            disabled={isUnlinking}
                            onClick={() => void handleUnlinkRawg()}
                            className="font-bold text-amber-500 hover:underline disabled:opacity-50"
                          >
                            {isUnlinking ? "Unlinking..." : "Confirm unlink"}
                          </button>
                          <span className="text-ink-muted">·</span>
                          <button
                            type="button"
                            onClick={() => setConfirmUnlink(false)}
                            className="text-ink-muted hover:text-ink"
                          >
                            Cancel
                          </button>
                        </span>
                      )}
                    </>
                  )}

                  {!isLinkedToRawg && hasFetchableStore && (
                    <button
                      type="button"
                      disabled={isRefreshingStore}
                      onClick={() => void handleRefreshStoreMetadata()}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-ink-secondary transition-colors hover:bg-surface-muted hover:text-ink disabled:opacity-50"
                    >
                      <Download
                        className={cn(
                          "size-3",
                          isRefreshingStore && "animate-bounce",
                        )}
                      />
                      {isRefreshingStore ? "Fetching..." : "Fetch store info"}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowEditMetadata((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-ink-secondary transition-colors hover:bg-surface-muted hover:text-ink"
                  >
                    <Pencil className="size-3" />
                    {showEditMetadata ? "Close editor" : "Edit info"}
                  </button>
                </div>
              </div>

              {!game.linkConfirmed &&
                isLinkedToRawg &&
                game.rawgName &&
                game.storeItems.length > 0 && (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-ink-secondary">
                    <span className="font-semibold text-ink">
                      Pending review:
                    </span>{" "}
                    Store title{" "}
                    <span className="font-semibold text-ink">
                      &ldquo;
                      {game.storeItems.map((i) => i.storeTitle).join(" / ")}
                      &rdquo;
                    </span>{" "}
                    matched RAWG{" "}
                    <span className="font-semibold text-ink">
                      &ldquo;{game.rawgName}&rdquo;
                    </span>
                    .
                  </div>
                )}

              {showEditMetadata && (
                <div className="space-y-3 rounded-xl border border-border-strong/75 bg-surface p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-ink">
                      {isLinkedToRawg
                        ? "Custom Metadata Overrides"
                        : "Custom Game Details"}
                    </span>
                    {game.customMetadata && (
                      <button
                        type="button"
                        disabled={isSavingMetadata}
                        onClick={() => void handleResetCustomMetadata()}
                        className="text-[11px] font-semibold text-ink-muted hover:text-ink"
                      >
                        Reset overrides
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <label className="block space-y-1">
                      <span className="text-[11px] font-semibold text-ink-muted">
                        Title
                      </span>
                      <input
                        type="text"
                        value={customName}
                        onChange={(e) => setCustomName(e.target.value)}
                        placeholder={game.rawgName ?? game.name}
                        className="input-field text-xs"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] font-semibold text-ink-muted">
                        Release Date (YYYY-MM-DD)
                      </span>
                      <input
                        type="text"
                        value={customReleased}
                        onChange={(e) => setCustomReleased(e.target.value)}
                        placeholder="e.g. 2024-05-16"
                        className="input-field font-mono text-xs"
                      />
                    </label>
                    <label className="block space-y-1 sm:col-span-2">
                      <span className="text-[11px] font-semibold text-ink-muted">
                        Cover Image URL
                      </span>
                      <input
                        type="url"
                        value={customImage}
                        onChange={(e) => setCustomImage(e.target.value)}
                        placeholder="https://..."
                        className="input-field text-xs"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] font-semibold text-ink-muted">
                        Genres (comma-separated)
                      </span>
                      <input
                        type="text"
                        value={customGenres}
                        onChange={(e) => setCustomGenres(e.target.value)}
                        placeholder="RPG, Indie"
                        className="input-field text-xs"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] font-semibold text-ink-muted">
                        Platforms (comma-separated)
                      </span>
                      <input
                        type="text"
                        value={customPlatforms}
                        onChange={(e) => setCustomPlatforms(e.target.value)}
                        placeholder="PC, Steam Deck"
                        className="input-field text-xs"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] font-semibold text-ink-muted">
                        Developers (comma-separated)
                      </span>
                      <input
                        type="text"
                        value={customDevelopers}
                        onChange={(e) => setCustomDevelopers(e.target.value)}
                        placeholder="Studio Name"
                        className="input-field text-xs"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] font-semibold text-ink-muted">
                        Publishers (comma-separated)
                      </span>
                      <input
                        type="text"
                        value={customPublishers}
                        onChange={(e) => setCustomPublishers(e.target.value)}
                        placeholder="Publisher Name"
                        className="input-field text-xs"
                      />
                    </label>
                    <label className="block space-y-1 sm:col-span-2">
                      <span className="text-[11px] font-semibold text-ink-muted">
                        Website
                      </span>
                      <input
                        type="url"
                        value={customWebsite}
                        onChange={(e) => setCustomWebsite(e.target.value)}
                        placeholder="https://..."
                        className="input-field text-xs"
                      />
                    </label>
                    <label className="block space-y-1 sm:col-span-2">
                      <span className="text-[11px] font-semibold text-ink-muted">
                        Description
                      </span>
                      <textarea
                        value={customDescription}
                        onChange={(e) => setCustomDescription(e.target.value)}
                        rows={3}
                        placeholder="Short game summary..."
                        className="input-field resize-y text-xs leading-relaxed"
                      />
                    </label>
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setShowEditMetadata(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={isSavingMetadata}
                      onClick={() => void handleSaveCustomMetadata()}
                    >
                      <Save className="size-3.5" />
                      {isSavingMetadata ? "Saving..." : "Save details"}
                    </Button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 text-sm">
                {formatDate(game.released) && (
                  <DetailRow
                    label="Released"
                    value={formatDate(game.released)!}
                  />
                )}
                {game.developers.length > 0 && (
                  <DetailRow
                    label="Developer"
                    value={game.developers.join(", ")}
                  />
                )}
                {game.publishers.length > 0 && (
                  <DetailRow
                    label="Publisher"
                    value={game.publishers.join(", ")}
                  />
                )}
                {game.esrbRating && (
                  <DetailRow label="ESRB Rating" value={game.esrbRating} />
                )}
                {game.playtime !== undefined && game.playtime > 0 && (
                  <DetailRow
                    label="Avg. Completion"
                    value={`${game.playtime} hours`}
                  />
                )}
                {formatDate(game.userAddedAt) && (
                  <DetailRow
                    label="Added to Library"
                    value={formatDate(game.userAddedAt)!}
                  />
                )}
              </div>

              {game.website && (
                <a
                  href={game.website}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-xl border border-border-strong bg-surface-elevated px-3 text-xs font-semibold text-ink transition-colors hover:bg-surface-muted"
                >
                  <ExternalLink className="size-3.5" />
                  Visit official website
                </a>
              )}
            </section>

            {/* Linked Store Copies (shows exact store titles & allows splitting merged entries) */}
            {game.storeItems.length > 0 && (
              <section className="space-y-2.5 rounded-2xl border border-border-subtle bg-surface-subtle/50 p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-[11px] font-bold uppercase tracking-[0.08em] text-ink-muted">
                    Synced Store Copies ({game.storeItems.length})
                  </h3>
                  <span className="text-[11px] text-ink-muted">
                    Preserved across re-syncs
                  </span>
                </div>
                <div className="divide-y divide-border-subtle/70 rounded-xl border border-border-subtle bg-surface">
                  {game.storeItems.map((item) => (
                    <div
                      key={item._id}
                      className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={cn(
                              "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold",
                              STORE_META[item.store].badgeClass,
                            )}
                          >
                            {STORE_META[item.store].shortLabel}
                          </span>
                          <span className="truncate font-semibold text-ink">
                            {item.storeTitle}
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[10px] text-ink-muted">
                          <span>ID: {item.externalId}</span>
                          {formatPlaytime(item.playtimeMinutes) && (
                            <span>
                              · {formatPlaytime(item.playtimeMinutes)}
                            </span>
                          )}
                        </div>
                      </div>

                      {canSplitStoreItems && (
                        <button
                          type="button"
                          disabled={splittingItemId === item._id}
                          onClick={() =>
                            void handleSplitStoreItem(item._id, item.storeTitle)
                          }
                          title="Split this store copy into its own separate entry"
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border-subtle px-2 py-1 text-[11px] font-semibold text-ink-secondary transition-colors hover:bg-surface-muted hover:text-ink disabled:opacity-50"
                        >
                          <Scissors className="size-3" />
                          {splittingItemId === item._id
                            ? "Splitting..."
                            : "Split"}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>

          {/* Right column: Heroic Launcher + My Collection Inspector + Merge/Remove */}
          <div className="space-y-4">
            {heroicTargets.length > 0 && (
              <div className="space-y-2 rounded-2xl border border-primary/30 bg-primary-soft/35 p-3.5">
                <HeroicLaunchButton
                  targets={heroicTargets}
                  mode="full"
                  variant="primary"
                  align="end"
                  className="w-full"
                />
                {missingHeroicStores.length > 0 && (
                  <p className="text-[11px] leading-relaxed text-ink-secondary">
                    Re-sync{" "}
                    {missingHeroicStores
                      .map((s) => STORE_META[s].label)
                      .join(" & ")}{" "}
                    or{" "}
                    <button
                      type="button"
                      onClick={() => setShowHeroicIds(true)}
                      className="font-semibold text-primary hover:underline"
                    >
                      set its Heroic ID
                    </button>{" "}
                    to launch from all owned stores.
                  </p>
                )}
              </div>
            )}

            {heroicTargets.length === 0 && hasHeroicStore && (
              <div className="flex items-center justify-between gap-2 rounded-2xl border border-border-subtle bg-surface-subtle/50 px-3.5 py-2.5 text-xs text-ink-secondary">
                <span>
                  Re-sync{" "}
                  {missingHeroicStores
                    .map((s) => STORE_META[s].shortLabel)
                    .join(" / ")}{" "}
                  to launch in Heroic.
                </span>
                <button
                  type="button"
                  onClick={() => setShowHeroicIds(true)}
                  className="shrink-0 font-semibold text-primary hover:underline"
                >
                  Set ID
                </button>
              </div>
            )}

            <div className="space-y-5 rounded-2xl border border-border-strong/70 bg-surface-subtle/60 p-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-bold text-ink">
                  My Collection
                </h3>
                {isDirty && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-400">
                    <span className="size-1.5 rounded-full bg-amber-400" />
                    Unsaved
                  </span>
                )}
              </div>

              {/* Tactile Play Status Pill Picker */}
              <div className="space-y-2">
                <span className="block text-[11px] font-bold uppercase tracking-[0.07em] text-ink-muted">
                  Play Status
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {GAME_STATUSES.map((s) => {
                    const active = status === s;
                    const meta = STATUS_META[s];
                    return (
                      <button
                        key={s}
                        type="button"
                        onClick={() => {
                          setStatus(active ? null : s);
                          setIsDirty(true);
                        }}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-all",
                          active
                            ? "border-primary bg-primary text-white shadow-xs"
                            : "border-border-strong/75 bg-surface text-ink-secondary hover:bg-surface-muted hover:text-ink",
                        )}
                      >
                        <span
                          className={cn(
                            "size-1.5 rounded-full",
                            active ? "bg-white" : meta.dotClass,
                          )}
                        />
                        {meta.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Personal 5-Star Rating */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-[0.07em] text-ink-muted">
                    My Rating
                  </span>
                  {userRating !== null && (
                    <button
                      type="button"
                      onClick={() => {
                        setUserRating(null);
                        setIsDirty(true);
                      }}
                      className="text-[11px] font-medium text-ink-muted hover:text-ink"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <div
                  className="flex items-center gap-1"
                  onMouseLeave={() => setHoveredStar(null)}
                >
                  {[1, 2, 3, 4, 5].map((star) => {
                    const active = displayedRating >= star;
                    return (
                      <button
                        key={star}
                        type="button"
                        aria-label={`Rate ${star} out of 5`}
                        onMouseEnter={() => setHoveredStar(star)}
                        onClick={() => {
                          setUserRating(userRating === star ? null : star);
                          setIsDirty(true);
                        }}
                        className="rounded-lg p-1.5 transition-transform hover:scale-110 hover:bg-surface-muted"
                      >
                        <Star
                          className={cn(
                            "size-5 transition-colors",
                            active
                              ? "fill-amber-400 text-amber-400"
                              : "text-border-strong",
                          )}
                        />
                      </button>
                    );
                  })}
                  {userRating !== null && (
                    <span className="ml-2 font-mono text-xs font-bold text-ink">
                      {userRating}/5
                    </span>
                  )}
                </div>
              </div>

              {/* Owned On Storefronts */}
              <div className="space-y-2">
                <span className="block text-[11px] font-bold uppercase tracking-[0.07em] text-ink-muted">
                  Owned On
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {STORE_IDS.map((storeId) => {
                    const active = stores.includes(storeId);
                    return (
                      <button
                        key={storeId}
                        type="button"
                        onClick={() => toggleStore(storeId)}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-all",
                          active
                            ? "border-primary bg-primary text-white shadow-xs"
                            : "border-border-strong/75 bg-surface text-ink-secondary hover:bg-surface-muted hover:text-ink",
                        )}
                      >
                        {active ? (
                          <Check className="size-3 stroke-[3]" />
                        ) : (
                          <span
                            className={cn(
                              "size-1.5 rounded-full",
                              STORE_META[storeId].dotClass,
                            )}
                          />
                        )}
                        {STORE_META[storeId].shortLabel}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Heroic Launcher IDs (collapsible, shown only for Epic/GOG games) */}
              {hasHeroicStore && (
                <div className="rounded-xl border border-border-subtle/80 bg-surface/60">
                  <button
                    type="button"
                    onClick={() => setShowHeroicIds((v) => !v)}
                    aria-expanded={showHeroicIds}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-semibold text-ink-secondary transition-colors hover:text-ink"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Wrench className="size-3.5 text-ink-muted" />
                      Heroic Launcher IDs
                    </span>
                    <ChevronDown
                      className={cn(
                        "size-3.5 text-ink-muted transition-transform",
                        showHeroicIds && "rotate-180",
                      )}
                    />
                  </button>
                  {showHeroicIds && (
                    <div className="space-y-2.5 border-t border-border-subtle/70 px-3 pb-3 pt-2.5">
                      {stores.includes("epic") && (
                        <label className="block space-y-1">
                          <span className="block text-[11px] font-semibold text-ink-muted">
                            Epic App Name (Legendary)
                          </span>
                          <input
                            type="text"
                            value={epicAppName}
                            onChange={(e) => {
                              setEpicAppName(e.target.value);
                              setIsDirty(true);
                            }}
                            placeholder="e.g. Calluna or 028263f54a874e35..."
                            className="input-field font-mono text-xs"
                          />
                        </label>
                      )}
                      {stores.includes("gog") && (
                        <label className="block space-y-1">
                          <span className="block text-[11px] font-semibold text-ink-muted">
                            GOG Product ID
                          </span>
                          <input
                            type="text"
                            value={gogId}
                            onChange={(e) => {
                              setGogId(e.target.value);
                              setIsDirty(true);
                            }}
                            placeholder="e.g. 1207664663"
                            className="input-field font-mono text-xs"
                          />
                        </label>
                      )}
                      <p className="text-[11px] leading-relaxed text-ink-muted">
                        Filled automatically when syncing linked Epic or GOG
                        accounts.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* Personal Notes */}
              <label className="block space-y-2">
                <span className="block text-[11px] font-bold uppercase tracking-[0.07em] text-ink-muted">
                  Personal Notes
                </span>
                <textarea
                  value={notes}
                  onChange={(e) => {
                    setNotes(e.target.value);
                    setIsDirty(true);
                  }}
                  rows={4}
                  placeholder="Thoughts, mods, playthrough goals, or DLC reminders..."
                  className="input-field resize-y text-xs leading-relaxed"
                />
              </label>

              <Button
                variant="primary"
                className="w-full"
                disabled={!isDirty || isSaving}
                onClick={() => void handleSave()}
              >
                <Save className="size-4" />
                {isSaving ? "Saving..." : "Save changes"}
              </Button>
            </div>

            {/* Merge duplicate rows */}
            <Button
              variant="secondary"
              className="w-full"
              onClick={() => onRequestMerge(game._id)}
            >
              <GitMerge className="size-4" />
              Merge with another game...
            </Button>

            {/* Danger Zone */}
            {!confirmRemove ? (
              <Button
                variant="ghost"
                className="w-full text-danger hover:bg-danger-soft hover:text-danger"
                onClick={() => setConfirmRemove(true)}
              >
                <Trash2 className="size-4" />
                Remove from collection
              </Button>
            ) : (
              <div className="rounded-2xl border border-danger/35 bg-danger-soft/70 p-4 text-center">
                <p className="text-xs font-semibold text-danger">
                  Remove &ldquo;{game.name}&rdquo; from your library?
                </p>
                <div className="mt-3 flex gap-2">
                  <Button
                    variant="danger"
                    size="sm"
                    className="flex-1"
                    onClick={() => void handleRemove()}
                  >
                    Yes, remove
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="flex-1"
                    onClick={() => setConfirmRemove(false)}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <RelinkRawgDialog
        open={showRelinkDialog}
        onOpenChange={setShowRelinkDialog}
        userGameId={game._id}
        currentName={relinkInitialQuery}
        currentRawgId={game.rawgId}
        onLinked={(targetUserGameId, merged) => {
          if (merged && targetUserGameId !== game._id) {
            onSelectUserGame(targetUserGameId);
          }
        }}
      />
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] font-medium text-ink-muted">{label}</div>
      <div className="mt-0.5 truncate font-semibold text-ink" title={value}>
        {value}
      </div>
    </div>
  );
}
