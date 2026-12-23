import {useId, useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {RiSearchLine} from "@remixicon/react";
import {Checkbox} from "@/components/ui/checkbox";
import {Input} from "@/components/ui/input";
import {Skeleton} from "@/components/ui/skeleton";
import {ProblemAlert} from "@/components/ProblemAlert";
import {MultiSelect} from "@/components/Picker";
import {canCall, useMe} from "@/api/session";
import {
  dropBaseline,
  readScopeLabel,
  splitScope,
  takesApps,
  takesPeople,
  type ScopeEntry,
  type ScopeModule,
} from "@/lib/scopes";
import {profilesQuery, scopeCatalogQuery} from "./queries";

function toggle(list: string[], value: string, on: boolean): string[] {
  return on ? [...list, value].toSorted() : list.filter((v) => v !== value);
}

interface PickerProps {
  value: string[];
  onChange: (value: string[]) => void;
  disabled?: boolean;
}

interface ScopePickerProps extends PickerProps {
  person?: boolean;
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

function matchesScope(scope: ScopeEntry, needle: string, language: string): boolean {
  return (
    needle === "" ||
    scope.name.includes(needle) ||
    scope.description.toLowerCase().includes(needle) ||
    readScopeLabel(scope, language).toLowerCase().includes(needle)
  );
}

// ScopePicker offers the catalog's scopes by module, with a search: each reads by its description, the page it serves
// and its name in mono under it. For a person, a baseline scope shows checked and locked, since every person holds
// it, and it is never sent. Only the scopes that take the kind of holder show, and the ones it still has, to take away.
export function ScopePicker({value, onChange, disabled, person}: ScopePickerProps) {
  const {t, i18n} = useTranslation("org");
  const language = i18n.resolvedLanguage ?? i18n.language;
  const [query, setQuery] = useState("");
  const {data, error, isPending} = useQuery(scopeCatalogQuery);
  if (isPending) return <Skeleton className="h-40 w-full" />;
  if (error) return <ProblemAlert error={error} />;
  const modules = (data.modules ?? []).map((module) => ({
    ...module,
    scopes: (module.scopes ?? []).filter(
      (scope) => (person ? takesPeople(scope) : takesApps(scope)) || value.includes(scope.name),
    ),
  }));
  const change = (next: string[]) => onChange(person ? dropBaseline(modules, next) : next);
  const needle = query.trim().toLowerCase();
  const shown = modules
    .map((module) => ({module, scopes: (module.scopes ?? []).filter((scope) => matchesScope(scope, needle, language))}))
    .filter((group) => group.scopes.length > 0);

  return (
    <div className="grid gap-2">
      <div className="relative">
        <RiSearchLine
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("scopes.search")}
          aria-label={t("scopes.search")}
          className="pl-8"
        />
      </div>
      <div className="max-h-96 divide-y overflow-y-auto rounded-md border bg-card" aria-label={t("scopes.list")}>
        {shown.map((group) => (
          <ScopeGroup
            key={group.module.module}
            module={group.module}
            scopes={group.scopes}
            value={value}
            disabled={disabled}
            person={person}
            language={language}
            onToggle={(scope, on) => change(toggle(value, scope, on))}
          />
        ))}
        {shown.length === 0 && (
          <p className="p-4 text-sm text-muted-foreground">
            {needle ? t("scopes.noMatch", {query: query.trim()}) : t("scopes.empty")}
          </p>
        )}
      </div>
    </div>
  );
}

interface ScopeGroupProps {
  module: ScopeModule;
  scopes: ScopeEntry[];
  value: string[];
  disabled?: boolean;
  person?: boolean;
  language: string;
  onToggle: (scope: string, on: boolean) => void;
}

function ScopeGroup({module, scopes, value, disabled, person, language, onToggle}: ScopeGroupProps) {
  const {t} = useTranslation("org");
  const id = useId();
  const all = module.scopes ?? [];
  const isBaseline = (scope: ScopeEntry) => person === true && scope.baseline;
  const chosen = all.filter((scope) => isBaseline(scope) || value.includes(scope.name)).length;
  return (
    <fieldset aria-labelledby={id} className="grid min-w-0 gap-1 p-3">
      <div className="flex items-baseline justify-between gap-2 px-1 pb-1">
        <h3 id={id} className="text-[13px] font-semibold">
          {t(`profiles.modules.${module.module}`, {defaultValue: module.module})}
        </h3>
        <span className="text-xs text-muted-foreground tabular-nums">
          {t("scopes.chosen", {chosen, total: all.length})}
        </span>
      </div>
      <div className="grid gap-0.5 sm:grid-cols-2">
        {scopes.map((scope) => {
          const baseline = isBaseline(scope);
          const label = readScopeLabel(scope, language);
          const checkboxId = `${id}-${scope.name}`;
          return (
            <label
              key={scope.name}
              htmlFor={checkboxId}
              className="flex items-start gap-2 rounded-md px-1 py-1.5 hover:bg-muted/60 has-disabled:hover:bg-transparent"
              title={baseline ? `${scope.description} — ${t("profiles.baseline")}` : scope.description}
            >
              <Checkbox
                id={checkboxId}
                className="mt-0.5"
                checked={baseline || value.includes(scope.name)}
                disabled={disabled || baseline}
                onCheckedChange={(on) => onToggle(scope.name, on)}
              />
              <span className="grid min-w-0">
                <span className="text-sm">{scope.description || scope.name}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {label !== splitScope(scope.name).resource && `${label} · `}
                  <span className="font-mono">{scope.name}</span>
                  {baseline && ` · ${t("profiles.baseline")}`}
                </span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
