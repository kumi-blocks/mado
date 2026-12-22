import {useId} from "react";
import {useQuery} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {RiArrowDownSLine, RiCashLine, RiLockLine, RiShieldCheckLine} from "@remixicon/react";
import {Badge} from "@/components/ui/badge";
import {Checkbox} from "@/components/ui/checkbox";
import {Collapsible, CollapsibleContent, CollapsibleTrigger} from "@/components/ui/collapsible";
import {Skeleton} from "@/components/ui/skeleton";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {ProblemAlert} from "@/components/ProblemAlert";
import {useMe} from "@/api/session";
import {baseActions, buildScopeTables, type ScopeCell, type ScopeTable} from "@/lib/scopes";
import {scopeCatalogQuery} from "./queries";

// readResourceLabel answers the page of the row in words: Kagi's label, or the resource with its first letter up and
// spaces for underscores while Kagi names no page for it.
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
  const {i18n} = useTranslation();
  const scopes = useQuery(scopeCatalogQuery);
  if (scopes.isPending) return <Skeleton className="h-48 w-full" />;
  if (scopes.error) return <ProblemAlert error={scopes.error} />;
  const tables = buildScopeTables(me, scopes.data.modules ?? [], i18n.resolvedLanguage ?? i18n.language);
  const selected = new Set(value);
  const toggle = (scope: string, on: boolean) =>
    onChange(on ? [...value, scope].toSorted() : value.filter((name) => name !== scope));

  return (
    <div className="grid gap-3">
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
  const title = t(`profiles.modules.${table.module}`, {defaultValue: table.module});
  return (
    <Collapsible defaultOpen render={<section aria-labelledby={id} />} className="overflow-hidden rounded-lg border">
      <div className="flex items-center justify-between gap-2 bg-muted/40 px-3 py-2">
        <h3 id={id} className="text-sm font-semibold">
          <CollapsibleTrigger className="group/module flex items-center gap-1.5 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
            <RiArrowDownSLine
              className="size-4 text-muted-foreground transition-transform group-data-[panel-open]/module:rotate-0 -rotate-90"
              aria-hidden
            />
            <span>{title}</span>
          </CollapsibleTrigger>
        </h3>
        <Badge variant={chosen > 0 ? "secondary" : "outline"} className="tabular-nums">
          {t("scopes.chosen", {chosen, total: cells.length})}
        </Badge>
      </div>
      <CollapsibleContent className="border-t">
        <Table className="table-fixed">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="h-8 px-3 text-xs text-muted-foreground">{t("profiles.page")}</TableHead>
              <TableHead className="h-8 w-20 px-3 text-xs text-muted-foreground">
                {t("profiles.actions.read")}
              </TableHead>
              <TableHead className="h-8 w-20 px-3 text-xs text-muted-foreground">
                {t("profiles.actions.write")}
              </TableHead>
              <TableHead className="h-8 w-2/5 px-3 text-xs text-muted-foreground">
                {t("profiles.otherActions")}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {table.rows.map((row) => (
              <TableRow key={row.resource}>
                <TableCell className="px-3 py-2">
                  <div className="truncate font-medium">{readResourceLabel(row.page, row.resource)}</div>
                  <div className="truncate font-mono text-xs text-muted-foreground">{`${table.module}:${row.resource}`}</div>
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
      </CollapsibleContent>
    </Collapsible>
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
  const asksMfa = cell.scope.step_up || cell.scope.money || cell.scope.fresh_mfa;
  const mfaTitle = cell.scope.fresh_mfa ? t("profiles.freshMfa") : t("profiles.stepUp");
  return (
    <label className="flex w-fit items-center gap-1.5 text-sm" title={title}>
      <Checkbox
        checked={checked || baseline}
        disabled={disabled}
        aria-label={cell.scope.name}
        onCheckedChange={(on) => onToggle(cell.scope.name, on)}
      />
      {labelled && <span className="text-xs">{t(`profiles.actions.${cell.action}`, {defaultValue: cell.action})}</span>}
      {locked && !readOnly && (
        <span title={t("profiles.notHeld")} className="text-muted-foreground">
          <RiLockLine className="size-3.5" aria-hidden />
          <span className="sr-only">{t("profiles.notHeld")}</span>
        </span>
      )}
      {cell.scope.money && (
        <span
          title={t("profiles.money")}
          className="inline-flex items-center rounded border border-warning/30 bg-warning/10 px-1 text-warning"
        >
          <RiCashLine className="size-3" aria-hidden />
          <span className="sr-only">{t("profiles.money")}</span>
        </span>
      )}
      {asksMfa && (
        <span title={mfaTitle} className="inline-flex items-center rounded border px-1 text-muted-foreground">
          <RiShieldCheckLine className="size-3" aria-hidden />
          <span className="sr-only">{mfaTitle}</span>
        </span>
      )}
    </label>
  );
}
