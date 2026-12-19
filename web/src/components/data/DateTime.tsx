import {cn} from "cn";
import {Tooltip, TooltipContent, TooltipTrigger} from "@/components/ui/tooltip";
import {formatDate, formatDay, formatFullDate, formatRelative} from "@/lib/dates";

interface DateTimeProps {
  value: string | undefined | null;
  // day shows only the calendar day; relative, how long ago.
  format?: "short" | "day" | "relative";
  className?: string;
}

// DateTime shows an instant short, in the tenant's zone, and the exact instant with its zone on hover and focus.
export function DateTime({value, format = "short", className}: DateTimeProps) {
  if (!value) return <span className="text-muted-foreground">—</span>;
  const text = format === "day" ? formatDay(value) : format === "relative" ? formatRelative(value) : formatDate(value);
  return (
    <Tooltip>
      <TooltipTrigger
        render={<time dateTime={value} />}
        className={cn("whitespace-nowrap tabular-nums underline-offset-4 decoration-dotted hover:underline", className)}
      >
        {text}
      </TooltipTrigger>
      <TooltipContent>{formatFullDate(value)}</TooltipContent>
    </Tooltip>
  );
}
