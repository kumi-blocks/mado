import type {ReactNode} from "react";
import {cn} from "cn";

export type Tone = "success" | "warning" | "danger" | "neutral" | "info";

const tones: Record<Tone, string> = {
  success: "border-success/25 bg-success/8 text-success",
  warning: "border-warning/30 bg-warning/10 text-warning",
  danger: "border-destructive/25 bg-destructive/8 text-destructive",
  neutral: "border-border bg-muted text-muted-foreground",
  info: "border-info/25 bg-info/8 text-info",
};

const dots: Record<Tone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-destructive",
  neutral: "bg-muted-foreground/60",
  info: "bg-info",
};

// StatusBadge shows a state with a word and a dot, never colour alone.
export function StatusBadge({tone, children, className}: {tone: Tone; children: ReactNode; className?: string}) {
  return (
    <span
      data-tone={tone}
      className={cn(
        "inline-flex h-5 w-fit shrink-0 items-center gap-1.5 rounded-md border px-1.5 text-xs font-medium whitespace-nowrap",
        tones[tone],
        className,
      )}
    >
      <span aria-hidden className={cn("size-1.5 rounded-full", dots[tone])} />
      {children}
    </span>
  );
}
