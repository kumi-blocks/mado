import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Link, useParams} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {ArrowLeft} from "lucide-react";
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
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {ProfilePicker, ScopePicker} from "./AccessPicker";
import {type User, userQuery} from "./queries";
import {UserStatus} from "./UsersPage";

export function UserPage() {
  const {t} = useTranslation("org");
  const {t: tc} = useTranslation();
  const me = useMe();
  const {tenant, userId} = useParams({from: "/t/$tenant/org/users/$userId"});
  const queryClient = useQueryClient();
  const {data: user, error, isPending} = useQuery(userQuery(userId));

  const store = async (updated: User) => {
    queryClient.setQueryData(userQuery(userId).queryKey, updated);
    await queryClient.invalidateQueries({queryKey: ["kagi", "users"], exact: true});
  };
  const runAction = (
    path: "/v1/users/{user_id}/disable" | "/v1/users/{user_id}/unlock" | "/v1/users/{user_id}/mfa/reset",
    done: string,
  ) =>
    readData(kagi.POST(path, {params: {path: {user_id: userId}}})).then(
      async (updated) => {
        await store(updated);
        toast.success(t(done, {username: updated.username}));
      },
      (failure: unknown) => {
        notifyProblem(failure, tc);
        throw failure;
      },
    );

  if (isPending) return <Skeleton className="h-64 w-full" />;
  if (error) return <ProblemAlert error={error} />;

  return (
    <>
      <Button variant="ghost" size="sm" asChild className="mb-2">
        <Link to="/t/$tenant/org/users" params={{tenant}}>
          <ArrowLeft />
          {tc("actions.back")}
        </Link>
      </Button>
      <PageHeader
        title={user.display_name || user.username}
        subtitle={user.email || user.username}
        actions={
          <>
            {canCall(me, "kagi.unlockUser") && user.locked && (
              <ConfirmAction
                label={t("team.unlock")}
                description={user.username}
                onConfirm={() => runAction("/v1/users/{user_id}/unlock", "team.unlocked")}
              />
            )}
            {canCall(me, "kagi.resetUserMfa") && user.mfa_enrolled && (
              <ConfirmAction
                label={t("team.resetMfa")}
                description={t("team.resetMfaConfirm", {username: user.username})}
                onConfirm={() => runAction("/v1/users/{user_id}/mfa/reset", "team.mfaReset")}
              />
            )}
            {canCall(me, "kagi.disableUser") && user.enabled && (
              <ConfirmAction
                destructive
                label={t("team.disable")}
                description={t("team.disableConfirm", {username: user.username})}
                onConfirm={() => runAction("/v1/users/{user_id}/disable", "team.disabledDone")}
              />
            )}
          </>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_2fr]">
        <Card>
          <CardContent className="grid gap-3 pt-6 text-sm">
            <Row label={t("team.username")} value={user.username} />
            <Row label={t("team.status")} value={<UserStatus user={user} />} />
            <Row label={t("team.mfa")} value={user.mfa_enrolled ? t("team.mfaEnrolled") : t("team.mfaMissing")} />
            {user.federated && <Row label={t("team.federated")} value="✓" />}
            <Row label={t("team.createdAt")} value={formatDate(user.created_at)} />
            <Row
              label={t("team.effectiveScopes")}
              value={<span className="font-mono text-xs">{(user.effective_scopes ?? []).join(" ")}</span>}
            />
          </CardContent>
        </Card>
        <AccessCard
          key={JSON.stringify([user.profiles, user.scopes])}
          user={user}
          editable={canCall(me, "kagi.updateUserAccess")}
          onSaved={store}
        />
      </div>
    </>
  );
}

function Row({label, value}: {label: string; value: React.ReactNode}) {
  return (
    <div className="grid grid-cols-[8rem_1fr] gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span>{value}</span>
    </div>
  );
}

function AccessCard({
  user,
  editable,
  onSaved,
}: {
  user: User;
  editable: boolean;
  onSaved: (user: User) => Promise<void>;
}) {
  const {t} = useTranslation("org");
  const {t: tc} = useTranslation();
  const [profiles, setProfiles] = useState(user.profiles ?? []);
  const [scopes, setScopes] = useState(user.scopes ?? []);
  const save = useMutation({
    mutationFn: () =>
      readData(
        kagi.PUT("/v1/users/{user_id}/access", {params: {path: {user_id: user.user_id}}, body: {profiles, scopes}}),
      ),
    onSuccess: async (updated) => {
      await onSaved(updated);
      toast.success(t("team.saved"));
    },
    onError: (error) => notifyProblem(error, tc),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("team.access")}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="grid gap-2">
          <h3 className="text-sm font-medium">{t("team.profiles")}</h3>
          <ProfilePicker value={profiles} onChange={setProfiles} disabled={!editable} />
        </div>
        <div className="grid gap-2">
          <h3 className="text-sm font-medium">{t("team.scopes")}</h3>
          <ScopePicker value={scopes} onChange={setScopes} disabled={!editable} />
        </div>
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
