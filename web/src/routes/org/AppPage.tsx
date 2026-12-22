import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useNavigate, useParams} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {RiDeleteBinLine, RiKey2Line} from "@remixicon/react";
import {toast} from "sonner";
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";
import {Skeleton} from "@/components/ui/skeleton";
import {DateTime} from "@/components/data/DateTime";
import {DetailList} from "@/components/data/DetailList";
import {Section} from "@/components/data/Section";
import {BackLink, PageHeader} from "@/components/layout/PageHeader";
import {ConfirmAction} from "@/components/ConfirmAction";
import {formatDate} from "@/components/Field";
import {PendingButton} from "@/components/PendingButton";
import {ProblemAlert} from "@/components/ProblemAlert";
import {SecretReveal} from "@/components/SecretReveal";
import {StepUpNotice} from "@/components/StepUpNotice";
import {kagi} from "@/api/client";
import {readData, sendCommand} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {ScopePicker} from "./AccessPicker";
import {type App, appQuery} from "./queries";

// AppPage is a machine client: its client ID, the audiences of its tokens, the scopes it may ask for and the change of
// its secret.
export function AppPage() {
  const {t} = useTranslation("org");
  const me = useMe();
  const navigate = useNavigate();
  const {appId} = useParams({from: "/console/org/apps/$appId"});
  const queryClient = useQueryClient();
  const {data: app, error, isPending, refetch} = useQuery(appQuery(appId));
  const [secret, setSecret] = useState("");

  const rotate = async () => {
    const {client_secret: issued, ...rotated} = await readData(
      kagi.POST("/v1/apps/{app_id}/secret/rotate", {params: {path: {app_id: appId}}}),
    );
    queryClient.setQueryData(appQuery(appId).queryKey, rotated);
    setSecret(issued);
  };

  const endPrevious = async () => {
    await sendCommand(kagi.DELETE("/v1/apps/{app_id}/secret/previous", {params: {path: {app_id: appId}}}));
    toast.success(t("apps.previousEnded"));
    await queryClient.invalidateQueries({queryKey: appQuery(appId).queryKey});
  };

  const remove = async (name: string) => {
    await sendCommand(kagi.DELETE("/v1/apps/{app_id}", {params: {path: {app_id: appId}}}));
    toast.success(t("apps.deleted", {name}));
    queryClient.removeQueries({queryKey: appQuery(appId).queryKey});
    await queryClient.invalidateQueries({queryKey: ["kagi", "apps"], exact: true});
    await navigate({to: "/org/apps"});
  };

  if (isPending)
    return (
      <div className="grid gap-6">
        <Skeleton className="h-12 w-72" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  if (error)
    return (
      <>
        <BackLink to="/org/apps" label={t("apps.back")} />
        <ProblemAlert error={error} onRetry={() => void refetch()} className="mt-4" />
      </>
    );

  const audiences = app.audiences ?? [];
  return (
    <>
      <PageHeader
        back={<BackLink to="/org/apps" label={t("apps.back")} />}
        title={app.name}
        subtitle={t("apps.subtitle")}
        actions={
          <>
            {canCall(me, "kagi.rotateAppSecret") && (
              <ConfirmAction
                icon={<RiKey2Line />}
                label={t("apps.rotate")}
                title={t("apps.rotateTitle", {name: app.name})}
                description={t(app.previous_secret_expires_at ? "apps.rotateAgainConfirm" : "apps.rotateConfirm")}
                stepUpOperation="kagi.rotateAppSecret"
                onConfirm={rotate}
              />
            )}
            {canCall(me, "kagi.deleteApp") && (
              <ConfirmAction
                destructive
                icon={<RiDeleteBinLine />}
                label={t("apps.delete")}
                title={t("apps.deleteTitle", {name: app.name})}
                description={t("apps.deleteConfirm", {name: app.name})}
                onConfirm={() => remove(app.name)}
              />
            )}
          </>
        }
      />
      <div className="grid gap-8">
        {app.previous_secret_expires_at && (
          <Alert>
            <RiKey2Line />
            <AlertTitle>{t("apps.previousTitle")}</AlertTitle>
            <AlertDescription className="grid justify-items-start gap-3">
              <p>
                {t("apps.previousUntil")} <DateTime value={app.previous_secret_expires_at} />. {t("apps.previousHint")}
              </p>
              {canCall(me, "kagi.endPreviousAppSecret") && (
                <ConfirmAction
                  destructive
                  size="sm"
                  label={t("apps.endPrevious")}
                  title={t("apps.endPreviousTitle")}
                  description={t("apps.endPreviousConfirm", {name: app.name})}
                  stepUpOperation="kagi.endPreviousAppSecret"
                  onConfirm={endPrevious}
                />
              )}
            </AlertDescription>
          </Alert>
        )}
        <DetailList
          items={[
            {label: t("apps.clientId"), value: app.client_id, copy: app.client_id},
            {label: t("apps.audiences"), value: audiences.length > 0 ? audiences.join(", ") : "—", mono: true},
            {label: t("apps.createdAt"), value: formatDate(app.created_at)},
            {label: t("apps.appId"), value: app.app_id, copy: app.app_id},
          ]}
        />
        <AppScopesSection
          key={(app.scopes ?? []).join(" ")}
          app={app}
          editable={canCall(me, "kagi.replaceAppScopes")}
        />
      </div>
      <SecretReveal
        title={t("apps.secretTitle")}
        hint={t("apps.secretRotated")}
        secret={secret}
        onClose={() => setSecret("")}
      />
    </>
  );
}

// AppScopesSection edits a copy of the app's scopes; a new key from the saved app starts the copy again.
function AppScopesSection({app, editable}: {app: App; editable: boolean}) {
  const {t} = useTranslation("org");
  const queryClient = useQueryClient();
  const saved = app.scopes ?? [];
  const [scopes, setScopes] = useState(saved);
  const save = useMutation({
    mutationFn: () =>
      readData(kagi.PUT("/v1/apps/{app_id}/scopes", {params: {path: {app_id: app.app_id}}, body: {scopes}})),
    onSuccess: async (updated) => {
      queryClient.setQueryData(appQuery(app.app_id).queryKey, updated);
      await queryClient.invalidateQueries({queryKey: ["kagi", "apps"], exact: true});
      toast.success(t("apps.saved", {name: updated.name}));
    },
  });
  const dirty = scopes.toSorted().join(" ") !== saved.toSorted().join(" ");

  return (
    <Section
      title={
        <span className="flex items-baseline gap-2">
          {t("apps.scopes")}
          <span className="text-xs font-normal text-muted-foreground tabular-nums">
            {t("apps.scopesCount", {count: scopes.length})}
          </span>
        </span>
      }
      description={t("apps.scopesHint")}
      framed
    >
      <div className="grid gap-4">
        <ScopePicker value={scopes} onChange={setScopes} disabled={!editable} />
        {editable && (
          <div className="grid gap-3 border-t pt-4">
            <StepUpNotice operation="kagi.replaceAppScopes" />
            <ProblemAlert error={save.error} />
            <div className="flex flex-wrap justify-end gap-2">
              {dirty && (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={save.isPending}
                  onClick={() => {
                    setScopes(saved);
                    save.reset();
                  }}
                >
                  {t("team.discard")}
                </Button>
              )}
              <PendingButton pending={save.isPending} onClick={() => save.mutate()}>
                {t("apps.saveScopes")}
              </PendingButton>
            </div>
          </div>
        )}
      </div>
    </Section>
  );
}
