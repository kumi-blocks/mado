import {useState} from "react";
import {ChevronsUpDown} from "lucide-react";
import {Badge} from "@/components/ui/badge";
import {Button} from "@/components/ui/button";
import {Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList} from "@/components/ui/command";
import {Popover, PopoverContent, PopoverTrigger} from "@/components/ui/popover";

export interface PickerOption {
  value: string;
  label: string;
  description?: string;
}

interface CommonProps {
  id: string;
  options: PickerOption[];
  placeholder: string;
  searchPlaceholder: string;
  emptyText: string;
  disabled?: boolean;
}

function PickerList({
  options,
  searchPlaceholder,
  emptyText,
  isChecked,
  onPick,
}: Pick<CommonProps, "options" | "searchPlaceholder" | "emptyText"> & {
  isChecked: (value: string) => boolean;
  onPick: (value: string) => void;
}) {
  return (
    <Command>
      <CommandInput placeholder={searchPlaceholder} />
      <CommandList>
        <CommandEmpty>{emptyText}</CommandEmpty>
        <CommandGroup>
          {options.map((option) => (
            <CommandItem
              key={option.value}
              value={option.value}
              keywords={[option.label]}
              data-checked={isChecked(option.value)}
              onSelect={() => onPick(option.value)}
            >
              <span>
                <span>{option.label}</span>
                {option.description && (
                  <span className="block text-xs text-muted-foreground">{option.description}</span>
                )}
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  );
}

// SearchSelect picks one value of a long list, with a search box.
export function SearchSelect({
  value,
  onChange,
  ...props
}: CommonProps & {value: string; onChange: (value: string) => void}) {
  const [open, setOpen] = useState(false);
  const selected = props.options.find((option) => option.value === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={props.id}
          type="button"
          variant="outline"
          aria-haspopup="listbox"
          aria-expanded={open}
          disabled={props.disabled}
          className="w-full justify-between font-normal"
        >
          {selected ? selected.label : <span className="text-muted-foreground">{props.placeholder}</span>}
          <ChevronsUpDown className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
        <PickerList
          {...props}
          isChecked={(option) => option === value}
          onPick={(option) => {
            onChange(option);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

// MultiSelect picks any number of values, shown as badges in the trigger.
export function MultiSelect({
  value,
  onChange,
  ...props
}: CommonProps & {value: string[]; onChange: (value: string[]) => void}) {
  const [open, setOpen] = useState(false);
  const labels = props.options.filter((option) => value.includes(option.value));
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={props.id}
          type="button"
          variant="outline"
          aria-haspopup="listbox"
          aria-expanded={open}
          disabled={props.disabled}
          className="h-auto min-h-9 w-full justify-between font-normal"
        >
          <span className="flex flex-wrap gap-1">
            {labels.length === 0 && <span className="text-muted-foreground">{props.placeholder}</span>}
            {labels.map((option) => (
              <Badge key={option.value} variant="secondary">
                {option.label}
              </Badge>
            ))}
          </span>
          <ChevronsUpDown className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
        <PickerList
          {...props}
          isChecked={(option) => value.includes(option)}
          onPick={(option) =>
            onChange(value.includes(option) ? value.filter((v) => v !== option) : [...value, option].toSorted())
          }
        />
      </PopoverContent>
    </Popover>
  );
}
