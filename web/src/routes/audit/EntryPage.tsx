import {useMutation, useQuery} from "@tanstack/react-query";
import {useParams} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {RiShieldCheckLine, RiShieldFlashLine} from "@remixicon/react";
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {Skeleton} from "@/components/ui/skeleton";
import {DetailList, type DetailItem} from "@/components/data/DetailList";
import {Section} from "@/components/data/Section";
import {StatusBadge} from "@/components/data/StatusBadge";
import {BackLink, PageHeader} from "@/components/layout/PageHeader";
import {formatDate} from "@/components/Field";
import {PendingButton} from "@/components/PendingButton";
import {ProblemAlert} from "@/components/ProblemAlert";
import {kiroku} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {entryQuery} from "./queries";
import {ActionName} from "./ActionName";
import {ActorName} from "./ActorName";
import {ResultBadge} from "./TrailPage";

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

  if (isPending)
    return (
      <div className="grid gap-6">
        <Skeleton className="h-12 w-72" />
        <Skeleton className="h-48 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  if (error)
    return (
      <>
        <BackLink to="/audit" label={t("trail.back")} />
        <ProblemAlert error={error} onRetry={() => void refetch()} className="mt-4" />
      </>
    );

  const target = `${entry.target.type}:${entry.target.id}`;
  const summary: DetailItem[] = [
    {label: t("trail.occurredAt"), value: formatDate(entry.occurred_at)},
    {label: t("trail.actor"), value: <ActorName actor={entry.actor} />},
    {label: t("trail.target"), value: target, copy: target},
    {label: t("trail.source"), value: entry.source},
    {label: t("trail.actionCode"), value: entry.action, copy: entry.action},
    ...(entry.error_code ? [{label: t("trail.errorCode"), value: entry.error_code, mono: true}] : []),
    ...(entry.client_ip ? [{label: t("trail.clientIp"), value: entry.client_ip, mono: true}] : []),
    ...(entry.trace_id ? [{label: t("trail.traceId"), value: entry.trace_id, copy: entry.trace_id}] : []),
    {label: t("trail.eventId"), value: entry.event_id, copy: entry.event_id},
    {label: t("trail.recordedAt"), value: formatDate(entry.recorded_at)},
  ];
  const integrity: DetailItem[] = [
    {label: t("trail.chain"), value: t(`trail.${entry.chain === "access" ? "access" : "change"}`)},
    {label: t("trail.seq"), value: entry.integrity.seq, mono: true},
    {label: t("trail.recordHash"), value: entry.integrity.record_hash, copy: entry.integrity.record_hash},
    {label: t("trail.prevHash"), value: entry.integrity.prev_hash, copy: entry.integrity.prev_hash},
    {label: t("trail.dataHash"), value: entry.integrity.data_hash, copy: entry.integrity.data_hash},
  ];
  const result = verify.data;
  const hasDetails = Object.keys(entry.details).length > 0;

  return (
    <>
      <PageHeader
        back={<BackLink to="/audit" label={t("trail.back")} />}
        title={<ActionName action={entry.action} />}
        subtitle={formatDate(entry.occurred_at)}
        badges={
          <>
            <ResultBadge result={entry.result} />
            <StatusBadge tone="neutral">{t(`trail.${entry.kind === "access" ? "access" : "change"}`)}</StatusBadge>
          </>
        }
        actions={
          canCall(me, "kiroku.verifyEntry") ? (
            <PendingButton variant="outline" pending={verify.isPending} onClick={() => verify.mutate()}>
              <RiShieldCheckLine />
              {t("trail.verify")}
            </PendingButton>
          ) : undefined
        }
      />
      <div className="grid gap-8">
        <ProblemAlert error={verify.error} />
        {result &&
          (result.ok || !result.broken ? (
            <Alert className="border-success/30 text-success">
              <RiShieldCheckLine className="size-4" />
              <AlertTitle>{t("trail.verifyOkTitle")}</AlertTitle>
              <AlertDescription>{t("trail.verifyOk", {anchor: t(`trail.${result.anchor}`)})}</AlertDescription>
            </Alert>
          ) : (
            <Alert variant="destructive">
              <RiShieldFlashLine className="size-4" />
              <AlertTitle>{t("trail.verifyBrokenTitle")}</AlertTitle>
              <AlertDescription>
                {t("trail.verifyBroken", {seq: result.broken.seq, reason: t(`trail.${result.broken.reason}`)})}
              </AlertDescription>
            </Alert>
          ))}
        <DetailList items={summary} />
        <Section title={t("trail.integrity")} description={t("trail.integrityHint")}>
          <DetailList items={integrity} />
        </Section>
        <Section title={t("trail.details")} description={t("trail.detailsHint")} framed>
          {hasDetails ? (
            <pre className="max-h-96 overflow-auto font-mono text-xs leading-5">
              {JSON.stringify(entry.details, null, 2)}
            </pre>
          ) : (
            <p className="text-sm text-muted-foreground">{t("trail.noDetails")}</p>
          )}
        </Section>
      </div>
    </>
  );
}
