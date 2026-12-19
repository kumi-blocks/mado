import {useState} from "react";
import {useTranslation} from "react-i18next";
import {RiCalendarLine} from "@remixicon/react";
import type {Matcher} from "react-day-picker";
import {Button} from "@/components/ui/button";
import {ButtonGroup} from "@/components/ui/button-group";
import {Calendar} from "@/components/ui/calendar";
import {Input} from "@/components/ui/input";
import {Popover, PopoverContent, PopoverTrigger} from "@/components/ui/popover";

export interface DateTimeValue {
  day?: Date;
  time: string;
}

const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;

// readInstant answers the instant of a picked day and time in the browser's zone as ISO 8601, or "" when incomplete.
export function readInstant({day, time}: DateTimeValue): string {
  if (!day || !timePattern.test(time)) return "";
  const [hours, minutes] = time.split(":").map(Number);
  const instant = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hours, minutes);
  return Number.isNaN(instant.getTime()) ? "" : instant.toISOString();
}

interface DateTimePickerProps {
  id: string;
  value: DateTimeValue;
  onChange: (value: DateTimeValue) => void;
  disabledDays?: Matcher;
  invalid?: boolean;
  describedBy?: string;
}

// DateTimePicker picks an instant: the day on a calendar in a popover, the time of day beside it.
export function DateTimePicker({id, value, onChange, disabledDays, invalid, describedBy}: DateTimePickerProps) {
  const {t} = useTranslation("ledger");
  const [open, setOpen] = useState(false);
  const dayText = value.day
    ? new Intl.DateTimeFormat("en", {dateStyle: "medium"}).format(value.day)
    : t("picker.pickDay");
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
              data-empty={!value.day}
            />
          }
        >
          <RiCalendarLine data-icon="inline-start" />
          {dayText}
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="start">
          <Calendar
            mode="single"
            selected={value.day}
            defaultMonth={value.day}
            disabled={disabledDays}
            onSelect={(day) => {
              onChange({...value, day});
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
      <Input
        id={`${id}-time`}
        type="time"
        aria-label={t("picker.time")}
        aria-invalid={invalid || undefined}
        className="w-28 tabular-nums"
        value={value.time}
        onChange={(event) => onChange({...value, time: event.target.value})}
      />
    </ButtonGroup>
  );
}
