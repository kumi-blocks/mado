import {useQuery} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {Checkbox} from "@/components/ui/checkbox";
import {Label} from "@/components/ui/label";
import {Skeleton} from "@/components/ui/skeleton";
import {ProblemAlert} from "@/components/ProblemAlert";
import {MultiSelect} from "@/components/Picker";
import {canCall, useMe} from "@/api/session";
import {profilesQuery, scopeCatalogQuery} from "./queries";

function toggle(list: string[], value: string, on: boolean): string[] {
  return on ? [...list, value].toSorted() : list.filter((v) => v !== value);
}

interface PickerProps {
  value: string[];
  onChange: (value: string[]) => void;
  disabled?: boolean;
}

interface OfferedProfile {
  value: string;
  label: string;
  description?: string;
}

// useOfferedProfiles is the tenant's own profiles next to the system ones, from GET /v1/profiles, or the system ones
// of the scope catalog while the session cannot list profiles (ADR 26, part A).
function useOfferedProfiles(): {options?: OfferedProfile[]; error: unknown; isPending: boolean} {
  const {t} = useTranslation("org");
  const me = useMe();
  const listsProfiles = canCall(me, "kagi.listProfiles");
  const profiles = useQuery({...profilesQuery, enabled: listsProfiles});
  const catalog = useQuery({...scopeCatalogQuery, enabled: !listsProfiles});
  if (listsProfiles) {
    const options = profiles.data?.data?.map((profile) => ({
      value: profile.name,
      label: `${profile.name} · ${profile.kind === "system" ? t("profiles.system") : t("profiles.custom")}`,
      description: profile.description,
    }));
    return {options, error: profiles.error, isPending: profiles.isPending};
  }
  const options = catalog.data?.profiles?.map((profile) => ({
    value: profile.name,
    label: profile.name,
    description: profile.description,
  }));
  return {options, error: catalog.error, isPending: catalog.isPending};
}

// ProfilePicker offers the profiles Kagi lists for the tenant: Kagi leaves out the platform-only ones outside the
// platform tenant (ADR 26). A profile the person still has but Kagi no longer offers stays, so it can be taken away.
export function ProfilePicker({value, onChange, disabled}: PickerProps) {
  const {t} = useTranslation("org");
  const {options: offeredOptions, error, isPending} = useOfferedProfiles();
  if (isPending) return <Skeleton className="h-9 w-full" />;
  if (error) return <ProblemAlert error={error} />;
  const offered = offeredOptions ?? [];
  const kept = value
    .filter((name) => !offered.some((option) => option.value === name))
    .map((name) => ({value: name, label: name}));
  const options = [...offered, ...kept];
  return (
    <MultiSelect
      id="profiles"
      options={options}
      value={value}
      onChange={onChange}
      disabled={disabled}
      placeholder={t("team.profilesPlaceholder")}
      searchPlaceholder={t("team.profilesSearch")}
      emptyText={t("team.profilesEmpty")}
    />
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
