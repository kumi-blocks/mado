import {useState} from "react";
import {useTranslation} from "react-i18next";
import {RiCalendarLine, RiCloseLine} from "@remixicon/react";
import {Button} from "@/components/ui/button";
import {ButtonGroup} from "@/components/ui/button-group";
import {Calendar} from "@/components/ui/calendar";
import {Popover, PopoverContent, PopoverTrigger} from "@/components/ui/popover";
import {formatPlainDay} from "@/lib/dates";

interface DayPickerProps {
  id: string;
  // value is a day as YYYY-MM-DD, or "" for none.
  value: string;
  onChange: (value: string) => void;
  clearable?: boolean;
  invalid?: boolean;
  describedBy?: string;
}

const yearsAhead = 10;

function readDay(value: string): Date | undefined {
  const [year, month, day] = value.split("-").map(Number);
  return value ? new Date(year, month - 1, day) : undefined;
}

function writeDay(day: Date): string {
  return [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
}

// DayPicker picks a day from today on, such as the end of a contract, with the month and the year in lists because
// it is usually a year or more ahead.
export function DayPicker({id, value, onChange, clearable, invalid, describedBy}: DayPickerProps) {
  const {t} = useTranslation();
  const [open, setOpen] = useState(false);
  const [today] = useState(() => new Date());
  const selected = readDay(value);
  return (
    <ButtonGroup className="w-full">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button
              id={id}
              variant="outline"
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              className="flex-1 justify-start font-normal tabular-nums data-[empty=true]:text-muted-foreground"
              data-empty={!selected}
            />
          }
        >
          <RiCalendarLine data-icon="inline-start" />
          {value ? formatPlainDay(value) : t("day.pick")}
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="start">
          <Calendar
            mode="single"
            captionLayout="dropdown"
            startMonth={today}
            endMonth={new Date(today.getFullYear() + yearsAhead, 11)}
            selected={selected}
            defaultMonth={selected ?? new Date(today.getFullYear() + 1, today.getMonth())}
            disabled={{before: today}}
            onSelect={(day) => {
              if (day) onChange(writeDay(day));
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
      {clearable && value && (
        <Button type="button" variant="outline" size="icon" aria-label={t("day.clear")} onClick={() => onChange("")}>
          <RiCloseLine />
        </Button>
      )}
    </ButtonGroup>
  );
}
