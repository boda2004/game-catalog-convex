import { useAction, useMutation, useQuery } from "convex/react";
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Link2,
  Loader2,
  RefreshCw,
  Unlink,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import {
  LINKABLE_STORES,
  STORE_META,
  type LinkableStoreId,
} from "@/lib/catalog";
import { cn } from "@/lib/utils";

const GOG_AUTH_URL =
  "https://auth.gog.com/auth?client_id=46899977096215655&redirect_uri=https%3A%2F%2Fembed.gog.com%2Fon_login_success%3Forigin%3Dclient&response_type=code&layout=client2";

const EPIC_AUTH_URL =
  "https://www.epicgames.com/id/login?redirectUrl=https%3A%2F%2Fwww.epicgames.com%2Fid%2Fapi%2Fredirect%3FclientId%3D34a02cf8f4414e29b15921876da36f9a%26responseType%3Dcode";

const STORE_DESCRIPTIONS: Record<LinkableStoreId, string> = {
  steam:
    "Connect via Steam OpenID to sync owned games & playtime. Requires Game Details privacy set to Public during sync.",
  gog: "Connect via GOG OAuth to keep your DRM-free library synced with one click.",
  epic: "Connect via Epic Games OAuth to sync purchased & claimed free games with one click.",
};

function formatSyncTime(timestamp?: number): string {
  if (!timestamp) return "Never synced";
  const diffMs = Date.now() - timestamp;
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return "Synced just now";
  if (diffMin < 60) return `Synced ${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `Synced ${diffHours}h ago`;
  return `Synced ${new Date(timestamp).toLocaleDateString()}`;
}

export function LinkedStoresSection({
  onJobStarted,
}: {
  onJobStarted?: (jobId: Id<"importJobs">) => void;
}) {
  const linkedStores = useQuery(api.linkedStores.listLinkedStores);
  const importJobs = useQuery(api.imports.listImportJobs);

  const beginSteamLink = useMutation(api.linkedStores.beginSteamLink);
  const linkGogAccount = useAction(api.linkedStores.linkGogAccount);
  const linkEpicAccount = useAction(api.linkedStores.linkEpicAccount);
  const unlinkStoreAccount = useMutation(api.linkedStores.unlinkStoreAccount);
  const syncLinkedStore = useAction(api.linkedStores.syncLinkedStore);
  const syncAllLinkedStores = useAction(api.linkedStores.syncAllLinkedStores);

  const [expandedConnect, setExpandedConnect] =
    useState<LinkableStoreId | null>(null);
  const [gogInput, setGogInput] = useState("");
  const [epicInput, setEpicInput] = useState("");
  const [connectingStore, setConnectingStore] =
    useState<LinkableStoreId | null>(null);
  const [syncingStore, setSyncingStore] = useState<
    LinkableStoreId | "all" | null
  >(null);
  const [unlinkingStore, setUnlinkingStore] = useState<LinkableStoreId | null>(
    null,
  );

  const linkedByStore = useMemo(() => {
    const map = new Map<
      LinkableStoreId,
      NonNullable<typeof linkedStores>[number]
    >();
    for (const item of linkedStores ?? []) {
      map.set(item.store, item);
    }
    return map;
  }, [linkedStores]);

  const runningJobByStore = useMemo(() => {
    const map = new Map<
      LinkableStoreId,
      NonNullable<typeof importJobs>[number]
    >();
    for (const job of importJobs ?? []) {
      if (
        job.status === "running" &&
        (job.type === "steam" || job.type === "gog" || job.type === "epic") &&
        !map.has(job.type)
      ) {
        map.set(job.type, job);
      }
    }
    return map;
  }, [importJobs]);

  const handleConnectSteam = async () => {
    setConnectingStore("steam");
    try {
      const basePath = import.meta.env.BASE_URL || "/";
      const returnUrl = new URL(basePath, window.location.origin).toString();
      const { authUrl } = await beginSteamLink({
        returnOrigin: returnUrl,
      });
      window.location.href = authUrl;
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to start Steam link",
      );
      setConnectingStore(null);
    }
  };

  const handleLinkGog = async () => {
    if (!gogInput.trim()) return;
    setConnectingStore("gog");
    try {
      const res = await linkGogAccount({ codeOrUrl: gogInput });
      toast.success(
        `Linked GOG account${res.displayName ? ` (${res.displayName})` : ""}.`,
      );
      setGogInput("");
      setExpandedConnect(null);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to link GOG account",
      );
    } finally {
      setConnectingStore(null);
    }
  };

  const handleLinkEpic = async () => {
    if (!epicInput.trim()) return;
    setConnectingStore("epic");
    try {
      const res = await linkEpicAccount({ codeOrJson: epicInput });
      toast.success(
        `Linked Epic Games account${res.displayName ? ` (${res.displayName})` : ""}.`,
      );
      setEpicInput("");
      setExpandedConnect(null);
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Failed to link Epic Games account",
      );
    } finally {
      setConnectingStore(null);
    }
  };

  const handleUnlink = async (store: LinkableStoreId) => {
    setUnlinkingStore(store);
    try {
      await unlinkStoreAccount({ store });
      toast.success(`Disconnected ${STORE_META[store].label}.`);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to disconnect store",
      );
    } finally {
      setUnlinkingStore(null);
    }
  };

  const handleSyncStore = async (store: LinkableStoreId) => {
    setSyncingStore(store);
    try {
      const { jobId, total } = await syncLinkedStore({ store });
      if (total === 0) {
        toast.info(
          store === "steam"
            ? "No games returned from Steam. Make sure your Steam Game Details privacy is set to Public."
            : `No games found on your ${STORE_META[store].label} account.`,
        );
      } else {
        toast.success(
          `Queued ${total} ${STORE_META[store].label} games for background sync.`,
        );
      }
      onJobStarted?.(jobId);
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : `Failed to sync ${STORE_META[store].label}`,
      );
    } finally {
      setSyncingStore(null);
    }
  };

  const handleSyncAll = async () => {
    setSyncingStore("all");
    try {
      const results = await syncAllLinkedStores({});
      const started = results.filter((r) => !r.error);
      const failed = results.filter((r) => r.error);
      const totalGames = started.reduce((acc, r) => acc + (r.total ?? 0), 0);

      if (started.length > 0) {
        toast.success(
          `Started syncing ${started.length} ${started.length === 1 ? "store" : "stores"} (${totalGames} titles queued).`,
        );
      }
      for (const fail of failed) {
        toast.error(`${STORE_META[fail.store].label}: ${fail.error}`);
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to sync linked stores",
      );
    } finally {
      setSyncingStore(null);
    }
  };

  if (linkedStores === undefined) {
    return (
      <div className="flex justify-center py-10">
        <Spinner label="Loading linked stores" />
      </div>
    );
  }

  const linkedCount = linkedStores.length;

  return (
    <div className="space-y-3.5">
      {linkedCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-primary/25 bg-primary-soft/45 px-4 py-3">
          <div>
            <p className="text-sm font-semibold text-ink">
              {linkedCount} of {LINKABLE_STORES.length} stores connected
            </p>
            <p className="text-xs text-ink-secondary">
              Pull newly added games across all linked profiles in one click.
            </p>
          </div>
          <Button
            variant="primary"
            size="sm"
            disabled={syncingStore !== null}
            onClick={() => void handleSyncAll()}
          >
            {syncingStore === "all" ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <RefreshCw className="size-3.5" />
            )}
            Sync all linked
          </Button>
        </div>
      )}

      <div className="space-y-3">
        {LINKABLE_STORES.map((store) => {
          const meta = STORE_META[store];
          const account = linkedByStore.get(store);
          const runningJob = runningJobByStore.get(store);
          const isSyncing =
            syncingStore === store ||
            syncingStore === "all" ||
            Boolean(runningJob);
          const isExpanded = expandedConnect === store;

          return (
            <div
              key={store}
              className="rounded-2xl border border-border-subtle bg-surface-subtle/50 p-4 transition-colors"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  {account?.avatarUrl ? (
                    <img
                      src={account.avatarUrl}
                      alt={account.displayName ?? meta.label}
                      className="size-10 shrink-0 rounded-xl object-cover ring-1 ring-border-subtle"
                    />
                  ) : (
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-surface-elevated ring-1 ring-inset ring-border-subtle">
                      <span
                        className={cn("size-2.5 rounded-full", meta.dotClass)}
                      />
                    </div>
                  )}

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-display text-sm font-bold text-ink">
                        {meta.label}
                      </span>
                      {account ? (
                        <Badge tone="success">
                          <CheckCircle2 className="size-3" />
                          Connected
                        </Badge>
                      ) : (
                        <Badge tone="neutral">Not connected</Badge>
                      )}
                    </div>

                    {account ? (
                      <div className="mt-1 space-y-0.5 text-xs text-ink-secondary">
                        <p className="truncate font-medium text-ink">
                          {account.displayName || account.externalUserId}
                          {account.displayName && (
                            <span className="ml-1.5 font-mono text-[11px] text-ink-muted">
                              ({account.externalUserId})
                            </span>
                          )}
                        </p>
                        <p className="text-[11px] text-ink-muted">
                          {formatSyncTime(account.lastSyncedAt)}
                        </p>
                      </div>
                    ) : (
                      <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                        {STORE_DESCRIPTIONS[store]}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {account ? (
                    <>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={isSyncing || unlinkingStore === store}
                        onClick={() => void handleSyncStore(store)}
                      >
                        {isSyncing ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="size-3.5" />
                        )}
                        {runningJob
                          ? `${runningJob.completed}/${runningJob.total}`
                          : "Sync"}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Disconnect ${meta.label}`}
                        disabled={unlinkingStore === store || isSyncing}
                        onClick={() => void handleUnlink(store)}
                      >
                        {unlinkingStore === store ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Unlink className="size-3.5 text-ink-muted hover:text-danger" />
                        )}
                      </Button>
                    </>
                  ) : store === "steam" ? (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={connectingStore !== null}
                      onClick={() => void handleConnectSteam()}
                    >
                      {connectingStore === "steam" ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Link2 className="size-3.5" />
                      )}
                      Connect Steam
                    </Button>
                  ) : (
                    <Button
                      variant={isExpanded ? "secondary" : "primary"}
                      size="sm"
                      disabled={connectingStore !== null}
                      onClick={() =>
                        setExpandedConnect(isExpanded ? null : store)
                      }
                    >
                      <Link2 className="size-3.5" />
                      {isExpanded ? "Close" : `Connect ${meta.shortLabel}`}
                    </Button>
                  )}
                </div>
              </div>

              {runningJob && runningJob.total > 0 && (
                <div className="mt-3 space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-ink-secondary">
                    <span>Syncing library in background...</span>
                    <span className="font-mono">
                      {Math.round(
                        (runningJob.completed / runningJob.total) * 100,
                      )}
                      %
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-surface-muted">
                    <div
                      className="h-full rounded-full bg-primary transition-all duration-300"
                      style={{
                        width: `${Math.round((runningJob.completed / runningJob.total) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              {account?.lastSyncError && !runningJob && (
                <div className="mt-3 flex items-start gap-2 rounded-xl border border-danger/30 bg-danger-soft/70 px-3 py-2 text-xs text-danger">
                  <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                  <span>{account.lastSyncError}</span>
                </div>
              )}

              {!account && isExpanded && store === "gog" && (
                <form
                  className="mt-3.5 space-y-3 border-t border-border-subtle/70 pt-3.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleLinkGog();
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-secondary">
                    <span>
                      1. Sign into GOG in a new tab, then copy the final blank
                      page URL containing <code className="font-mono">code=</code>.
                    </span>
                    <a
                      href={GOG_AUTH_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-border-strong bg-surface px-2.5 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-primary/50 hover:text-primary"
                    >
                      Open GOG Login
                      <ExternalLink className="size-3" />
                    </a>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={gogInput}
                      onChange={(e) => setGogInput(e.target.value)}
                      placeholder="https://embed.gog.com/on_login_success?origin=client&code=..."
                      className="input-field flex-1 text-xs"
                      required
                    />
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      disabled={
                        connectingStore === "gog" || !gogInput.trim()
                      }
                    >
                      {connectingStore === "gog" ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        "Link"
                      )}
                    </Button>
                  </div>
                </form>
              )}

              {!account && isExpanded && store === "epic" && (
                <form
                  className="mt-3.5 space-y-3 border-t border-border-subtle/70 pt-3.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleLinkEpic();
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-secondary">
                    <span>
                      1. Sign into Epic Games in a new tab, then copy the JSON
                      or <code className="font-mono">authorizationCode</code>{" "}
                      value shown.
                    </span>
                    <a
                      href={EPIC_AUTH_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-border-strong bg-surface px-2.5 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-primary/50 hover:text-primary"
                    >
                      Open Epic Login
                      <ExternalLink className="size-3" />
                    </a>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={epicInput}
                      onChange={(e) => setEpicInput(e.target.value)}
                      placeholder='Paste JSON or authorizationCode (e.g. "a1b2c3d4...")'
                      className="input-field flex-1 text-xs"
                      required
                    />
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      disabled={
                        connectingStore === "epic" || !epicInput.trim()
                      }
                    >
                      {connectingStore === "epic" ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        "Link"
                      )}
                    </Button>
                  </div>
                </form>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
