import {type ReactNode, useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Link, useNavigate, useParams} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {RiCheckLine, RiDeleteBinLine, RiErrorWarningLine, RiInformationLine} from "@remixicon/react";
import {toast} from "sonner";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Skeleton} from "@/components/ui/skeleton";
import {Textarea} from "@/components/ui/textarea";
import {Card, CardDescription, CardHeader, CardTitle} from "@/components/ui/card";
import {DateTime} from "@/components/data/DateTime";
import {Section} from "@/components/data/Section";
import {BackLink, PageHeader} from "@/components/layout/PageHeader";
import {ConfirmAction} from "@/components/ConfirmAction";
import {Field} from "@/components/Field";
import {PendingButton} from "@/components/PendingButton";
import {ProblemAlert} from "@/components/ProblemAlert";
import {StepUpNotice} from "@/components/StepUpNotice";
import {isApiError, readData, sendCommand} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {kagi} from "@/api/client";
import {useKeepDraft, useRestoredDraft} from "@/lib/draft";
import {dropBaseline, listBaseline, listMissingScopes, previewPages} from "@/lib/scopes";
import {ProfileKind} from "./ProfilesPage";
import {
  consoleCatalogQuery,
  PROFILE_IN_USE,
  profileQuery,
  scopeCatalogQuery,
  type ProfileInput,
  type TenantProfile,
} from "./queries";
import {ScopeGrid} from "./ScopeGrid";

const namePattern = /^[a-z][a-z0-9-]{1,62}$/;

function readInUse(failure: unknown): number | undefined {
  if (!isApiError(failure)) return undefined;
  const count: unknown = Reflect.get(failure.problem, "users_count");
  return typeof count === "number" ? count : undefined;
}

// NewProfilePage builds a tenant profile from the scopes the editor holds, and opens it once Kagi keeps it.
export function NewProfilePage() {
  const {t} = useTranslation("org");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const create = useMutation({
    mutationFn: (body: ProfileInput) => readData(kagi.POST("/v1/profiles", {body})),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({queryKey: ["kagi", "profiles"]});
      toast.success(t("profiles.created", {name: created.name}));
      await navigate({to: "/org/profiles/$name", params: {name: created.name}});
    },
  });
  return (
    <>
      <PageHeader
        back={<BackLink to="/org/profiles" label={t("profiles.back")} />}
        title={t("profiles.new")}
        subtitle={t("profiles.subtitle")}
      />
      <ProfileEditor
        draftKey="profile:new"
        operation="kagi.createProfile"
        pending={create.isPending}
        error={create.error}
        onSubmit={(body) => create.mutateAsync(body)}
      />
    </>
  );
}

