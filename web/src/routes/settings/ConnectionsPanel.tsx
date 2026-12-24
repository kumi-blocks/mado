import {useId} from "react";
import {useQuery, useQueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {RiLinksLine} from "@remixicon/react";
import {toast} from "sonner";
import {Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle} from "@/components/ui/card";
import {Skeleton} from "@/components/ui/skeleton";
import {DateTime} from "@/components/data/DateTime";
import {EmptyState} from "@/components/data/EmptyState";
import {Section} from "@/components/data/Section";
import {StatusBadge, type Tone} from "@/components/data/StatusBadge";
import {ConfirmAction} from "@/components/ConfirmAction";
import {ProblemAlert} from "@/components/ProblemAlert";
import {kagi} from "@/api/client";
import {readData, sendCommand} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {ScopeChips} from "@/routes/org/ScopeChips";
import {type Connection, connectionsQuery} from "./queries";

const statusTones: Record<Connection["status"], Tone> = {
  available: "neutral",
  active: "success",
  disabled: "warning",
};

// ConnectionsPanel is the services of Kumi that may act in the organization. A person connects each one and can take
// it out at any time (ADR 43 section 7).
export function ConnectionsPanel() {
  const {t} = useTranslation("settings");
  const {data, error, isPending, refetch} = useQuery(connectionsQuery);
  const connections = data?.data ?? [];

  if (isPending) return <Skeleton className="h-32 w-full" />;
  if (error) return <ProblemAlert error={error} onRetry={() => void refetch()} />;
  return (
    <Section title={t("connections.title")} description={t("connections.description")}>
      {connections.length === 0 && (
        <EmptyState icon={RiLinksLine} title={t("connections.empty")} description={t("connections.emptyHint")} />
      )}
      {connections.map((connection) => (
        <ConnectionCard key={connection.service} connection={connection} />
      ))}
    </Section>
  );
}

function ConnectionCard({connection}: {connection: Connection}) {
  const {t} = useTranslation("settings");
  const id = useId();
  const me = useMe();
  const queryClient = useQueryClient();
  const {service, name, status} = connection;
  const path = {params: {path: {service}}};
  const connect = async () => {
    await readData(kagi.PUT("/v1/connections/{service}", path));
    await queryClient.invalidateQueries({queryKey: connectionsQuery.queryKey});
    toast.success(t("connections.connected", {name}));
  };
  const disconnect = async () => {
    await sendCommand(kagi.DELETE("/v1/connections/{service}", path));
    await queryClient.invalidateQueries({queryKey: connectionsQuery.queryKey});
    toast.success(t("connections.disconnected", {name}));
  };
  const connects = status === "available" && canCall(me, "kagi.createConnection");
  const disconnects = status !== "available" && canCall(me, "kagi.deleteConnection");
  const effect = t(`connections.services.${service}.disconnect`, {defaultValue: t("connections.disconnectEffect")});

  return (
    <section aria-labelledby={id}>
      <Card>
        <CardHeader>
          <CardTitle id={id}>{name}</CardTitle>
          <CardDescription className="max-w-prose">
            {t(`connections.services.${service}.purpose`, {defaultValue: t("connections.purpose")})}
          </CardDescription>
          <CardAction>
            <StatusBadge tone={statusTones[status]}>{t(`connections.statuses.${status}`)}</StatusBadge>
          </CardAction>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {status === "disabled" && <p>{t("connections.disabledHint")}</p>}
          <ScopeChips scopes={connection.scopes ?? []} />
          {connection.created_at && (
            <p className="text-muted-foreground">
              {t("connections.since")} <DateTime value={connection.created_at} />
            </p>
          )}
        </CardContent>
        {(connects || disconnects) && (
          <CardFooter>
            {connects && (
              <ConfirmAction
                label={t("connections.connect")}
                title={t("connections.connectTitle", {name})}
                description={t("connections.connectConfirm", {name, scopes: (connection.scopes ?? []).join(", ")})}
                stepUpOperation="kagi.createConnection"
                onConfirm={connect}
              />
            )}
            {disconnects && (
              <ConfirmAction
                destructive
                label={t("connections.disconnect")}
                title={t("connections.disconnectTitle", {name})}
                description={`${effect} ${t("connections.disconnectDelay", {name})}`}
                stepUpOperation="kagi.deleteConnection"
                onConfirm={disconnect}
              />
            )}
          </CardFooter>
        )}
      </Card>
    </section>
  );
}
