import {useQuery} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {Checkbox} from "@/components/ui/checkbox";
import {Label} from "@/components/ui/label";
import {Skeleton} from "@/components/ui/skeleton";
import {ProblemAlert} from "@/components/ProblemAlert";
import {scopeCatalogQuery} from "./queries";

function toggle(list: string[], value: string, on: boolean): string[] {
  return on ? [...list, value].toSorted() : list.filter((v) => v !== value);
}

interface PickerProps {
  value: string[];
  onChange: (value: string[]) => void;
  disabled?: boolean;
}

export function ProfilePicker({value, onChange, disabled}: PickerProps) {
  const {data, error, isPending} = useQuery(scopeCatalogQuery);
  if (isPending) return <Skeleton className="h-16 w-full" />;
  if (error) return <ProblemAlert error={error} />;
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {(data.profiles ?? []).map((profile) => (
        <Label key={profile.name} className="flex items-start gap-2 font-normal">
          <Checkbox
            checked={value.includes(profile.name)}
            disabled={disabled}
            onCheckedChange={(on) => onChange(toggle(value, profile.name, on === true))}
            aria-label={profile.name}
          />
          <span>
            <span className="font-medium">{profile.name}</span>
            <span className="block text-xs text-muted-foreground">{profile.description}</span>
          </span>
        </Label>
      ))}
    </div>
  );
}

export function ScopePicker({value, onChange, disabled}: PickerProps) {
  const {t} = useTranslation();
  const {data, error, isPending} = useQuery(scopeCatalogQuery);
  if (isPending) return <Skeleton className="h-24 w-full" />;
  if (error) return <ProblemAlert error={error} />;
  return (
    <div className="flex max-h-72 flex-col gap-3 overflow-y-auto rounded-md border p-3">
      {(data.modules ?? []).map((module) => (
        <fieldset key={module.module}>
          <legend className="pb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {module.module}
          </legend>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {(module.scopes ?? []).map((scope) => (
              <Label key={scope.name} className="flex items-start gap-2 font-normal" title={scope.description}>
                <Checkbox
                  checked={value.includes(scope.name)}
                  disabled={disabled}
                  onCheckedChange={(on) => onChange(toggle(value, scope.name, on === true))}
                  aria-label={scope.name}
                />
                <code className="text-xs">{scope.name}</code>
              </Label>
            ))}
          </div>
        </fieldset>
      ))}
      {(data.modules ?? []).length === 0 && <p className="text-sm text-muted-foreground">{t("states.empty")}</p>}
    </div>
  );
}
