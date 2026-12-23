import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiFilterLine, RiTimerFlashLine} from "@remixicon/react";
import {DataTable} from "@/components/data/DataTable";
import {EmptyState} from "@/components/data/EmptyState";
import {Section} from "@/components/data/Section";
import {EffectBadge} from "./Badges";
import {ControlAmount} from "./ControlAmount";
import {readDeadline} from "./policyDraft";
import type {Limit, PolicyContent, Rule} from "./queries";

function Coded({code, description}: {code: string; description?: string}) {
  return (
    <span className="grid">
      <span className="font-mono text-[13px]">{code}</span>
      {description && <span className="text-xs text-muted-foreground">{description}</span>}
    </span>
  );
}

function buildRuleColumns(t: TFunction<"control">): ColumnDef<Rule>[] {
  return [
    {accessorKey: "code", header: t("fields.code"), cell: ({row}) => <Coded {...row.original} />},
    {
      accessorKey: "expression",
      header: t("rules.expression"),
      meta: {mono: true, className: "text-xs whitespace-pre-wrap break-words"},
    },
    {id: "asset", accessorFn: (rule) => rule.asset ?? t("fields.anyAsset"), header: t("fields.asset")},
    {accessorKey: "effect", header: t("rules.effect"), cell: ({row}) => <EffectBadge effect={row.original.effect} />},
  ];
}

function describeClock(t: TFunction<"control">, {window, timezone = ""}: Limit): string {
  if (!window) return timezone || "—";
  return t("limits.hoursShown", {from: window.from, to: window.to, timezone});
}

function buildLimitColumns(t: TFunction<"control">): ColumnDef<Limit>[] {
  return [
    {accessorKey: "code", header: t("fields.code"), cell: ({row}) => <Coded {...row.original} />},
    {
      accessorKey: "ceiling",
      header: t("limits.ceiling"),
      meta: {align: "right"},
      cell: ({row: {original: limit}}) =>
        limit.measure === "amount" ? (
          <ControlAmount minor={limit.ceiling} asset={limit.asset ?? ""} />
        ) : (
          t("limits.transactionsShown", {number: limit.ceiling, asset: limit.asset ?? t("fields.anyAsset")})
        ),
    },
    {accessorKey: "period", header: t("limits.period"), cell: ({row}) => t(`periods.${row.original.period}`)},
    {id: "per", header: t("limits.per"), cell: ({row}) => (row.original.per ? t(`per.${row.original.per}`) : "—")},
    {
      id: "clock",
      header: t("limits.hours"),
      meta: {className: "text-xs text-muted-foreground"},
      cell: ({row}) => describeClock(t, row.original),
    },
    {
      accessorKey: "on_exceed",
      header: t("limits.onExceed"),
      cell: ({row}) => <EffectBadge effect={row.original.on_exceed} />,
    },
  ];
}

// ContentTables shows the rules, the limits and the deadline of a review of a version, or of a draft the person may not edit.
export function ContentTables({content}: {content: PolicyContent}) {
  const {t} = useTranslation("control");
  const {amount, unit} = readDeadline(content.review_expires_in);
  return (
    <div className="grid gap-8">
      <Section title={t("rules.title")} description={t("rules.hint")}>
        <DataTable
          label={t("rules.title")}
          columns={buildRuleColumns(t)}
          data={content.rules}
          isPending={false}
          getRowId={(rule) => rule.code}
          empty={<EmptyState icon={RiFilterLine} title={t("rules.empty")} />}
        />
      </Section>
      <Section title={t("limits.title")} description={t("limits.hint")}>
        <DataTable
          label={t("limits.title")}
          columns={buildLimitColumns(t)}
          data={content.limits}
          isPending={false}
          getRowId={(limit) => limit.code}
          empty={<EmptyState icon={RiTimerFlashLine} title={t("limits.empty")} />}
        />
      </Section>
      <Section title={t("deadline.title")} description={t("deadline.hint")}>
        <p className="text-sm">{t(`deadline.shown.${unit}`, {count: amount})}</p>
      </Section>
    </div>
  );
}
