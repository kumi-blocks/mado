import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Link, useNavigate, useParams} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {ArrowLeft, Trash2} from "lucide-react";
import {toast} from "sonner";
import {Button} from "@/components/ui/button";
import {PendingButton} from "@/components/PendingButton";
import {Card, CardContent, CardHeader, CardTitle} from "@/components/ui/card";
import {Skeleton} from "@/components/ui/skeleton";
import {PageHeader} from "@/components/layout/Shell";
import {ConfirmAction} from "@/components/ConfirmAction";
import {formatDate} from "@/components/Field";
import {notifyProblem, ProblemAlert} from "@/components/ProblemAlert";
import {kagi} from "@/api/client";
import {readData, sendCommand} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {ScopePicker} from "./AccessPicker";
import {type App, appQuery} from "./queries";

export function AppPage() {
  const {t} = useTranslation("org");
  const {t: tc} = useTranslation();
  const me = useMe();
  const navigate = useNavigate();
  const {tenant, appId} = useParams({from: "/t/$tenant/org/apps/$appId"});
  const queryClient = useQueryClient();
  const {data: app, error, isPending} = useQuery(appQuery(appId));

  const remove = async () => {
    try {
      await sendCommand(kagi.DELETE("/v1/apps/{app_id}", {params: {path: {app_id: appId}}}));
    } catch (failure) {
      notifyProblem(failure, tc);
      throw failure;
    }
    toast.success(t("apps.deleted", {name: app?.name}));
    queryClient.removeQueries({queryKey: appQuery(appId).queryKey});
    await queryClient.invalidateQueries({queryKey: ["kagi", "apps"], exact: true});
    await navigate({to: "/t/$tenant/org/apps", params: {tenant}});
  };

  if (isPending) return <Skeleton className="h-64 w-full" />;
  if (error) return <ProblemAlert error={error} />;

  return (
    <>
      <Button variant="ghost" size="sm" asChild className="mb-2">
        <Link to="/t/$tenant/org/apps" params={{tenant}}>
          <ArrowLeft />
          {tc("actions.back")}
        </Link>
      </Button>
      <PageHeader
        title={app.name}
        subtitle={app.client_id}
        actions={
          canCall(me, "kagi.deleteApp") ? (
            <ConfirmAction
              destructive
              icon={<Trash2 />}
              label={tc("actions.delete")}
              description={t("apps.deleteConfirm", {name: app.name})}
              onConfirm={remove}
            />
          ) : undefined
        }
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_2fr]">
        <Card>
          <CardContent className="grid gap-3 pt-6 text-sm">
            <div className="grid grid-cols-[8rem_1fr] gap-2">
              <span className="text-muted-foreground">{t("apps.clientId")}</span>
              <code className="text-xs">{app.client_id}</code>
            </div>
            <div className="grid grid-cols-[8rem_1fr] gap-2">
              <span className="text-muted-foreground">{t("apps.audiences")}</span>
              <span className="font-mono text-xs">{(app.audiences ?? []).join(" ")}</span>
            </div>
            <div className="grid grid-cols-[8rem_1fr] gap-2">
              <span className="text-muted-foreground">{t("apps.createdAt")}</span>
              <span>{formatDate(app.created_at)}</span>
            </div>
          </CardContent>
        </Card>
        <AppScopesCard key={(app.scopes ?? []).join(" ")} app={app} editable={canCall(me, "kagi.replaceAppScopes")} />
      </div>
    </>
  );
}

// AppScopesCard edits a copy of the app's scopes; a new key from the saved app starts the copy again.
function AppScopesCard({app, editable}: {app: App; editable: boolean}) {
  const {t} = useTranslation("org");
  const {t: tc} = useTranslation();
  const queryClient = useQueryClient();
  const [scopes, setScopes] = useState(app.scopes ?? []);
  const save = useMutation({
    mutationFn: () =>
      readData(kagi.PUT("/v1/apps/{app_id}/scopes", {params: {path: {app_id: app.app_id}}, body: {scopes}})),
    onSuccess: async (updated) => {
      queryClient.setQueryData(appQuery(app.app_id).queryKey, updated);
      await queryClient.invalidateQueries({queryKey: ["kagi", "apps"], exact: true});
      toast.success(t("apps.saved"));
    },
    onError: (failure) => notifyProblem(failure, tc),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("apps.scopes")}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <ScopePicker value={scopes} onChange={setScopes} disabled={!editable} />
        {editable && (
          <div>
            <PendingButton pending={save.isPending} onClick={() => save.mutate()}>
              {tc("actions.save")}
            </PendingButton>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
