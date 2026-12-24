import type {ReactNode} from "react";
import {useQuery} from "@tanstack/react-query";
import {Link, useParams} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiCheckDoubleLine, RiInformationLine, RiTimeLine} from "@remixicon/react";
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {DataTable} from "@/components/data/DataTable";
import {DateTime} from "@/components/data/DateTime";
import {type DetailItem, DetailList} from "@/components/data/DetailList";
import {EmptyState} from "@/components/data/EmptyState";
import {Section} from "@/components/data/Section";
import {BackLink, PageHeader} from "@/components/layout/PageHeader";
import {ProblemAlert} from "@/components/ProblemAlert";
import {canCall, useMe} from "@/api/session";
import {JsonBlock} from "@/routes/events/JsonBlock";
import {DecisionStatusBadge, EffectBadge, ModeBadge} from "./Badges";
import {ControlAmount} from "./ControlAmount";
import {LoadingRecord} from "./PolicyPage";
import {type DecisionDetail, decisionQuery, type Finding, policyQuery} from "./queries";
import {ReviewSection} from "./ReviewSection";

export function buildFindingColumns<T extends Finding>(t: TFunction<"control">): ColumnDef<T>[] {
  return [
    {id: "code", accessorFn: (finding) => finding.code, header: t("fields.code"), meta: {mono: true}},
    {id: "kind", header: t("findings.kind"), cell: ({row}) => t(`findings.kinds.${row.original.kind}`)},
    {
      id: "reason",
      header: t("findings.reason"),
      cell: ({row}) => t(`findings.reasons.${row.original.reason}`),
    },
    {
      id: "effect",
      header: t("findings.effect"),
      cell: ({row}) => <EffectBadge effect={row.original.effect} />,
    },
  ];
}

function buildRequestItems(t: TFunction<"control">, request: NonNullable<DecisionDetail["request"]>): DetailItem[] {
  const parts = [
    {label: t("request.sourceAccount"), value: request.source?.account},
    {label: t("request.sourceGroup"), value: request.source?.group},
    {label: t("request.destinationAccount"), value: request.destination?.account},
    {label: t("request.destinationGroup"), value: request.destination?.group},
    {label: t("request.initiator"), value: request.initiator?.id},
  ];
  return parts.flatMap(({label, value}) => (value ? [{label, value, copy: value}] : []));
}

function RequestSection({request}: {request: DecisionDetail["request"]}) {
  const {t} = useTranslation("control");
  if (!request) {
    return (
      <Section title={t("request.title")}>
        <p className="text-sm text-muted-foreground">{t("request.gone")}</p>
      </Section>
    );
  }
  const items = buildRequestItems(t, request);
  const metadata = request.metadata ?? {};
  const hasMetadata = Object.keys(metadata).length > 0;
  const dropped = request.dropped_metadata ?? [];
  return (
    <Section title={t("request.title")} description={t("request.hint")}>
      <div className="grid gap-4">
        {items.length > 0 && <DetailList items={items} />}
        {hasMetadata && <JsonBlock title="metadata" value={metadata} copyLabel={t("request.copyMetadata")} />}
        {dropped.length > 0 && (
          <p className="text-sm text-muted-foreground">{t("request.dropped", {keys: dropped.join(", ")})}</p>
        )}
        {items.length === 0 && !hasMetadata && dropped.length === 0 && (
          <p className="text-sm text-muted-foreground">{t("request.bare")}</p>
        )}
      </div>
    </Section>
  );
}

// PolicyOfDecision names the version that decided, and opens it for who may read policies.
function PolicyOfDecision({policy: {id, version}}: {policy: DecisionDetail["policy"]}) {
  const {t} = useTranslation("control");
  const me = useMe();
  const readable = canCall(me, "mamori.getPolicy");
  const {data} = useQuery({...policyQuery(id), enabled: readable});
  const label = t("decisions.policyShown", {name: data?.name ?? id, version});
  if (!readable) return label;
  return (
    <Link
      to="/control/policies/$policyId/versions/$version"
      params={{policyId: id, version: String(version)}}
      className="link"
    >
      {label}
    </Link>
  );
}

export function DecisionPage() {
  const {t} = useTranslation("control");
  const {decisionId} = useParams({from: "/console/control/decisions/$decisionId"});
  return (
    <DecisionRecord
      key={decisionId}
      decisionId={decisionId}
      back={<BackLink to="/control/decisions" label={t("decisions.title")} />}
    />
  );
}

