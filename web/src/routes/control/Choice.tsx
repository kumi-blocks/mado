import {ToggleGroup, ToggleGroupItem} from "@/components/ui/toggle-group";

interface ChoiceProps<T extends string> {
  id: string;
  // label names the group for assistive technology, as a label cannot point at one.
  label: string;
  value: T;
  options: readonly {value: T; label: string}[];
  onChange: (value: T) => void;
}

// Choice picks one of a few values, all of them in sight.
export function Choice<T extends string>({id, label, value, options, onChange}: ChoiceProps<T>) {
  return (
    <ToggleGroup
      id={id}
      variant="outline"
      aria-label={label}
      className="w-fit flex-wrap"
      value={[value]}
      onValueChange={([next]) => {
        const picked = options.find((option) => option.value === next);
        if (picked) onChange(picked.value);
      }}
    >
      {options.map((option) => (
        <ToggleGroupItem key={option.value} value={option.value}>
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
