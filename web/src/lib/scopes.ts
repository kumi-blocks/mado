import type {components as KagiSchemas} from "@/api/schema/kagi";
import type {components as MadoSchemas} from "@/api/schema/mado";
import type {Me} from "@/api/session";
import {listPages, type PageEntry} from "./nav";

export type ScopeModule = KagiSchemas["schemas"]["ModuleBody"];
export type ScopeEntry = KagiSchemas["schemas"]["ScopeBody"];
export type ConsoleCatalog = MadoSchemas["schemas"]["CatalogOutputBody"];
export type CatalogScope = MadoSchemas["schemas"]["CatalogScopeBody"];

// The profile editor's grid (ADR 32, point 4): one table per module, one row per resource grouped by the page it
// serves, one column per action. Kagi's catalog says what may be given and names the page of each scope.

const alwaysThere = new Set(["kagi", "kanri"]);

// listBaseline answers the scopes Kagi gives every person of the tenant whatever their profiles, such as the one the
// console reads the contract with: no profile or person write may grant or revoke them.
export function listBaseline(modules: ScopeModule[]): string[] {
  return modules.flatMap((m) => (m.scopes ?? []).filter((s) => s.baseline).map((s) => s.name));
}

// takesApps says whether an app of the tenant may hold the scope: it names app among its callers (ADR 42).
export function takesApps(scope: ScopeEntry): boolean {
  return scope.callers?.includes("app") ?? false;
}

// takesPeople says whether a person may hold the scope. No profile gives one that takes only apps, so it is offered to
// apps alone (ADR 42).
export function takesPeople(scope: ScopeEntry): boolean {
  return !scope.callers || scope.callers.some((caller) => caller === "person" || caller === "operator");
}

export function dropBaseline(modules: ScopeModule[], scopes: string[]): string[] {
  const baseline = new Set(listBaseline(modules));
  return scopes.filter((s) => !baseline.has(s));
}

export type Blocked = "notHeld" | null;

export interface ScopeCell {
  scope: ScopeEntry;
  action: string;
  blocked: Blocked;
}

export interface ScopeRow {
  resource: string;
  page: string;
  cells: ScopeCell[];
}

export interface ScopeTable {
  module: string;
  rows: ScopeRow[];
}

export const baseActions = ["read", "write"];

export function splitScope(name: string): {module: string; resource: string; action: string} {
  const [module = "", resource = "", ...rest] = name.split(":");
  return {module, resource, action: rest.join(":")};
}

// listOfferedModules keeps Kagi's modules the tenant has: identity and control plane always, a product once contracted,
// and an extension where it is installed, on or off, since turning it off changes no profile (ADR 41).
// The platform area contracts nothing, so it keeps what Kagi shows it.
export function listOfferedModules(me: Me, modules: ScopeModule[]): ScopeModule[] {
  if (me.area === "platform") return modules;
  const offered = new Set([
    ...alwaysThere,
    ...(me.products ?? []).filter((p) => p.contracted).map((p) => p.name),
    ...(me.extensions ?? []).filter((e) => e.installed).map((e) => e.name),
  ]);
  return modules.filter((m) => offered.has(m.block));
}

// readScopeLabel answers the page a scope serves in the UI's language: Portuguese for a pt language, English
// otherwise or when Kagi has no Portuguese label, and the resource while it has none at all.
export function readScopeLabel(scope: ScopeEntry, language: string): string {
  const label = language.startsWith("pt") ? scope.label.pt || scope.label.en : scope.label.en;
  return label || splitScope(scope.name).resource;
}

export function buildScopeTables(me: Me, modules: ScopeModule[], language: string): ScopeTable[] {
  const held = new Set(me.scopes ?? []);
  return listOfferedModules(me, modules).map((module) => {
    const rows = new Map<string, ScopeRow>();
    for (const scope of (module.scopes ?? []).filter(takesPeople)) {
      const {resource, action} = splitScope(scope.name);
      const row = rows.get(resource) ?? {resource, page: resource, cells: []};
      const label = readScopeLabel(scope, language);
      if (row.page === resource) row.page = label;
      row.cells.push({scope, action, blocked: held.has(scope.name) ? null : "notHeld"});
      rows.set(resource, row);
    }
    const sorted = [...rows.values()].toSorted(
      (a, b) => a.page.localeCompare(b.page) || a.resource.localeCompare(b.resource),
    );
    for (const row of sorted) {
      row.cells.sort((a, b) => rankAction(a.action) - rankAction(b.action) || a.action.localeCompare(b.action));
    }
    return {module: module.module, rows: sorted};
  });
}

function rankAction(action: string): number {
  const i = baseActions.indexOf(action);
  return i < 0 ? baseActions.length : i;
}

// previewPages answers the pages of the console a person with these scopes would see: a page shows when its
// operation asks for a scope they have, or for none (ADR 24, section 8).
export function previewPages(
  me: Me,
  scopes: string[],
  catalog: Pick<ConsoleCatalog, "operations"> | undefined,
): PageEntry[] {
  const scopeOf = new Map((catalog?.operations ?? []).map((op) => [op.name, op.scope]));
  const granted = new Set(scopes);
  const reaches = (operation: string) => {
    const scope = scopeOf.get(operation);
    return scope !== undefined && (scope === "" || granted.has(scope));
  };
  return listPages(me).filter((page) =>
    page.anyOf !== undefined ? page.anyOf.some(reaches) : page.operation !== undefined && reaches(page.operation),
  );
}

// listMissingScopes are the scopes of a profile the person editing it does not hold: Kagi refuses to grant them
// (KAGI-0011), so the editor keeps them as they are and does not let them be added.
export function listMissingScopes(me: Me, scopes: string[]): string[] {
  const held = new Set(me.scopes ?? []);
  return scopes.filter((s) => !held.has(s));
}
