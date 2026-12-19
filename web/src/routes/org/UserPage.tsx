import {type ReactNode, useState} from "react";
import {cn} from "cn";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useParams} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {
  RiAlarmWarningLine,
  RiKey2Line,
  RiLinkUnlink,
  RiLinksLine,
  RiLockUnlockLine,
  RiShieldCheckLine,
  RiUserFollowLine,
  RiUserForbidLine,
} from "@remixicon/react";
import {toast} from "sonner";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Badge} from "@/components/ui/badge";
import {Button} from "@/components/ui/button";
import {Card, CardContent} from "@/components/ui/card";
import {Skeleton} from "@/components/ui/skeleton";
import {DateTime} from "@/components/data/DateTime";
import {DetailList} from "@/components/data/DetailList";
import {CopyButton} from "@/components/CopyField";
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
import {readData, sendCommand} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {ProfilePicker, ScopePicker} from "./AccessPicker";
import {type FederatedIdentity, federatedIdentitiesQuery, type User, userQuery} from "./queries";
import {PersonAvatar} from "./RowParts";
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
        title={
          <span className="flex items-center gap-3">
            <PersonAvatar name={user.display_name || username} />
            {user.display_name || username}
          </span>
        }
        subtitle={user.email || username}
        badges={<UserStatus user={user} />}
        actions={
          <>
            {canCall(me, "kagi.unlockUser") && user.locked && (
              <ConfirmAction
                icon={<RiLockUnlockLine />}
                label={t("team.unlock")}
                title={t("team.unlockTitle", {username})}
                description={t("team.unlockConfirm", {username})}
                onConfirm={() => runAction("/v1/users/{user_id}/unlock", "team.unlocked")}
              />
            )}
            {canCall(me, "kagi.resetUserMfa") && user.mfa_enrolled && (
              <ConfirmAction
                icon={<RiKey2Line />}
                label={t("team.resetMfa")}
                title={t("team.resetMfaTitle", {username})}
                description={t("team.resetMfaConfirm", {username})}
                onConfirm={() => runAction("/v1/users/{user_id}/mfa/reset", "team.mfaReset")}
              />
            )}
            {canCall(me, "kagi.updateUserBreakGlass") && <BreakGlassAction user={user} onSaved={store} />}
            {canCall(me, "kagi.enableUser") && !user.enabled && (
              <ConfirmAction
                icon={<RiUserFollowLine />}
                label={t("team.enable")}
                title={t("team.enableTitle", {username})}
                description={t("team.enableConfirm", {username})}
                onConfirm={() => runAction("/v1/users/{user_id}/enable", "team.enabledDone")}
              />
            )}
            {canCall(me, "kagi.disableUser") && user.enabled && (
              <ConfirmAction
                destructive
                icon={<RiUserForbidLine />}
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
        <Card size="sm">
          <CardContent>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 lg:grid-cols-4">
              <SummaryFact label={t("team.username")}>
                <span className="flex items-center gap-1 font-mono text-[13px]">
                  {username}
                  <CopyButton value={username} label={t("team.username")} />
                </span>
              </SummaryFact>
              <SummaryFact label={t("team.mfa")}>
                <SecondFactorStatus user={user} />
              </SummaryFact>
              <SummaryFact label={t("team.signIn")}>
                {user.federated ? (
                  <StatusBadge tone="info">{t("team.federated")}</StatusBadge>
                ) : (
                  t("team.passwordSignIn")
                )}
              </SummaryFact>
              <SummaryFact label={t("team.breakGlass")}>
                {user.break_glass ? (
                  <StatusBadge tone="warning">{t("team.breakGlassOn")}</StatusBadge>
                ) : (
                  t("team.breakGlassOff")
                )}
              </SummaryFact>
              <SummaryFact label={t("team.profiles")}>
                {(user.profiles ?? []).length === 0 ? (
                  <span className="text-muted-foreground">{t("team.noProfiles")}</span>
                ) : (
                  <span className="flex flex-wrap gap-1">
                    {(user.profiles ?? []).map((profile) => (
                      <Badge key={profile} variant="outline" className="font-mono">
                        {profile}
                      </Badge>
                    ))}
                  </span>
                )}
              </SummaryFact>
              <SummaryFact label={t("team.createdAt")}>
                <DateTime value={user.created_at} />
              </SummaryFact>
              <SummaryFact label={t("team.userId")} wide>
                <span className="flex min-w-0 items-center gap-1 font-mono text-[13px]">
                  <span className="truncate">{user.user_id}</span>
                  <CopyButton value={user.user_id} label={t("team.userId")} />
                </span>
              </SummaryFact>
            </dl>
          </CardContent>
        </Card>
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
              icon={RiShieldCheckLine}
              title={t("team.effectiveEmpty")}
              description={t("team.effectiveEmptyHint")}
              className="py-6"
            />
          ) : (
            <ScopeChips scopes={effective} />
          )}
        </Section>
        {canCall(me, "kagi.listFederatedIdentities") && (
          <FederatedIdentitiesSection user={user} unlinkable={canCall(me, "kagi.unlinkFederatedIdentity")} />
        )}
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

function SummaryFact({label, wide, children}: {label: string; wide?: boolean; children: ReactNode}) {
  return (
    <div className={cn("grid min-w-0 content-start gap-1", wide && "col-span-2")}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm">{children}</dd>
    </div>
  );
}

// BreakGlassAction marks the person as the emergency access, which keeps a password when the organization requires
// SSO and always asks the second factor; Kagi refuses to take the mark from the last one (ADR 34, point 4).
function BreakGlassAction({user, onSaved}: {user: User; onSaved: (user: User) => Promise<void>}) {
  const {t} = useTranslation("org");
  const username = user.username;
  const mark = !user.break_glass;
  return (
    <ConfirmAction
      key={mark ? "mark" : "unmark"}
      icon={<RiAlarmWarningLine />}
      destructive={!mark}
      label={mark ? t("team.breakGlassMark") : t("team.breakGlassUnmark")}
      title={mark ? t("team.breakGlassMarkTitle", {username}) : t("team.breakGlassUnmarkTitle", {username})}
      description={mark ? t("team.breakGlassMarkConfirm", {username}) : t("team.breakGlassUnmarkConfirm", {username})}
      onConfirm={async () => {
        const updated = await readData(
          kagi.PUT("/v1/users/{user_id}/break-glass", {
            params: {path: {user_id: user.user_id}},
            body: {break_glass: mark},
          }),
        );
        await onSaved(updated);
        toast.success(mark ? t("team.breakGlassMarked", {username}) : t("team.breakGlassUnmarked", {username}));
      }}
    />
  );
}

function isSameEmail(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

// FederatedIdentitiesSection lists the person's accounts at the organization's identity providers. Kagi never
// changes the person's email by what the provider says, so a different email at the last sign-in shows as a notice.
// Unlinking lets the next sign-in link another account by the rules of the first one (ADR 34, point 2).
function FederatedIdentitiesSection({user, unlinkable}: {user: User; unlinkable: boolean}) {
  const {t} = useTranslation("org");
  const queryClient = useQueryClient();
  const query = federatedIdentitiesQuery(user.user_id);
  const {data, error, isPending, refetch} = useQuery(query);
  const unlink = async (link: FederatedIdentity) => {
    await sendCommand(
      kagi.DELETE("/v1/users/{user_id}/federated-identities/{provider_name}", {
        params: {path: {user_id: user.user_id, provider_name: link.provider}},
      }),
    );
    await queryClient.invalidateQueries({queryKey: query.queryKey});
    toast.success(t("team.unlinked", {provider: link.provider}));
  };

  let body;
  if (isPending) body = <Skeleton className="h-16 w-full" />;
  else if (error) body = <ProblemAlert error={error} onRetry={() => void refetch()} />;
  else if (!data.items?.length)
    body = (
      <EmptyState icon={RiLinksLine} title={t("team.ssoEmpty")} description={t("team.ssoEmptyHint")} className="py-6" />
    );
  else
    body = (
      <ul className="grid gap-4 divide-y [&>li:not(:first-child)]:pt-4">
        {data.items.map((link) => (
          <li key={link.provider} className="grid gap-3">
            <DetailList
              items={[
                {label: t("team.ssoProvider"), value: link.provider, mono: true},
                {label: t("team.ssoEmailAtLink"), value: link.email_at_link},
                {label: t("team.ssoLastEmail"), value: link.last_email},
                {label: t("team.ssoLinkedAt"), value: formatDate(link.linked_at)},
                {label: t("team.ssoLastSeen"), value: formatDate(link.last_seen_at)},
              ]}
            />
            {user.email && link.last_email && !isSameEmail(link.last_email, user.email) && (
              <Alert>
                <AlertDescription>
                  {t("team.ssoEmailChanged", {provider: link.provider, email: link.last_email, current: user.email})}
                </AlertDescription>
              </Alert>
            )}
            {unlinkable && (
              <div>
                <ConfirmAction
                  destructive
                  size="sm"
                  icon={<RiLinkUnlink />}
                  label={t("team.unlink")}
                  title={t("team.unlinkTitle", {provider: link.provider, username: user.username})}
                  description={t("team.unlinkConfirm", {username: user.username})}
                  onConfirm={() => unlink(link)}
                />
              </div>
            )}
          </li>
        ))}
      </ul>
    );
  return (
    <Section title={t("team.sso")} description={t("team.ssoHint")} framed>
      <div className="grid gap-4">
        {unlinkable && !!data?.items?.length && <StepUpNotice operation="kagi.unlinkFederatedIdentity" />}
        {body}
      </div>
    </Section>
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
