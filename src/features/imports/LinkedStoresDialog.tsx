import { useQuery } from "convex/react";
import { ChevronLeft, Link2 } from "lucide-react";
import { useState } from "react";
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
import { ImportProgressView } from "./ImportProgressView";
import { LinkedStoresSection } from "./LinkedStoresSection";

export function LinkedStoresDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [activeJobId, setActiveJobId] = useState<Id<"importJobs"> | null>(null);
  const jobDetail = useQuery(
    api.imports.getImportJobDetail,
    open && activeJobId ? { jobId: activeJobId } : "skip",
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setActiveJobId(null);
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <div className="flex items-center gap-3">
            {activeJobId ? (
              <Button
                variant="ghost"
                size="icon-sm"
                className="-ml-1.5"
                onClick={() => setActiveJobId(null)}
                aria-label="Back to linked stores"
              >
                <ChevronLeft className="size-4" />
              </Button>
            ) : (
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400 ring-1 ring-inset ring-sky-500/30">
                <Link2 className="size-5" />
              </div>
            )}
            <div>
              <DialogTitle className="font-display text-lg font-bold text-ink">
                {activeJobId ? "Store Sync Progress" : "Linked Stores & Sync"}
              </DialogTitle>
              <DialogDescription className="text-xs text-ink-secondary">
                {activeJobId
                  ? "Safe to close—sync continues running in background chunks."
                  : "Link Steam, GOG, and Epic once to quickly pull newly added games anytime."}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <DialogBody>
          {activeJobId ? (
            <ImportProgressView
              job={jobDetail?.job}
              items={jobDetail?.items ?? []}
            />
          ) : (
            <LinkedStoresSection
              onJobStarted={(jobId) => setActiveJobId(jobId)}
            />
          )}
        </DialogBody>

        <DialogFooter>
          {activeJobId && (
            <Button variant="secondary" onClick={() => setActiveJobId(null)}>
              Back to stores
            </Button>
          )}
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {activeJobId ? "Close (continues in background)" : "Done"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
