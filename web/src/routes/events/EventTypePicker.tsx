import {useQuery} from "@tanstack/react-query";
import {cn} from "cn";
import {Checkbox} from "@/components/ui/checkbox";
import {Label} from "@/components/ui/label";
import {Skeleton} from "@/components/ui/skeleton";
import {ProblemAlert} from "@/components/ProblemAlert";
import {eventTypesQuery} from "./queries";

interface EventTypePickerProps {
  id: string;
  label: string;
  value: string[];
  onChange: (value: string[]) => void;
  disabled?: boolean;
  invalid?: boolean;
}

function readProduct(type: string): string {
  return type.split(".")[0] ?? type;
}

// EventTypePicker picks the event types a webhook receives, grouped by the product that sends them.
export function EventTypePicker({id, label, value, onChange, disabled, invalid}: EventTypePickerProps) {
  const {data, error, isPending, refetch} = useQuery(eventTypesQuery);
  if (isPending) return <Skeleton className="h-32 w-full" />;
  if (error) return <ProblemAlert error={error} onRetry={() => void refetch()} />;
  const products = [...new Set(data.data.map((type) => readProduct(type.type)))];
  return (
    <fieldset
      id={id}
      aria-label={label}
      className={cn(
        "grid max-h-72 gap-3 overflow-y-auto rounded-md border bg-card p-3",
        invalid && "border-destructive",
      )}
    >
      {products.map((product) => (
        <div key={product} className="grid gap-1">
          <p className="font-mono text-xs text-muted-foreground">{product}</p>
          {data.data
            .filter((type) => readProduct(type.type) === product)
            .map((type) => (
              <Label
                key={type.type}
                className="flex cursor-pointer items-start gap-2.5 rounded-md px-1.5 py-1 font-normal hover:bg-muted/60 has-disabled:cursor-default has-disabled:hover:bg-transparent"
              >
                <Checkbox
                  className="mt-0.5"
                  checked={value.includes(type.type)}
                  disabled={disabled}
                  aria-label={type.type}
                  onCheckedChange={(on) =>
                    onChange(on === true ? [...value, type.type].toSorted() : value.filter((v) => v !== type.type))
                  }
                />
                <span className="grid gap-0.5">
                  <code className="font-mono text-[13px]">{type.type}</code>
                  {type.description && <span className="text-xs text-muted-foreground">{type.description}</span>}
                </span>
              </Label>
            ))}
        </div>
      ))}
    </fieldset>
  );
}
