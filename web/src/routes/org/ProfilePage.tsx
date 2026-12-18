import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Link, useNavigate, useParams} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {ArrowLeft} from "lucide-react";
import {toast} from "sonner";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";
import {Card, CardContent, CardHeader, CardTitle} from "@/components/ui/card";
import {Input} from "@/components/ui/input";
import {Skeleton} from "@/components/ui/skeleton";
import {Textarea} from "@/components/ui/textarea";
import {PageHeader} from "@/components/layout/PageHeader";
import {ConfirmAction} from "@/components/ConfirmAction";
import {Field} from "@/components/Field";
import {PendingButton} from "@/components/PendingButton";
import {notifyProblem, ProblemAlert} from "@/components/ProblemAlert";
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

function BackToProfiles() {
  const {t} = useTranslation();
  return (
    <Button variant="ghost" size="sm" asChild className="mb-2">
      <Link to="/org/profiles">
        <ArrowLeft />
        {t("actions.back")}
      </Link>
    </Button>
  );
}

function readInUse(failure: unknown): number | undefined {
  if (!isApiError(failure)) return undefined;
  const count: unknown = Reflect.get(failure.problem, "users_count");
  return typeof count === "number" ? count : undefined;
}

export function NewProfilePage() {
  const {t} = useTranslation("org");
  const {t: tc} = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const create = useMutation({
    mutationFn: (body: ProfileInput) => readData(kagi.POST("/v1/profiles", {body})),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({queryKey: ["kagi", "profiles"]});
      toast.success(t("profiles.created", {name: created.name}));
      await navigate({to: "/org/profiles/$name", params: {name: created.name}});
    },
    onError: (error) => notifyProblem(error, tc),
  });
  return (
    <>
      <BackToProfiles />
      <PageHeader title={t("profiles.new")} subtitle={t("profiles.subtitle")} />
      <ProfileEditor
        draftKey="profile:new"
        operation={"kagi.createProfile"}
        pending={create.isPending}
        onSubmit={(body) => create.mutate(body)}
      />
    </>
  );
}

export function ProfilePage() {
  const {t} = useTranslation("org");
  const {t: tc} = useTranslation();
  const me = useMe();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const {name} = useParams({from: "/console/org/profiles/$name"});
  const {data: profile, error, isPending} = useQuery(profileQuery(name));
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
    onError: (failure) => notifyProblem(failure, tc),
  });

  if (isPending) return <Skeleton className="h-64 w-full" />;
  if (error) return <ProblemAlert error={error} />;

  const editable = profile.kind === "custom" && canCall(me, "kagi.replaceProfile");
  const remove = () =>
    sendCommand(kagi.DELETE("/v1/profiles/{profile_name}", {params: {path: {profile_name: name}}})).then(
      async () => {
        await queryClient.invalidateQueries({queryKey: ["kagi", "profiles"]});
        toast.success(t("profiles.deleted", {name}));
        await navigate({to: "/org/profiles"});
      },
      (failure: unknown) => {
        if (isApiError(failure, PROFILE_IN_USE)) {
          toast.error(t("profiles.inUse", {count: readInUse(failure) ?? profile.users_count, name}));
        } else {
          notifyProblem(failure, tc);
        }
        throw failure;
      },
    );

  return (
    <>
      <BackToProfiles />
      <PageHeader
        title={profile.name}
        subtitle={profile.description}
        actions={
          <>
            <ProfileKind profile={profile} />
            {profile.kind === "custom" && canCall(me, "kagi.deleteProfile") && (
              <ConfirmAction
                destructive
                label={tc("actions.delete")}
                description={
                  profile.users_count > 0
                    ? t("profiles.inUse", {count: profile.users_count, name})
                    : t("profiles.deleteConfirm", {name})
                }
                onConfirm={remove}
              />
            )}
          </>
        }
      />
      {profile.kind === "system" && (
        <Alert className="mb-4">
          <AlertDescription>{t("profiles.systemReadOnly")}</AlertDescription>
        </Alert>
      )}
      <ProfileEditor
        key={JSON.stringify(profile.scopes)}
        profile={profile}
        draftKey={`profile:${name}`}
        readOnly={!editable}
        operation={"kagi.replaceProfile"}
        pending={save.isPending}
        onSubmit={(body) => save.mutate(body)}
      />
    </>
  );
}

interface ProfileEditorProps {
  profile?: TenantProfile;
  draftKey: string;
  readOnly?: boolean;
  operation: string;
  pending: boolean;
  onSubmit: (body: ProfileInput) => void;
}

interface ProfileDraft {
  name: string;
  description: string;
  scopes: string[];
}

function isProfileDraft(value: unknown): value is ProfileDraft {
  return typeof value === "object" && value !== null && "scopes" in value && Array.isArray(value.scopes);
}

// ProfileEditor is the form of a tenant profile: its name once, its description, the grid of scopes and the pages it
// opens. Saving a profile people have says how many first, since it changes the access of all of them at once.
function ProfileEditor({profile, draftKey, readOnly, operation, pending, onSubmit}: ProfileEditorProps) {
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
  const pages = previewPages([...scopes, ...listBaseline(modules)], catalog.data);
  const missing = readOnly ? [] : listMissingScopes(me, scopes);
  const people = profile?.users_count ?? 0;

  const submit = () => {
    setChecked(true);
    if ((creating && !namePattern.test(name)) || scopes.length === 0) return;
    onSubmit({name: creating ? name : (profile?.name ?? ""), description, scopes});
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[2fr_1fr]">
      <div className="grid gap-4">
        <Card>
          <CardContent className="grid gap-4 pt-6">
            {creating && (
              <Field id="profile-name" label={t("profiles.name")} hint={t("profiles.nameFormat")} error={nameError}>
                <Input id="profile-name" value={name} onChange={(event) => setName(event.target.value.trim())} />
              </Field>
            )}
            <Field id="profile-description" label={t("profiles.description")}>
              <Textarea
                id="profile-description"
                value={description}
                disabled={readOnly}
                onChange={(event) => setDescription(event.target.value)}
              />
            </Field>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("profiles.scopes")}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3">
            {scopesError && <p className="text-xs text-destructive">{scopesError}</p>}
            {missing.length > 0 && (
              <Alert>
                <AlertDescription>{t("profiles.keepsNotHeld", {scopes: missing.join(", ")})}</AlertDescription>
              </Alert>
            )}
            <ScopeGrid value={scopes} onChange={setScopes} readOnly={readOnly} />
          </CardContent>
        </Card>
      </div>
      <div className="grid content-start gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("profiles.preview")}</CardTitle>
          </CardHeader>
          <CardContent>
            {pages.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("profiles.previewEmpty")}</p>
            ) : (
              <ul className="grid gap-1 text-sm" aria-label={t("profiles.preview")}>
                {pages.map((page) => (
                  <li key={page.key}>{tc(page.label)}</li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        {!readOnly && (
          <div className="grid gap-3">
            <StepUpNotice operation={operation} />
            {people > 0 ? (
              <ConfirmAction
                label={tc("actions.save")}
                description={t("profiles.changesPeople", {count: people})}
                onConfirm={async () => submit()}
              />
            ) : (
              <PendingButton pending={pending} onClick={submit}>
                {creating ? tc("actions.create") : tc("actions.save")}
              </PendingButton>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
