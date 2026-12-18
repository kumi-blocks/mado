import {useId} from "react";
import {useQuery} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {Banknote, Lock, ShieldCheck} from "lucide-react";
import {Checkbox} from "@/components/ui/checkbox";
import {Skeleton} from "@/components/ui/skeleton";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {ProblemAlert} from "@/components/ProblemAlert";
import {useMe} from "@/api/session";
import {baseActions, buildScopeTables, type ScopeCell, type ScopeTable} from "@/lib/scopes";
import {consoleCatalogQuery, scopeCatalogQuery} from "./queries";

// readResourceLabel answers the page of the row in words: the console's label, or the resource with its first letter
// up and spaces for underscores while the contracts name no page for it.
function readResourceLabel(page: string, resource: string): string {
  if (page !== resource) return page;
  const words = resource.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

interface ScopeGridProps {
  value: string[];
  onChange: (value: string[]) => void;
  readOnly?: boolean;
}

// ScopeGrid is the profile editor's grid: a table per contracted module, a row per resource with its page, and the
// read, write and own actions as columns. What the editor does not hold stays as it is: kept if the profile has it,
// never added, since Kagi grants only what the author holds (ADR 32, point 4). A baseline scope shows checked and
// locked: every person holds it, so no profile carries it.
export function ScopeGrid({value, onChange, readOnly}: ScopeGridProps) {
  const me = useMe();
  const scopes = useQuery(scopeCatalogQuery);
  const catalog = useQuery(consoleCatalogQuery);
  if (scopes.isPending) return <Skeleton className="h-48 w-full" />;
  if (scopes.error) return <ProblemAlert error={scopes.error} />;
  const tables = buildScopeTables(me, scopes.data.modules ?? [], catalog.data);
  const selected = new Set(value);
  const toggle = (scope: string, on: boolean) =>
    onChange(on ? [...value, scope].toSorted() : value.filter((name) => name !== scope));

  return (
    <div className="grid gap-6">
      {tables.map((table) => (
        <ModuleTable key={table.module} table={table} selected={selected} readOnly={readOnly} onToggle={toggle} />
      ))}
    </div>
  );
}

interface ModuleTableProps {
  table: ScopeTable;
  selected: Set<string>;
  readOnly?: boolean;
  onToggle: (scope: string, on: boolean) => void;
}

function ModuleTable({table, selected, readOnly, onToggle}: ModuleTableProps) {
  const {t} = useTranslation("org");
  const id = useId();
  const cells = table.rows.flatMap((row) => row.cells);
  const chosen = cells.filter((cell) => cell.scope.baseline || selected.has(cell.scope.name)).length;
  return (
    <section aria-labelledby={id} className="grid gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <h3 id={id} className="text-sm font-semibold">
          {t(`profiles.modules.${table.module}`, {defaultValue: table.module})}
        </h3>
        <span className="text-xs text-muted-foreground tabular-nums">
          {t("scopes.chosen", {chosen, total: cells.length})}
        </span>
      </div>
      <div className="overflow-hidden rounded-md border">
        <Table>
          <TableHeader className="bg-muted/60">
            <TableRow className="hover:bg-transparent">
              <TableHead className="h-8 px-3 text-xs">{t("profiles.page")}</TableHead>
              <TableHead className="h-8 w-24 px-3 text-xs">{t("profiles.actions.read")}</TableHead>
              <TableHead className="h-8 w-24 px-3 text-xs">{t("profiles.actions.write")}</TableHead>
              <TableHead className="h-8 px-3 text-xs">{t("profiles.otherActions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {table.rows.map((row) => (
              <TableRow key={row.resource}>
                <TableCell className="px-3 py-2">
                  <div className="font-medium">{readResourceLabel(row.page, row.resource)}</div>
                  <div className="font-mono text-xs text-muted-foreground">{`${table.module}:${row.resource}`}</div>
                </TableCell>
                {baseActions.map((action) => {
                  const cell = row.cells.find((c) => c.action === action);
                  return (
                    <TableCell key={action} className="px-3 py-2">
                      {cell && (
                        <ScopeCheckbox
                          cell={cell}
                          checked={selected.has(cell.scope.name)}
                          readOnly={readOnly}
                          onToggle={onToggle}
                        />
                      )}
                    </TableCell>
                  );
                })}
                <TableCell className="px-3 py-2">
                  <div className="flex flex-wrap gap-x-4 gap-y-2">
                    {row.cells
                      .filter((cell) => !baseActions.includes(cell.action))
                      .map((cell) => (
                        <ScopeCheckbox
                          key={cell.scope.name}
                          cell={cell}
                          labelled
                          checked={selected.has(cell.scope.name)}
                          readOnly={readOnly}
                          onToggle={onToggle}
                        />
                      ))}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}

interface ScopeCheckboxProps {
  cell: ScopeCell;
  checked: boolean;
  readOnly?: boolean;
  labelled?: boolean;
  onToggle: (scope: string, on: boolean) => void;
}

function ScopeCheckbox({cell, checked, readOnly, labelled, onToggle}: ScopeCheckboxProps) {
  const {t} = useTranslation("org");
  const notHeld = cell.blocked === "notHeld";
  const baseline = cell.scope.baseline;
  const locked = notHeld && !checked && !baseline;
  const disabled = readOnly || baseline || locked;
  let title = cell.scope.description;
  if (baseline) title = `${title} — ${t("profiles.baseline")}`;
  else if (notHeld) title = `${title} — ${t("profiles.notHeld")}`;
  return (
    <label className="flex w-fit items-center gap-1.5 text-sm" title={title}>
      <Checkbox
        checked={checked || baseline}
        disabled={disabled}
        aria-label={cell.scope.name}
        onCheckedChange={(on) => onToggle(cell.scope.name, on === true)}
      />
      {labelled && <span className="text-xs">{t(`profiles.actions.${cell.action}`, {defaultValue: cell.action})}</span>}
      {locked && !readOnly && (
        <span title={t("profiles.notHeld")} className="text-muted-foreground">
          <Lock className="size-3.5" aria-hidden />
          <span className="sr-only">{t("profiles.notHeld")}</span>
        </span>
      )}
      {cell.scope.money && (
        <span
          title={t("profiles.money")}
          className="inline-flex items-center rounded border border-warning/30 bg-warning/10 px-1 text-warning"
        >
          <Banknote className="size-3" aria-hidden />
          <span className="sr-only">{t("profiles.money")}</span>
        </span>
      )}
      {(cell.scope.step_up || cell.scope.money) && (
        <span
          title={t("profiles.stepUp")}
          className="inline-flex items-center rounded border px-1 text-muted-foreground"
        >
          <ShieldCheck className="size-3" aria-hidden />
          <span className="sr-only">{t("profiles.stepUp")}</span>
        </span>
      )}
    </label>
  );
}
