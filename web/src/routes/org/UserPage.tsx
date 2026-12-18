import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useParams} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {KeyRound, LockOpen, ShieldCheck, UserCheck, UserX} from "lucide-react";
import {toast} from "sonner";
import {Button} from "@/components/ui/button";
import {Skeleton} from "@/components/ui/skeleton";
import {DetailList} from "@/components/data/DetailList";
import {EmptyState} from "@/components/data/EmptyState";
import {Section} from "@/components/data/Section";
import {StatusBadge} from "@/components/data/StatusBadge";
import {BackLink, PageHeader} from "@/components/layout/PageHeader";
import {ConfirmAction} from "@/components/ConfirmAction";
import {Field, formatDate} from "@/components/Field";
import {PendingButton} from "@/components/PendingButton";
import {ProblemAlert} from "@/components/ProblemAlert";
import {StepUpNotice} from "@/components/StepUpNotice";
import {kagi} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {ProfilePicker, ScopePicker} from "./AccessPicker";
import {type User, userQuery} from "./queries";
import {ScopeChips} from "./ScopeChips";
import {SecondFactorStatus, UserStatus} from "./UsersPage";

type UserAction =
  | "/v1/users/{user_id}/disable"
  | "/v1/users/{user_id}/enable"
  | "/v1/users/{user_id}/unlock"
  | "/v1/users/{user_id}/mfa/reset";

function isSameList(a: string[], b: string[]): boolean {
  const sorted = b.toSorted();
  return a.length === b.length && a.toSorted().every((value, i) => value === sorted[i]);
}

