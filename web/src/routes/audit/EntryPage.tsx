import type {ReactNode} from "react";
import {useMutation, useQuery} from "@tanstack/react-query";
import {Link, useParams} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {ArrowLeftIcon, ShieldCheckIcon} from "lucide-react";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";
import {Card, CardContent, CardHeader, CardTitle} from "@/components/ui/card";
import {Skeleton} from "@/components/ui/skeleton";
import {PageHeader} from "@/components/layout/Shell";
import {formatDate} from "@/components/Field";
import {PendingButton} from "@/components/PendingButton";
import {notifyProblem, ProblemAlert} from "@/components/ProblemAlert";
import {kiroku} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {entryQuery} from "./queries";
import {translateAction} from "@/lib/actions";
import {ActorName} from "./ActorName";

export function EntryPage() {
  const {t} = useTranslation("audit");
  const {t: tc} = useTranslation();
  const me = useMe();
  const {tenant, entryId} = useParams({from: "/t/$tenant/audit/entries/$entryId"});
  const {data: entry, error, isPending} = useQuery(entryQuery(entryId));
  const verify = useMutation({
    mutationFn: () =>
      readData(kiroku.GET("/kiroku/v1/entries/{entry_id}/verify", {params: {path: {entry_id: entryId}}})),
    onError: (failure) => notifyProblem(failure, tc),
  });

  if (isPending) return <Skeleton className="h-64 w-full" />;
  if (error) return <ProblemAlert error={error} />;
  const rows: [string, ReactNode][] = [
    [t("trail.occurredAt"), formatDate(entry.occurred_at)],
    [t("trail.actor"), <ActorName key="actor" actor={entry.actor} />],
    [t("trail.target"), `${entry.target.type}:${entry.target.id}`],
    [t("trail.source"), entry.source],
    [t("trail.kind"), t(`trail.${entry.kind === "access" ? "access" : "change"}`)],
    [t("trail.result"), t(`trail.${entry.result === "failure" ? "failure" : "success"}`)],
    [t("trail.errorCode"), entry.error_code ?? ""],
    [t("trail.clientIp"), entry.client_ip ?? ""],
    [t("trail.traceId"), entry.trace_id ?? ""],
    [t("trail.seq"), String(entry.integrity.seq)],
    [t("trail.recordHash"), entry.integrity.record_hash],
  ];
  const result = verify.data;

  return (
    <>
      <Button variant="ghost" size="sm" asChild className="mb-2">
        <Link to="/t/$tenant/audit" params={{tenant}}>
          <ArrowLeftIcon />
          {tc("actions.back")}
        </Link>
      </Button>
      <PageHeader
        title={translateAction(t, entry.action)}
        subtitle={entry.action}
        actions={
          canCall(me, "kiroku.verifyEntry") ? (
            <PendingButton variant="outline" pending={verify.isPending} onClick={() => verify.mutate()}>
              <ShieldCheckIcon />
              {t("trail.verify")}
            </PendingButton>
          ) : undefined
        }
      />
      {result && (
        <Alert variant={result.ok ? "default" : "destructive"} className="mb-6">
          <AlertDescription>
            {result.ok || !result.broken
              ? t("trail.verifyOk", {anchor: t(`trail.${result.anchor}`)})
              : t("trail.verifyBroken", {seq: result.broken.seq, reason: t(`trail.${result.broken.reason}`)})}
          </AlertDescription>
        </Alert>
      )}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardContent className="pt-6">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              {rows
                .filter(([, value]) => value !== "")
                .map(([label, value]) => (
                  <div key={label} className="contents">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="break-all">{value}</dd>
                  </div>
                ))}
            </dl>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("trail.details")}</CardTitle>
          </CardHeader>
          <CardContent>
            <pre className="max-h-96 overflow-auto rounded-md bg-muted p-3 text-xs">
              {JSON.stringify(entry.details, null, 2)}
            </pre>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
