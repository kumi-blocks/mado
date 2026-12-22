import type {ReactNode} from "react";
import {Link, type LinkProps} from "@tanstack/react-router";
import type {RemixiconComponentType} from "@remixicon/react";
import {RiArrowRightSLine} from "@remixicon/react";
import {cn} from "cn";
import {Button} from "@/components/ui/button";
import {Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle} from "@/components/ui/card";
import {Skeleton} from "@/components/ui/skeleton";
import {ProblemAlert} from "@/components/ProblemAlert";

interface StatCardProps {
  label: string;
  icon: RemixiconComponentType;
  value: ReactNode;
  hint?: ReactNode;
  pending: boolean;
  error?: unknown;
}

// StatCard is one key figure of the overview: a muted label, the figure large and in tabular digits, and a line
// that puts it in context.
export function StatCard({label, icon: Icon, value, hint, pending, error}: StatCardProps) {
  return (
    <Card size="sm" className="gap-2">
      <CardHeader>
        <CardDescription className="flex items-center justify-between gap-2 text-[13px]">
          {label}
          <Icon aria-hidden className="size-4 text-muted-foreground/70" />
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-1">
        {pending ? (
          <>
            <Skeleton className="h-8 w-32" />
            <Skeleton className="h-4 w-40" />
          </>
        ) : error ? (
          <span className="text-sm text-muted-foreground">—</span>
        ) : (
          <>
            <span className="font-heading text-2xl font-semibold tracking-tight tabular-nums">{value}</span>
            {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
          </>
        )}
      </CardContent>
    </Card>
  );
}

interface PanelProps {
  title: string;
  description?: ReactNode;
  link?: {label: string} & Pick<LinkProps, "to" | "search">;
  className?: string;
  children: ReactNode;
}

// Panel is a titled card of the overview, with a link to the page that holds the whole list.
export function Panel({title, description, link, className, children}: PanelProps) {
  return (
    <Card className={cn("gap-4", className)}>
      <CardHeader>
        <CardTitle className="text-base font-semibold">{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
        {link && (
          <CardAction>
            <Button variant="ghost" size="sm" nativeButton={false} render={<Link to={link.to} search={link.search} />}>
              {link.label}
              <RiArrowRightSLine data-icon="inline-end" />
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="flex flex-1 flex-col">{children}</CardContent>
    </Card>
  );
}

// PanelBody shows the panel's skeleton while it loads, its problem when it fails, and its content after.
export function PanelBody({
  pending,
  error,
  onRetry,
  rows = 4,
  children,
}: {
  pending: boolean;
  error: unknown;
  onRetry?: () => void;
  rows?: number;
  children: ReactNode;
}) {
  if (pending) {
    return (
      <div className="grid gap-3">
        {Array.from({length: rows}, (_, index) => (
          <Skeleton key={index} className="h-9 w-full" />
        ))}
      </div>
    );
  }
  if (error) return <ProblemAlert error={error} onRetry={onRetry} />;
  return children;
}
