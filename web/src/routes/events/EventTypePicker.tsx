import {useQuery} from "@tanstack/react-query";
import {Checkbox} from "@/components/ui/checkbox";
import {Label} from "@/components/ui/label";
import {Skeleton} from "@/components/ui/skeleton";
import {ProblemAlert} from "@/components/ProblemAlert";
import {eventTypesQuery} from "./queries";

export function EventTypePicker({
  value,
  onChange,
  disabled,
}: {
  value: string[];
  onChange: (value: string[]) => void;
  disabled?: boolean;
}) {
  const {data, error, isPending} = useQuery(eventTypesQuery);
  if (isPending) return <Skeleton className="h-24 w-full" />;
  if (error) return <ProblemAlert error={error} />;
  return (
    <div className="flex max-h-64 flex-col gap-1.5 overflow-y-auto rounded-md border p-3">
      {data.data.map((type) => (
        <Label key={type.type} className="flex items-start gap-2 font-normal" title={type.description}>
          <Checkbox
            checked={value.includes(type.type)}
            disabled={disabled}
            aria-label={type.type}
            onCheckedChange={(on) =>
              onChange(on === true ? [...value, type.type].toSorted() : value.filter((v) => v !== type.type))
            }
          />
          <span>
            <code className="text-xs">{type.type}</code>
            <span className="block text-xs text-muted-foreground">{type.description}</span>
          </span>
        </Label>
      ))}
    </div>
  );
}
