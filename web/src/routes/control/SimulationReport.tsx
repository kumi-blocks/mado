import {Link} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiCheckDoubleLine, RiErrorWarningLine, RiFlaskLine, RiInformationLine} from "@remixicon/react";
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";
import {DataTable} from "@/components/data/DataTable";
import {DateTime} from "@/components/data/DateTime";
import {DetailList} from "@/components/data/DetailList";
import {EmptyState} from "@/components/data/EmptyState";
import {Section} from "@/components/data/Section";
import {canCall, useMe} from "@/api/session";
import {EffectBadge} from "./Badges";
import {ControlAmount} from "./ControlAmount";
import {buildFindingColumns} from "./DecisionPage";
import type {AssetReport, SimulationReport} from "./queries";

type VerdictCount = AssetReport["verdicts"][number];
type Change = AssetReport["largest"][number];
type FindingCount = SimulationReport["findings"][number];

const isSame = ({from, to}: VerdictCount) => from === to;

function buildVerdictColumns(t: TFunction<"control">, asset: string): ColumnDef<VerdictCount>[] {
  return [
    {accessorKey: "from", header: t("simulations.from"), cell: ({row}) => <EffectBadge effect={row.original.from} />},
    {
      accessorKey: "to",
      header: t("simulations.to"),
      cell: ({row}) => (
        <span className="flex flex-wrap items-center gap-2">
          <EffectBadge effect={row.original.to} />
          {isSame(row.original) && <span className="text-xs text-muted-foreground">{t("simulations.same")}</span>}
        </span>
      ),
    },
    {
      id: "count",
      accessorFn: ({count}) => count.toLocaleString("en"),
      header: t("simulations.count"),
      meta: {align: "right"},
    },
    {
      accessorKey: "amount",
      header: t("decisions.amount"),
      meta: {align: "right"},
      cell: ({row}) => <ControlAmount minor={row.original.amount} asset={asset} />,
    },
  ];
}

function buildChangeColumns(t: TFunction<"control">, asset: string): ColumnDef<Change>[] {
  return [
    {
      accessorKey: "decided_at",
      header: t("decisions.one"),
      cell: ({row}) => (
        <Link to="/control/decisions/$decisionId" params={{decisionId: row.original.decision_id}} className="link">
          <DateTime value={row.original.decided_at} />
        </Link>
      ),
    },
    {
      accessorKey: "amount",
      header: t("decisions.amount"),
      meta: {align: "right"},
      cell: ({row}) => <ControlAmount minor={row.original.amount} asset={asset} />,
    },
    {accessorKey: "from", header: t("simulations.from"), cell: ({row}) => <EffectBadge effect={row.original.from} />},
    {accessorKey: "to", header: t("simulations.to"), cell: ({row}) => <EffectBadge effect={row.original.to} />},
    {
      id: "why",
      accessorFn: ({findings}) => findings.map(({code}) => code).join(", ") || "—",
      header: t("simulations.why"),
      meta: {mono: true, className: "text-xs whitespace-pre-wrap break-words"},
    },
  ];
}

// AssetSection keeps each asset apart: amounts of two assets never add up.
function AssetSection({report: {asset, decisions, changed, verdicts, largest}}: {report: AssetReport}) {
  const {t} = useTranslation("control");
  return (
    <Section
      title={t("simulations.inAsset", {asset})}
      description={t("simulations.assetSummary", {
        decisions: decisions.toLocaleString("en"),
        changed: changed.toLocaleString("en"),
      })}
    >
      <div className="grid gap-4">
        <DataTable
          label={t("simulations.verdictsIn", {asset})}
          columns={buildVerdictColumns(t, asset)}
          data={verdicts.toSorted((a, b) => Number(isSame(a)) - Number(isSame(b)))}
          isPending={false}
          getRowId={({from, to}) => `${from}.${to}`}
          empty={null}
        />
        {largest.length > 0 && (
          <>
            <h3 className="text-sm font-medium">{t("simulations.largest")}</h3>
            <DataTable
              label={t("simulations.largestIn", {asset})}
              columns={buildChangeColumns(t, asset)}
              data={largest}
              isPending={false}
              getRowId={(change) => change.decision_id}
              empty={null}
            />
          </>
        )}
      </div>
    </Section>
  );
}

function NothingToSimulate({context}: {context: string}) {
  const {t} = useTranslation("control");
  const me = useMe();
  return (
    <EmptyState
      icon={RiFlaskLine}
      title={t("simulations.nothing")}
      description={t("simulations.nothingHint", {context})}
      action={
        canCall(me, "mamori.listContexts") && (
          <Button variant="outline" nativeButton={false} render={<Link to="/control/contexts" />}>
            {t("simulations.openContexts")}
          </Button>
        )
      }
    />
  );
}

export function ReportSections({context, report}: {context: string; report: SimulationReport}) {
  const {t} = useTranslation("control");
  const partial = report.without_data > 0;
  if (report.decisions === 0 && !partial) return <NothingToSimulate context={context} />;
  return (
    <>
      <Section title={t("simulations.report")}>
        <div className="grid gap-4">
          <DetailList
            items={[
              {label: t("simulations.decisions"), value: report.decisions.toLocaleString("en")},
              {label: t("simulations.changed"), value: report.changed.toLocaleString("en")},
              ...(partial
                ? [{label: t("simulations.withoutData"), value: report.without_data.toLocaleString("en")}]
                : []),
            ]}
          />
          {partial && (
            <Alert>
              <RiErrorWarningLine />
              <AlertTitle>{t("simulations.partial", {count: report.without_data})}</AlertTitle>
              <AlertDescription>
                {report.missing_metadata.length > 0
                  ? t("simulations.partialHint", {keys: report.missing_metadata.join(", ")})
                  : t("simulations.partialAllHint")}
              </AlertDescription>
            </Alert>
          )}
          <Alert role="note">
            <RiInformationLine />
            <AlertTitle>{t("simulations.limitsTitle")}</AlertTitle>
            <AlertDescription>{t("simulations.limitsHint")}</AlertDescription>
          </Alert>
        </div>
      </Section>
      {report.assets.map((asset) => (
        <AssetSection key={asset.asset} report={asset} />
      ))}
      <Section title={t("simulations.findings")} description={t("simulations.findingsHint")}>
        <DataTable
          label={t("simulations.findings")}
          columns={[
            ...buildFindingColumns<FindingCount>(t),
            {
              id: "count",
              accessorFn: ({count}) => count.toLocaleString("en"),
              header: t("simulations.count"),
              meta: {align: "right"},
            },
          ]}
          data={report.findings}
          isPending={false}
          getRowId={({kind, code, effect, reason}) => `${kind}.${code}.${effect}.${reason}`}
          empty={
            <EmptyState
              icon={RiCheckDoubleLine}
              title={t("simulations.noFindings")}
              description={t("simulations.noFindingsHint")}
            />
          }
        />
      </Section>
    </>
  );
}
