import {useId} from "react";
import {useTranslation} from "react-i18next";
import {splitScope} from "@/lib/scopes";

const moduleOrder = ["kagi", "kanri", "kura", "mamori", "nagare", "kiroku"];

function rankModule(module: string): number {
  const i = moduleOrder.indexOf(module);
  return i < 0 ? moduleOrder.length : i;
}

// groupScopes answers the scopes by module, in the order of the menu, each module's scopes sorted.
function groupScopes(scopes: string[]): {module: string; scopes: string[]}[] {
  const groups = new Map<string, string[]>();
  for (const scope of scopes) {
    const {module} = splitScope(scope);
    groups.set(module, [...(groups.get(module) ?? []), scope]);
  }
  return [...groups.entries()]
    .map(([module, names]) => ({module, scopes: names.toSorted()}))
    .toSorted((a, b) => rankModule(a.module) - rankModule(b.module) || a.module.localeCompare(b.module));
}

// ScopeChips shows scopes as compact chips grouped by module, with the count of each module.
export function ScopeChips({scopes}: {scopes: string[]}) {
  return (
    <div className="grid gap-3">
      {groupScopes(scopes).map((group) => (
        <ScopeGroup key={group.module} module={group.module} scopes={group.scopes} />
      ))}
    </div>
  );
}

function ScopeGroup({module, scopes}: {module: string; scopes: string[]}) {
  const {t} = useTranslation("org");
  const id = useId();
  const label = t(`profiles.modules.${module}`, {defaultValue: module});
  return (
    <div className="grid gap-2 sm:grid-cols-[10rem_1fr] sm:gap-4">
      <h3 id={id} className="flex items-baseline gap-2 text-[13px] font-medium">
        {label}
        <span className="text-xs font-normal text-muted-foreground tabular-nums">{scopes.length}</span>
      </h3>
      <ul aria-labelledby={id} className="flex flex-wrap gap-1.5">
        {scopes.map((scope) => (
          <li key={scope}>
            <code className="inline-flex h-6 items-center rounded-md border bg-muted/50 px-1.5 font-mono text-xs">
              {scope}
            </code>
          </li>
        ))}
      </ul>
    </div>
  );
}