// ProfilePage is a profile of the tenant: a system one reads only, a custom one is edited in place and deleted once
// nobody has it.
export function ProfilePage() {
  const {t} = useTranslation("org");
  const me = useMe();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const {name} = useParams({from: "/console/org/profiles/$name"});
  const {data: profile, error, isPending, refetch} = useQuery(profileQuery(name));
  const save = useMutation({
    mutationFn: (body: ProfileInput) =>
      readData(
        kagi.PUT("/v1/profiles/{profile_name}", {
          params: {path: {profile_name: name}},
          body: {description: body.description, scopes: body.scopes},
        }),
      ),
    onSuccess: async (updated) => {
      queryClient.setQueryData(profileQuery(name).queryKey, updated);
      await queryClient.invalidateQueries({queryKey: ["kagi", "profiles"], exact: true});
      toast.success(updated.recompute_pending ? t("profiles.savedPending") : t("profiles.saved"));
    },
  });

  if (isPending)
    return (
      <div className="grid gap-6">
        <Skeleton className="h-12 w-72" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  if (error)
    return (
      <>
        <BackLink to="/org/profiles" label={t("profiles.back")} />
        <ProblemAlert error={error} onRetry={() => void refetch()} className="mt-4" />
      </>
    );

  const editable = profile.kind === "custom" && canCall(me, "kagi.replaceProfile");
  const people = profile.users_count ?? 0;
  const remove = async () => {
    try {
      await sendCommand(kagi.DELETE("/v1/profiles/{profile_name}", {params: {path: {profile_name: name}}}));
    } catch (failure) {
      if (isApiError(failure, PROFILE_IN_USE)) {
        throw new Error(t("profiles.inUse", {count: readInUse(failure) ?? people, name}), {cause: failure});
      }
      throw failure;
    }
    await queryClient.invalidateQueries({queryKey: ["kagi", "profiles"]});
    toast.success(t("profiles.deleted", {name}));
    await navigate({to: "/org/profiles"});
  };

  return (
    <>
      <PageHeader
        back={<BackLink to="/org/profiles" label={t("profiles.back")} />}
        title={profile.name}
        subtitle={profile.description}
        badges={<ProfileKind profile={profile} />}
        actions={
          profile.kind === "custom" && canCall(me, "kagi.deleteProfile") ? (
            <ConfirmAction
              destructive
              icon={<RiDeleteBinLine />}
              label={t("profiles.delete")}
              title={t("profiles.deleteTitle", {name})}
              description={people > 0 ? t("profiles.deleteInUse", {count: people}) : t("profiles.deleteConfirm")}
              onConfirm={remove}
            />
          ) : undefined
        }
      />
      <div className="grid gap-6">
        {profile.kind === "system" && (
          <Alert>
            <RiInformationLine className="size-4" />
            <AlertDescription>{t("profiles.systemReadOnly")}</AlertDescription>
          </Alert>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          <SummaryStat label={t("profiles.summaryPeople")} value={people} />
          <SummaryStat label={t("profiles.summaryScopes")} value={(profile.scopes ?? []).length} />
          {profile.updated_at && (
            <SummaryStat
              label={t("profiles.summaryUpdated")}
              value={<DateTime value={profile.updated_at} format="relative" />}
            />
          )}
        </div>
        <ProfileEditor
          key={JSON.stringify(profile.scopes)}
          profile={profile}
          draftKey={`profile:${name}`}
          readOnly={!editable}
          operation="kagi.replaceProfile"
          pending={save.isPending}
          error={save.error}
          onSubmit={(body) => save.mutateAsync(body)}
        />
      </div>
    </>
  );
}

function SummaryStat({label, value}: {label: string; value: ReactNode}) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-2xl font-semibold tabular-nums">{value}</CardTitle>
      </CardHeader>
    </Card>
  );
}

interface ProfileEditorProps {
  profile?: TenantProfile;
  draftKey: string;
  readOnly?: boolean;
  operation: string;
  pending: boolean;
  error: unknown;
  onSubmit: (body: ProfileInput) => Promise<unknown>;
}

interface ProfileDraft {
  name: string;
  description: string;
  scopes: string[];
}

function isProfileDraft(value: unknown): value is ProfileDraft {
  return typeof value === "object" && value !== null && "scopes" in value && Array.isArray(value.scopes);
}

// ProfileEditor is the form of a tenant profile: its name once, its description, the grid of scopes and, beside
// them, the pages it opens. Saving a profile people have says how many first, since it changes the access of all of
// them at once.
function ProfileEditor({profile, draftKey, readOnly, operation, pending, error, onSubmit}: ProfileEditorProps) {
  const {t} = useTranslation("org");
  const {t: tc} = useTranslation();
  const me = useMe();
  const catalog = useQuery(consoleCatalogQuery);
  const modules = useQuery(scopeCatalogQuery).data?.modules ?? [];
  const restored = useRestoredDraft(draftKey, isProfileDraft);
  const [name, setName] = useState(restored?.name ?? profile?.name ?? "");
  const [description, setDescription] = useState(restored?.description ?? profile?.description ?? "");
  const [chosen, setScopes] = useState<string[]>(restored?.scopes ?? profile?.scopes ?? []);
  const scopes = dropBaseline(modules, chosen);
  const [checked, setChecked] = useState(false);
  useKeepDraft(draftKey, {name, description, scopes} satisfies ProfileDraft);
  const creating = profile === undefined;
  const nameError = checked && creating && !namePattern.test(name) ? t("profiles.nameFormat") : undefined;
  const scopesError = checked && scopes.length === 0 ? t("profiles.scopesRequired") : undefined;
  const pages = previewPages(me, [...scopes, ...listBaseline(modules)], catalog.data);
  const missing = readOnly ? [] : listMissingScopes(me, scopes);
  const people = profile?.users_count ?? 0;

  const submit = async () => {
    setChecked(true);
    if ((creating && !namePattern.test(name)) || scopes.length === 0) return;
    await onSubmit({name: creating ? name : (profile?.name ?? ""), description, scopes});
  };

  return (
    <>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem] xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="grid min-w-0 content-start gap-6">
          <Section framed title={t("profiles.details")}>
            <div className="grid gap-4">
              {creating && (
                <Field id="profile-name" label={t("profiles.name")} hint={t("profiles.nameFormat")} error={nameError}>
                  <Input
                    id="profile-name"
                    autoComplete="off"
                    className="font-mono"
                    value={name}
                    onChange={(event) => setName(event.target.value.trim())}
                  />
                </Field>
              )}
              <Field
                id="profile-description"
                label={t("profiles.description")}
                hint={readOnly ? undefined : t("profiles.descriptionHint")}
              >
                <Textarea
                  id="profile-description"
                  value={description}
                  disabled={readOnly}
                  onChange={(event) => setDescription(event.target.value)}
                />
              </Field>
            </div>
          </Section>
          <Section framed title={t("profiles.scopes")} description={readOnly ? undefined : t("profiles.scopesHint")}>
            <div className="grid gap-4">
              {scopesError && (
                <p role="alert" className="flex items-center gap-1 text-sm text-destructive">
                  <RiErrorWarningLine className="size-4 shrink-0" aria-hidden />
                  {scopesError}
                </p>
              )}
              {missing.length > 0 && (
                <Alert>
                  <RiInformationLine className="size-4" />
                  <AlertDescription>{t("profiles.keepsNotHeld", {scopes: missing.join(", ")})}</AlertDescription>
                </Alert>
              )}
              <ScopeGrid value={scopes} onChange={setScopes} readOnly={readOnly} />
            </div>
          </Section>
        </div>
        <aside className="lg:sticky lg:top-16 lg:self-start">
          <Section
            framed
            title={
              <span className="flex items-baseline gap-2">
                {t("profiles.preview")}
                <span className="text-xs font-normal text-muted-foreground tabular-nums">{pages.length}</span>
              </span>
            }
            description={t("profiles.previewHint")}
          >
            {pages.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("profiles.previewEmpty")}</p>
            ) : (
              <ul className="grid gap-1.5 text-sm" aria-label={t("profiles.preview")}>
                {pages.map((page) => (
                  <li key={page.key} className="flex items-center gap-2">
                    <RiCheckLine aria-hidden className="size-4 shrink-0 text-success" />
                    {tc(page.label)}
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </aside>
      </div>
      {!readOnly && (
        <div className="sticky bottom-0 z-10 -mx-4 mt-6 border-t bg-background/95 px-4 py-3 backdrop-blur md:-mx-8 md:px-8">
          <div className="grid gap-3">
            <StepUpNotice operation={operation} keepsForm restored={restored !== undefined} />
            <ProblemAlert error={error} />
            <div className="flex flex-wrap items-center justify-end gap-2">
              {people > 0 && (
                <p className="mr-auto text-sm text-muted-foreground">{t("profiles.changesPeople", {count: people})}</p>
              )}
              <Button variant="ghost" nativeButton={false} render={<Link to="/org/profiles" />}>
                {tc("actions.cancel")}
              </Button>
              {people > 0 ? (
                <ConfirmAction
                  variant="default"
                  label={tc("actions.save")}
                  title={t("profiles.saveTitle", {name})}
                  description={t("profiles.changesPeople", {count: people})}
                  onConfirm={submit}
                />
              ) : (
                <PendingButton pending={pending} onClick={() => void submit().catch(() => undefined)}>
                  {creating ? tc("actions.create") : tc("actions.save")}
                </PendingButton>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