// UserPage is a person of the organization: who they are, what they can do now, and the access an administrator
// gives them. Disabling, unlocking and resetting the second factor ask first and say what happens.
export function UserPage() {
  const {t} = useTranslation("org");
  const me = useMe();
  const {userId} = useParams({from: "/console/org/users/$userId"});
  const queryClient = useQueryClient();
  const {data: user, error, isPending, refetch} = useQuery(userQuery(userId));

  const store = async (updated: User) => {
    queryClient.setQueryData(userQuery(userId).queryKey, updated);
    await queryClient.invalidateQueries({queryKey: ["kagi", "users"], exact: true});
  };
  const runAction = async (path: UserAction, done: string) => {
    const updated = await readData(kagi.POST(path, {params: {path: {user_id: userId}}}));
    await store(updated);
    toast.success(t(done, {username: updated.username}));
  };

  if (isPending)
    return (
      <div className="grid gap-6">
        <Skeleton className="h-12 w-72" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  if (error)
    return (
      <>
        <BackLink to="/org/users" label={t("team.back")} />
        <ProblemAlert error={error} onRetry={() => void refetch()} className="mt-4" />
      </>
    );

  const username = user.username;
  const effective = user.effective_scopes ?? [];

  return (
    <>
      <PageHeader
        back={<BackLink to="/org/users" label={t("team.back")} />}
        title={user.display_name || username}
        subtitle={user.email || username}
        badges={<UserStatus user={user} />}
        actions={
          <>
            {canCall(me, "kagi.unlockUser") && user.locked && (
              <ConfirmAction
                icon={<LockOpen />}
                label={t("team.unlock")}
                title={t("team.unlockTitle", {username})}
                description={t("team.unlockConfirm", {username})}
                onConfirm={() => runAction("/v1/users/{user_id}/unlock", "team.unlocked")}
              />
            )}
            {canCall(me, "kagi.resetUserMfa") && user.mfa_enrolled && (
              <ConfirmAction
                icon={<KeyRound />}
                label={t("team.resetMfa")}
                title={t("team.resetMfaTitle", {username})}
                description={t("team.resetMfaConfirm", {username})}
                onConfirm={() => runAction("/v1/users/{user_id}/mfa/reset", "team.mfaReset")}
              />
            )}
            {canCall(me, "kagi.enableUser") && !user.enabled && (
              <ConfirmAction
                icon={<UserCheck />}
                label={t("team.enable")}
                title={t("team.enableTitle", {username})}
                description={t("team.enableConfirm", {username})}
                onConfirm={() => runAction("/v1/users/{user_id}/enable", "team.enabledDone")}
              />
            )}
            {canCall(me, "kagi.disableUser") && user.enabled && (
              <ConfirmAction
                destructive
                icon={<UserX />}
                label={t("team.disable")}
                title={t("team.disableTitle", {username})}
                description={t("team.disableConfirm", {username})}
                onConfirm={() => runAction("/v1/users/{user_id}/disable", "team.disabledDone")}
              />
            )}
          </>
        }
      />
      <div className="grid gap-8">
        <DetailList
          items={[
            {label: t("team.username"), value: username, copy: username},
            {label: t("team.email"), value: user.email || "—"},
            {label: t("team.mfa"), value: <SecondFactorStatus user={user} />},
            {
              label: t("team.signIn"),
              value: user.federated ? (
                <StatusBadge tone="info">{t("team.federated")}</StatusBadge>
              ) : (
                t("team.passwordSignIn")
              ),
            },
            {label: t("team.createdAt"), value: formatDate(user.created_at)},
            {label: t("team.userId"), value: user.user_id, copy: user.user_id},
          ]}
        />
        <Section
          title={
            <span className="flex items-baseline gap-2">
              {t("team.effectiveScopes")}
              <span className="text-xs font-normal text-muted-foreground tabular-nums">
                {t("team.effectiveCount", {count: effective.length})}
              </span>
            </span>
          }
          description={t("team.effectiveHint", {name: user.display_name || username})}
          framed
        >
          {effective.length === 0 ? (
            <EmptyState
              icon={ShieldCheck}
              title={t("team.effectiveEmpty")}
              description={t("team.effectiveEmptyHint")}
              className="py-6"
            />
          ) : (
            <ScopeChips scopes={effective} />
          )}
        </Section>
        <AccessSection
          key={JSON.stringify([user.profiles, user.scopes])}
          user={user}
          editable={canCall(me, "kagi.updateUserAccess")}
          onSaved={store}
        />
      </div>
    </>
  );
}

// AccessSection edits a copy of the person's profiles and extra scopes; a new key from the saved person starts the
// copy again.
function AccessSection({
  user,
  editable,
  onSaved,
}: {
  user: User;
  editable: boolean;
  onSaved: (user: User) => Promise<void>;
}) {
  const {t} = useTranslation("org");
  const saved = {profiles: user.profiles ?? [], scopes: user.scopes ?? []};
  const [profiles, setProfiles] = useState(saved.profiles);
  const [scopes, setScopes] = useState(saved.scopes);
  const save = useMutation({
    mutationFn: () =>
      readData(
        kagi.PUT("/v1/users/{user_id}/access", {params: {path: {user_id: user.user_id}}, body: {profiles, scopes}}),
      ),
    onSuccess: async (updated) => {
      await onSaved(updated);
      toast.success(t("team.saved", {username: updated.username}));
    },
  });
  const dirty = !isSameList(profiles, saved.profiles) || !isSameList(scopes, saved.scopes);
  const discard = () => {
    setProfiles(saved.profiles);
    setScopes(saved.scopes);
    save.reset();
  };

  return (
    <Section title={t("team.access")} description={editable ? t("team.accessHint") : t("team.readOnlyAccess")} framed>
      <div className="grid gap-5">
        <Field id="profiles" label={t("team.profiles")}>
          <ProfilePicker value={profiles} onChange={setProfiles} disabled={!editable} />
        </Field>
        <div className="grid gap-1.5">
          <h3 className="text-[13px] font-medium">{t("team.scopes")}</h3>
          <p className="text-xs text-muted-foreground">{t("team.scopesHint")}</p>
          <ScopePicker value={scopes} onChange={setScopes} disabled={!editable} person />
        </div>
        {editable && (
          <div className="grid gap-3 border-t pt-4">
            <StepUpNotice operation="kagi.updateUserAccess" />
            <ProblemAlert error={save.error} />
            <div className="flex flex-wrap justify-end gap-2">
              {dirty && (
                <Button type="button" variant="ghost" onClick={discard} disabled={save.isPending}>
                  {t("team.discard")}
                </Button>
              )}
              <PendingButton pending={save.isPending} onClick={() => save.mutate()}>
                {t("team.save")}
              </PendingButton>
            </div>
          </div>
        )}
      </div>
    </Section>
  );
}
