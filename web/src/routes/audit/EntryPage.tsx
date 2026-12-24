import type {ReactNode} from "react";
import {useMutation, useQuery} from "@tanstack/react-query";
import {useParams} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {RiLinksLine, RiShieldCheckLine, RiShieldFlashLine} from "@remixicon/react";
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {Card, CardContent, CardDescription, CardHeader, CardTitle} from "@/components/ui/card";
import {Separator} from "@/components/ui/separator";
import {Skeleton} from "@/components/ui/skeleton";
import {DateTime} from "@/components/data/DateTime";
import {DetailList, type DetailItem} from "@/components/data/DetailList";
import {Section} from "@/components/data/Section";
import {StatusBadge} from "@/components/data/StatusBadge";
import {BackLink, PageHeader} from "@/components/layout/PageHeader";
import {CopyButton} from "@/components/CopyField";
import {PendingButton} from "@/components/PendingButton";
import {ProblemAlert} from "@/components/ProblemAlert";
import {kiroku} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {JsonBlock} from "@/routes/events/JsonBlock";
import {entryQuery, isOperatorAct} from "./queries";
import {ActionName} from "./ActionName";
import {ActorName} from "./ActorName";
import {ResultBadge} from "./TrailPage";

function LoadingEntry() {
  return (
    <div className="flex flex-col gap-8" aria-busy>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-7 w-72" />
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <Skeleton className="h-72 lg:col-span-2" />
        <Skeleton className="h-72" />
      </div>
    </div>
  );
}

function HashRow({label, value, children}: {label: string; value?: string; children?: ReactNode}) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 items-start gap-1 font-mono text-xs">
        <span className="min-w-0 break-all">{children ?? value}</span>
        {value && <CopyButton value={value} label={label} />}
      </dd>
    </div>
  );
}

// EntryPage is one entry of the audit trail: who did what to which record, its place in the chain, and its details.
// Verifying checks the entry and every link back to the chain's anchor.
export function EntryPage() {
  const {t} = useTranslation("audit");
  const me = useMe();
  const {entryId} = useParams({from: "/console/audit/entries/$entryId"});
  const {data: entry, error, isPending, refetch} = useQuery(entryQuery(entryId));
  const verify = useMutation({
    mutationFn: () =>
      readData(kiroku.GET("/kiroku/v1/entries/{entry_id}/verify", {params: {path: {entry_id: entryId}}})),
  });
  if (isPending) return <LoadingEntry />;
  if (error) {
    return (
      <>
        <PageHeader back={<BackLink to="/audit" label={t("trail.back")} />} title={t("trail.title")} />
        <ProblemAlert error={error} onRetry={() => void refetch()} />
      </>
    );
  }
  const target = `${entry.target.type}:${entry.target.id}`;
  const summary: DetailItem[] = [
    {label: t("trail.actor"), value: <ActorName actor={entry.actor} isOperator={isOperatorAct(entry)} />},
    {label: t("trail.target"), value: target, copy: target},
    {label: t("trail.occurredAt"), value: <DateTime value={entry.occurred_at} />},
    {label: t("trail.recordedAt"), value: <DateTime value={entry.recorded_at} />},
    {label: t("trail.source"), value: t(`sources.${entry.source}`, entry.source)},
    {label: t("trail.actionCode"), value: entry.action, copy: entry.action},
    ...(entry.error_code ? [{label: t("trail.errorCode"), value: entry.error_code, mono: true}] : []),
    ...(entry.client_ip ? [{label: t("trail.clientIp"), value: entry.client_ip, mono: true}] : []),
    ...(entry.trace_id ? [{label: t("trail.traceId"), value: entry.trace_id, copy: entry.trace_id}] : []),
    {label: t("trail.eventId"), value: entry.event_id, copy: entry.event_id},
  ];
  const result = verify.data;
  const hasDetails = Object.keys(entry.details).length > 0;
  const chain = t(`trail.${entry.chain === "access" ? "access" : "change"}`);
  return (
    <>
      <PageHeader
        back={<BackLink to="/audit" label={t("trail.back")} />}
        title={<ActionName action={entry.action} />}
        subtitle={<DateTime value={entry.occurred_at} />}
        badges={
          <>
            <ResultBadge result={entry.result} />
            <StatusBadge tone="neutral">{t(`trail.${entry.kind === "access" ? "access" : "change"}`)}</StatusBadge>
          </>
        }
        actions={
          canCall(me, "kiroku.verifyEntry") ? (
            <PendingButton variant="outline" pending={verify.isPending} onClick={() => verify.mutate()}>
              {!verify.isPending && <RiShieldCheckLine data-icon="inline-start" />}
              {t("trail.verify")}
            </PendingButton>
          ) : undefined
        }
      />
      <div className="flex flex-col gap-8">
        <ProblemAlert error={verify.error} />
        {result &&
          (result.ok || !result.broken ? (
            <Alert>
              <RiShieldCheckLine className="text-success" />
              <AlertTitle>{t("trail.verifyOkTitle")}</AlertTitle>
              <AlertDescription>{t("trail.verifyOk", {anchor: t(`trail.${result.anchor}`)})}</AlertDescription>
            </Alert>
          ) : (
            <Alert variant="destructive">
              <RiShieldFlashLine />
              <AlertTitle>{t("trail.verifyBrokenTitle")}</AlertTitle>
              <AlertDescription>
                {t("trail.verifyBroken", {seq: result.broken.seq, reason: t(`trail.${result.broken.reason}`)})}
              </AlertDescription>
            </Alert>
          ))}
        <div className="grid items-start gap-8 lg:grid-cols-3">
          <div className="flex min-w-0 flex-col gap-8 lg:col-span-2">
            <DetailList items={summary} />
            <Section title={t("trail.details")} description={t("trail.detailsHint")}>
              {hasDetails ? (
                <JsonBlock title="details" value={entry.details} copyLabel={t("trail.details")} />
              ) : (
                <p className="text-sm text-muted-foreground">{t("trail.noDetails")}</p>
              )}
            </Section>
          </div>
          <Card size="sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <RiLinksLine className="size-4 text-muted-foreground" aria-hidden />
                {t("trail.integrity")}
              </CardTitle>
              <CardDescription>{t("trail.integrityHint")}</CardDescription>
            </CardHeader>
            <CardContent>
              <dl className="flex flex-col gap-3">
                <div className="grid grid-cols-2 gap-3">
                  <HashRow label={t("trail.chain")}>
                    <span className="font-sans text-sm">{chain}</span>
                  </HashRow>
                  <HashRow label={t("trail.seq")}>
                    <span className="text-sm tabular-nums">#{entry.integrity.seq}</span>
                  </HashRow>
                </div>
                <Separator />
                <HashRow label={t("trail.recordHash")} value={entry.integrity.record_hash} />
                <HashRow label={t("trail.prevHash")} value={entry.integrity.prev_hash} />
                <HashRow label={t("trail.dataHash")} value={entry.integrity.data_hash} />
              </dl>
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
