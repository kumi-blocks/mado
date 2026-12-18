import {useQuery} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {Banknote, ShieldCheck} from "lucide-react";
import {Badge} from "@/components/ui/badge";
import {Checkbox} from "@/components/ui/checkbox";
import {Label} from "@/components/ui/label";
import {Skeleton} from "@/components/ui/skeleton";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {ProblemAlert} from "@/components/ProblemAlert";
import {useMe} from "@/api/session";
import {baseActions, buildScopeTables, type ScopeCell} from "@/lib/scopes";
import {consoleCatalogQuery, scopeCatalogQuery} from "./queries";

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
  const {t} = useTranslation("org");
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
        <section key={table.module} aria-label={table.module}>
          <h3 className="pb-2 text-sm font-semibold">
            {t(`profiles.modules.${table.module}`, {defaultValue: table.module})}
          </h3>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("profiles.page")}</TableHead>
                <TableHead className="w-28">{t("profiles.actions.read")}</TableHead>
                <TableHead className="w-28">{t("profiles.actions.write")}</TableHead>
                <TableHead>{t("profiles.otherActions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {table.rows.map((row) => (
                <TableRow key={row.resource}>
                  <TableCell>
                    <div className="font-medium">{row.page}</div>
                    <div className="text-xs text-muted-foreground">{row.resource}</div>
                  </TableCell>
                  {baseActions.map((action) => {
                    const cell = row.cells.find((c) => c.action === action);
                    return (
                      <TableCell key={action}>
                        {cell && (
                          <ScopeCheckbox
                            cell={cell}
                            checked={selected.has(cell.scope.name)}
                            readOnly={readOnly}
                            onToggle={toggle}
                          />
                        )}
                      </TableCell>
                    );
                  })}
                  <TableCell>
                    <div className="flex flex-wrap gap-3">
                      {row.cells
                        .filter((cell) => !baseActions.includes(cell.action))
                        .map((cell) => (
                          <ScopeCheckbox
                            key={cell.scope.name}
                            cell={cell}
                            labelled
                            checked={selected.has(cell.scope.name)}
                            readOnly={readOnly}
                            onToggle={toggle}
                          />
                        ))}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      ))}
    </div>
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
  const disabled = readOnly || baseline || (notHeld && !checked);
  let title = cell.scope.description;
  if (baseline) title = `${title} — ${t("profiles.baseline")}`;
  else if (notHeld) title = `${title} — ${t("profiles.notHeld")}`;
  return (
    <Label className="flex items-center gap-1.5 font-normal" title={title}>
      <Checkbox
        checked={checked || baseline}
        disabled={disabled}
        aria-label={cell.scope.name}
        onCheckedChange={(on) => onToggle(cell.scope.name, on === true)}
      />
      {labelled && <span className="text-xs">{t(`profiles.actions.${cell.action}`, {defaultValue: cell.action})}</span>}
      {cell.scope.money && (
        <Badge variant="outline" className="gap-1 px-1 text-[10px]" title={t("profiles.money")}>
          <Banknote className="size-3" />
          <span className="sr-only">{t("profiles.money")}</span>
        </Badge>
      )}
      {(cell.scope.step_up || cell.scope.money) && (
        <Badge variant="outline" className="gap-1 px-1 text-[10px]" title={t("profiles.stepUp")}>
          <ShieldCheck className="size-3" />
          <span className="sr-only">{t("profiles.stepUp")}</span>
        </Badge>
      )}
    </Label>
  );
}