// DecisionRecord is one decision: what the policy said and why, what was asked, what a person answered when it went
// to review, and what became of it.
export function DecisionRecord({decisionId, back}: {decisionId: string; back: ReactNode}) {
  const {t} = useTranslation("control");
  const {data: decision, error, isPending, refetch} = useQuery(decisionQuery(decisionId));
  if (isPending) return <LoadingRecord />;
  if (error) {
    return (
      <>
        <PageHeader back={back} title={t("decisions.one")} />
        <ProblemAlert error={error} onRetry={() => void refetch()} />
      </>
    );
  }
  const {asset, confirmed_amount: confirmed, unguarded} = decision;
  const inReview = decision.status === "in_review";
  const items: DetailItem[] = [
    {label: t("decisions.id"), value: decision.id, copy: decision.id},
    ...(unguarded ? [] : [{label: t("decisions.outcome"), value: <EffectBadge effect={decision.outcome} />}]),
    {label: t("decisions.verdict"), value: <EffectBadge effect={decision.verdict} />},
    {label: t("decisions.policy"), value: <PolicyOfDecision policy={decision.policy} />},
    {label: t("contexts.name"), value: decision.context, mono: true},
    {label: t("decisions.operation"), value: decision.operation, mono: true},
    {label: t("decisions.amount"), value: <ControlAmount minor={decision.amount} asset={asset} />},
    ...(confirmed === undefined
      ? []
      : [{label: t("decisions.confirmedAmount"), value: <ControlAmount minor={confirmed} asset={asset} />}]),
    {label: t("decisions.attempt"), value: decision.attempt},
    {label: t("decisions.client"), value: decision.client_id, copy: decision.client_id},
    {label: t("decisions.key"), value: decision.idempotency_key, copy: decision.idempotency_key},
    ...(unguarded ? [{label: t("decisions.occurredAt"), value: <DateTime value={unguarded.occurred_at} />}] : []),
    {
      label: t(unguarded ? "decisions.reportedAt" : "decisions.createdAt"),
      value: <DateTime value={decision.created_at} />,
    },
    ...(decision.attempt > 1
      ? [{label: t("decisions.decidedAt"), value: <DateTime value={decision.decided_at} />}]
      : []),
    ...(decision.expires_at
      ? [
          {
            label: t(inReview ? "reviews.deadline" : "decisions.expiresAt"),
            value: <DateTime value={decision.expires_at} />,
          },
        ]
      : []),
    ...(decision.settled_at
      ? [{label: t("decisions.settledAt"), value: <DateTime value={decision.settled_at} />}]
      : []),
  ];
  return (
    <>
      <PageHeader
        back={back}
        title={<ControlAmount minor={decision.amount} asset={asset} className="font-sans text-xl" />}
        badges={
          <>
            <DecisionStatusBadge status={decision.status} late={decision.late} />
            <ModeBadge mode={decision.mode} />
          </>
        }
      />
      <div className="grid gap-8">
        {unguarded && (
          <Alert>
            <RiInformationLine />
            <AlertTitle>{t(`decisions.unguarded.${unguarded.reason}`)}</AlertTitle>
            <AlertDescription>{t("decisions.unguardedHint")}</AlertDescription>
          </Alert>
        )}
        {!unguarded && decision.mode !== "enforce" && decision.outcome !== decision.verdict && (
          <Alert>
            <RiInformationLine />
            <AlertTitle>{t(`decisions.wentOn.${decision.verdict}`)}</AlertTitle>
            <AlertDescription>{t("decisions.wentOnHint")}</AlertDescription>
          </Alert>
        )}
        {decision.late && (
          <Alert>
            <RiTimeLine />
            <AlertTitle>{t("decisions.lateTitle")}</AlertTitle>
            <AlertDescription>{t("decisions.lateHint")}</AlertDescription>
          </Alert>
        )}
        {decision.attempt > 1 && (
          <p className="text-sm text-muted-foreground">{t("decisions.attemptHint", {attempt: decision.attempt})}</p>
        )}
        <DetailList items={items} />
        <Section title={t("findings.title")} description={t("findings.hint")}>
          <DataTable
            label={t("findings.title")}
            columns={buildFindingColumns(t)}
            data={decision.findings}
            isPending={false}
            getRowId={(finding) => `${finding.kind}.${finding.code}`}
            empty={
              <EmptyState icon={RiCheckDoubleLine} title={t("findings.empty")} description={t("findings.emptyHint")} />
            }
          />
        </Section>
        <RequestSection request={decision.request} />
        <ReviewSection decision={decision} />
      </div>
    </>
  );
}
