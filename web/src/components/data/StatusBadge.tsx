import type {ReactNode} from "react";
import {cn} from "cn";
import {Badge} from "@/components/ui/badge";

export type Tone = "success" | "warning" | "danger" | "neutral" | "info";

const tones: Record<Tone, string> = {
  success: "bg-success/10 text-success",
  warning: "bg-warning/12 text-warning",
  danger: "bg-destructive/10 text-destructive",
  neutral: "bg-muted text-muted-foreground",
  info: "bg-info/10 text-info",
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
    <Badge data-tone={tone} variant="secondary" className={cn("gap-1.5 border-transparent", tones[tone], className)}>
      <span aria-hidden className={cn("size-1.5 rounded-full", dots[tone])} />
      {children}
    </Badge>
  );
}
