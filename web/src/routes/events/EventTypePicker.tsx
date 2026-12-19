import {useQuery} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {cn} from "cn";
import {Badge} from "@/components/ui/badge";
import {Button} from "@/components/ui/button";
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

// EventTypePicker picks the event types a webhook receives, grouped by the product that sends them, a whole product
// at a time or one type at a time.
export function EventTypePicker({id, label, value, onChange, disabled, invalid}: EventTypePickerProps) {
  const {t} = useTranslation("events");
  const {data, error, isPending, refetch} = useQuery(eventTypesQuery);
  if (isPending) return <Skeleton className="h-48 w-full" />;
  if (error) return <ProblemAlert error={error} onRetry={() => void refetch()} />;
  const products = [...new Set(data.data.map((type) => readProduct(type.type)))];
  const toggle = (types: string[], on: boolean) =>
    onChange(on ? [...new Set([...value, ...types])].toSorted() : value.filter((chosen) => !types.includes(chosen)));
  return (
    <fieldset
      id={id}
      aria-label={label}
      className={cn(
        "flex max-h-80 min-w-0 flex-col overflow-y-auto rounded-lg border bg-card",
        invalid && "border-destructive",
      )}
    >
      {products.map((product) => {
        const types = data.data.filter((type) => readProduct(type.type) === product);
        const names = types.map((type) => type.type);
        const picked = names.filter((name) => value.includes(name)).length;
        return (
          <section key={product} className="flex flex-col border-b last:border-b-0">
            <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b bg-muted/70 px-3 py-1.5 backdrop-blur">
              <span className="flex items-center gap-2">
                <span className="text-xs font-medium">{t(`products.${product}`, product)}</span>
                {picked > 0 && (
                  <Badge variant="secondary" className="tabular-nums">
                    {picked}/{names.length}
                  </Badge>
                )}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={disabled}
                onClick={() => toggle(names, picked < names.length)}
              >
                {picked < names.length ? t("subscriptions.pickAll") : t("subscriptions.pickNone")}
              </Button>
            </div>
            <div className="flex flex-col p-1">
              {types.map((type) => (
                <Label
                  key={type.type}
                  className="flex cursor-pointer items-start gap-3 rounded-md px-2 py-1.5 font-normal hover:bg-muted/60 has-disabled:cursor-default has-disabled:hover:bg-transparent"
                >
                  <Checkbox
                    className="mt-0.5"
                    checked={value.includes(type.type)}
                    disabled={disabled}
                    aria-label={type.type}
                    onCheckedChange={(on) => toggle([type.type], on)}
                  />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <code className="font-mono text-[13px]">{type.type}</code>
                    {type.description && <span className="text-xs text-muted-foreground">{type.description}</span>}
                  </span>
                </Label>
              ))}
            </div>
          </section>
        );
      })}
    </fieldset>
  );
}
