import { Loader2, RefreshCw } from "lucide-react";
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
import { STORE_META, type LinkableStoreId } from "@/lib/catalog";
import { cn } from "@/lib/utils";

export interface SyncLinkedStoreSummary {
  store: LinkableStoreId;
  displayName?: string;
  externalUserId: string;
}

export interface SyncLinkedStoresConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  linkedStores: SyncLinkedStoreSummary[];
  isSyncing?: boolean;
  onConfirm: () => void;
}

export function SyncLinkedStoresConfirmDialog({
  open,
  onOpenChange,
  linkedStores,
  isSyncing = false,
  onConfirm,
}: SyncLinkedStoresConfirmDialogProps) {
  const storeCount = linkedStores.length;
  const storeWord = storeCount === 1 ? "store" : "stores";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary ring-1 ring-inset ring-primary/30">
              <RefreshCw className="size-5" />
            </div>
            <div>
              <DialogTitle className="font-display text-lg font-bold text-ink">
                Sync linked stores?
              </DialogTitle>
              <DialogDescription className="text-xs text-ink-secondary">
                Fetch your latest games from {storeCount} connected {storeWord}.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <DialogBody className="space-y-3">
          {storeCount > 0 && (
            <ul className="space-y-1.5">
              {linkedStores.map((item) => {
                const meta = STORE_META[item.store];
                return (
                  <li
                    key={item.store}
                    className="flex items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface-subtle/60 px-3 py-2 text-sm"
                  >
                    <span className="flex min-w-0 items-center gap-2.5 font-semibold text-ink">
                      <span
                        className={cn(
                          "size-2 shrink-0 rounded-full",
                          meta.dotClass,
                        )}
                      />
                      <span className="truncate">{meta.label}</span>
                    </span>
                    <span className="truncate text-xs text-ink-muted">
                      {item.displayName || item.externalUserId}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}

          <p className="text-xs leading-relaxed text-ink-secondary">
            New titles will be queued and imported in background chunks. You can
            track progress anytime in Import History.
          </p>
        </DialogBody>

        <DialogFooter>
          <Button
            variant="secondary"
            onClick={() => onOpenChange(false)}
            disabled={isSyncing}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={isSyncing || storeCount === 0}
            onClick={onConfirm}
          >
            {isSyncing ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <RefreshCw className="size-4" />
            )}
            <span>
              Sync {storeCount} {storeWord}
            </span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
