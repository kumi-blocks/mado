import {useState} from "react";
import {addDays, format, isSameYear, startOfDay, startOfMonth, subDays} from "date-fns";
import type {DateRange} from "react-day-picker";
import {useTranslation} from "react-i18next";
import {RiCalendarLine} from "@remixicon/react";
import {cn} from "cn";
import {Button} from "@/components/ui/button";
import {Calendar} from "@/components/ui/calendar";
import {Popover, PopoverContent, PopoverTrigger} from "@/components/ui/popover";
import {Separator} from "@/components/ui/separator";

export type {DateRange};

interface DateRangePickerProps {
  id?: string;
  value: DateRange | undefined;
  onChange: (value: DateRange | undefined) => void;
  className?: string;
}

const presets = ["today", "last7", "last30", "thisMonth"] as const;

function buildPreset(preset: (typeof presets)[number]): DateRange {
  const today = startOfDay(new Date());
  if (preset === "today") return {from: today, to: today};
  if (preset === "last7") return {from: subDays(today, 6), to: today};
  if (preset === "last30") return {from: subDays(today, 29), to: today};
  return {from: startOfMonth(today), to: today};
}

function formatShortDay(date: Date): string {
  return format(date, isSameYear(date, new Date()) ? "MMM d" : "MMM d, yyyy");
}

// formatRange answers a range of days in words, such as "Dec 1 – Dec 19", or "" when no day is picked.
export function formatRange(range: DateRange | undefined): string {
  if (!range?.from) return "";
  if (!range.to || range.to.getTime() === range.from.getTime()) return formatShortDay(range.from);
  return `${formatShortDay(range.from)} – ${formatShortDay(range.to)}`;
}

// readInstants answers the instants a range of whole days covers: from the start of its first day to the start of
// the day after its last one.
export function readInstants(range: DateRange | undefined): {from?: string; to?: string} {
  if (!range?.from) return {};
  const last = range.to ?? range.from;
  return {from: startOfDay(range.from).toISOString(), to: startOfDay(addDays(last, 1)).toISOString()};
}

// DateRangePicker picks a range of whole days on a calendar, with the usual ranges one click away.
export function DateRangePicker({id, value, onChange, className}: DateRangePickerProps) {
  const {t} = useTranslation("audit");
  const [open, setOpen] = useState(false);
  const [today] = useState(() => new Date());
  const text = formatRange(value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            id={id}
            type="button"
            variant="outline"
            className={cn("justify-start font-normal", !text && "text-muted-foreground", className)}
          />
        }
      >
        <RiCalendarLine data-icon="inline-start" />
        {text || t("dates.any")}
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <div className="flex flex-col sm:flex-row">
          <div className="flex flex-row flex-wrap gap-1 p-2 sm:w-36 sm:flex-col">
            {presets.map((preset) => (
              <Button
                key={preset}
                type="button"
                variant="ghost"
                size="sm"
                className="justify-start"
                onClick={() => {
                  onChange(buildPreset(preset));
                  setOpen(false);
                }}
              >
                {t(`dates.${preset}`)}
              </Button>
            ))}
            {value?.from && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="justify-start text-muted-foreground"
                onClick={() => {
                  onChange(undefined);
                  setOpen(false);
                }}
              >
                {t("dates.clear")}
              </Button>
            )}
          </div>
          <Separator orientation="vertical" className="hidden sm:block" />
          <Calendar
            mode="range"
            numberOfMonths={2}
            defaultMonth={value?.from ?? subDays(today, 31)}
            selected={value}
            onSelect={onChange}
            disabled={{after: today}}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}
