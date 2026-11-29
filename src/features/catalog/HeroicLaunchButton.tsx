import { ChevronDown, Play } from "lucide-react";
import type { KeyboardEvent, MouseEvent } from "react";
import { Button } from "@/components/ui/Button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/DropdownMenu";
import { STORE_META } from "@/lib/catalog";
import type { HeroicLaunchTarget } from "@/lib/heroic";
import { cn } from "@/lib/utils";

type LaunchVariant = "primary" | "secondary" | "soft";

const anchorVariantClasses: Record<LaunchVariant, string> = {
  primary:
    "bg-primary text-white border border-primary/80 shadow-[0_1px_2px_rgba(0,0,0,0.25),inset_0_1px_0_rgba(255,255,255,0.18)] hover:bg-primary-hover hover:shadow-[0_4px_16px_color-mix(in_oklab,var(--color-primary)_35%,transparent)] active:scale-[0.99]",
  secondary:
    "bg-surface-elevated text-ink border border-border-strong/90 shadow-xs hover:bg-surface-muted hover:border-border-strong active:scale-[0.99]",
  soft: "bg-primary-soft text-primary-soft-ink border border-primary/25 hover:bg-primary-soft/80 active:scale-[0.99]",
};

export interface HeroicLaunchButtonProps {
  targets: readonly HeroicLaunchTarget[];
  mode?: "full" | "compact";
  variant?: LaunchVariant;
  align?: "start" | "center" | "end";
  stopPropagation?: boolean;
  className?: string;
}

export function HeroicLaunchButton({
  targets,
  mode = "full",
  variant,
  align = "end",
  stopPropagation = false,
  className,
}: HeroicLaunchButtonProps) {
  if (targets.length === 0) return null;

  const isCompact = mode === "compact";
  const resolvedVariant: LaunchVariant =
    variant ?? (isCompact ? "soft" : "primary");

  const handleMouseEvent = (e: MouseEvent) => {
    if (stopPropagation) {
      e.stopPropagation();
    }
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (stopPropagation) {
      e.stopPropagation();
    }
  };

  // Single store: direct heroic:// launch link
  if (targets.length === 1) {
    const target = targets[0];
    const label = `Launch in Heroic (${target.storeLabel})`;

    return (
      <a
        href={target.url}
        aria-label={label}
        title={label}
        onClick={handleMouseEvent}
        onKeyDown={handleKeyDown}
        className={cn(
          "inline-flex shrink-0 items-center justify-center font-semibold transition-all duration-150 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary/45",
          isCompact
            ? "h-6 gap-1 rounded-md px-2 text-[11px]"
            : "h-10 gap-2 rounded-xl px-4 text-sm",
          anchorVariantClasses[resolvedVariant],
          className,
        )}
      >
        <Play
          className={cn("shrink-0 fill-current", isCompact ? "size-2.5" : "size-3.5")}
        />
        <span>{isCompact ? "Heroic" : "Launch in Heroic"}</span>
        {!isCompact && (
          <span className="ml-0.5 inline-flex items-center gap-1 rounded-md bg-white/15 px-1.5 py-0.5 text-[11px] font-semibold">
            <span
              className={cn(
                "size-1.5 rounded-full",
                STORE_META[target.store].dotClass,
              )}
            />
            {target.shortLabel}
          </span>
        )}
      </a>
    );
  }

  // Multiple stores: DropdownButton letting the user choose which store/runner to launch
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant={resolvedVariant}
          size={isCompact ? "xs" : "md"}
          aria-label="Launch in Heroic (choose store)"
          title="Launch in Heroic (choose store)"
          onClick={handleMouseEvent}
          onKeyDown={handleKeyDown}
          className={cn(
            isCompact ? "h-6 gap-1 rounded-md px-2 text-[11px]" : "h-10 px-4",
            className,
          )}
        >
          <Play
            className={cn(
              "shrink-0 fill-current",
              isCompact ? "size-2.5" : "size-3.5",
            )}
          />
          <span>{isCompact ? "Heroic" : "Launch in Heroic"}</span>
          <ChevronDown
            className={cn(
              "shrink-0 opacity-80",
              isCompact ? "size-3" : "size-4",
            )}
          />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        className="min-w-48"
        onClick={handleMouseEvent}
        onKeyDown={handleKeyDown}
      >
        <DropdownMenuLabel>Launch in Heroic</DropdownMenuLabel>
        {targets.map((target) => (
          <DropdownMenuItem key={target.store} asChild>
            <a
              href={target.url}
              onClick={handleMouseEvent}
              className="flex w-full items-center gap-2.5"
            >
              <span
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  STORE_META[target.store].dotClass,
                )}
              />
              <span className="flex-1 text-sm font-semibold text-ink">
                {target.storeLabel}
              </span>
              <Play className="size-3.5 shrink-0 text-ink-muted" />
            </a>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
