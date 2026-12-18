import {useState} from "react";
import {useInfiniteQuery, useMutation, useQueryClient} from "@tanstack/react-query";
import {useNavigate, useSearch} from "@tanstack/react-router";
import {zodResolver} from "@hookform/resolvers/zod";
import type {TFunction} from "i18next";
import {Controller, useForm} from "react-hook-form";
import {useTranslation} from "react-i18next";
import {RotateCcwIcon, UserPlusIcon, XIcon} from "lucide-react";
import {z} from "zod";
import {canCall, useMe} from "@/api/session";
import {ConfirmAction} from "@/components/ConfirmAction";
import {CopyField} from "@/components/CopyField";
import {Field, formatDate} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {PageHeader} from "@/components/layout/PageHeader";
import {EmptyRow, LoadMore} from "@/components/LoadMore";
import {SearchSelect} from "@/components/Picker";
import {notifyProblem, ProblemAlert} from "@/components/ProblemAlert";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Badge} from "@/components/ui/badge";
import {Button} from "@/components/ui/button";
import {Card, CardContent, CardHeader, CardTitle} from "@/components/ui/card";
import {Input} from "@/components/ui/input";
import {Skeleton} from "@/components/ui/skeleton";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {
  cancelOnboarding,
  createOnboarding,
  type Onboarding,
  type OnboardingStatus,
  onboardingsQuery,
  reissueTemporaryPassword,
  tenantsQuery,
} from "./queries";

const clientProfiles = ["tenant-admin", "auditor"] as const;

const statusVariant = {
  pending: "secondary",
  expired: "destructive",
  activated: "outline",
  cancelled: "outline",
} as const;

function buildPersonSchema(t: TFunction<"ops">) {
  return z.object({
    username: z
      .string()
      .min(1, t("people.required"))
      .regex(/^[A-Za-z0-9][A-Za-z0-9._@-]*$/, t("people.usernameFormat")),
    display_name: z.string().trim().max(100),
    email: z.email(t("people.email")),
    profile: z.enum(clientProfiles),
  });
}

type PersonForm = z.infer<ReturnType<typeof buildPersonSchema>>;

function isOpen(status: OnboardingStatus) {
  return status === "pending" || status === "expired";
}

// ClientPeoplePage lets a platform operator onboard the first people of a customer tenant through Kagi's onboarding
// API: a tenant-admin or an auditor with a temporary password shown once, which the first sign-in changes (ADR 29).
export function ClientPeoplePage() {
  const {t} = useTranslation("ops");
  const me = useMe();
  const navigate = useNavigate();
  const search: {tenant?: string} = useSearch({strict: false});
  const tenantId = search.tenant ?? "";
  const [issued, setIssued] = useState<Onboarding | null>(null);
  const tenantsList = useInfiniteQuery(tenantsQuery);
  const tenants = (tenantsList.data?.pages.flatMap((page) => page.tenants ?? []) ?? [])
    .filter((tenant) => tenant.status !== "closed")
    .map((tenant) => ({value: tenant.id, label: tenant.name, description: tenant.id}));
  const {data, error, isPending, fetchNextPage, hasNextPage, isFetchingNextPage} = useInfiniteQuery(
    onboardingsQuery(tenantId),
  );
  const people = data?.pages.flatMap((page) => page.data ?? []) ?? [];

  return (
    <>
      <PageHeader
        title={t("people.title")}
        subtitle={t("people.subtitle")}
        actions={
          tenantId && canCall(me, "kagi.createOnboardingPerson") ? (
            <CreatePersonDialog tenantId={tenantId} onIssued={setIssued} />
          ) : undefined
        }
      />
      <div className="mb-6 max-w-md">
        <Field id="people-tenant" label={t("people.tenant")}>
          <SearchSelect
            id="people-tenant"
            options={tenants}
            value={tenantId}
            onChange={(value) => {
              setIssued(null);
              void navigate({to: "/ops/people", search: value ? {tenant: value} : {}});
            }}
            placeholder={t("people.tenantPlaceholder")}
            searchPlaceholder={t("people.tenantSearch")}
            emptyText={t("people.tenantEmpty")}
          />
        </Field>
      </div>
      {issued?.temporary_password && <IssuedPassword person={issued} onClose={() => setIssued(null)} />}
      {!tenantId ? (
        <p className="text-sm text-muted-foreground">{t("people.chooseTenant")}</p>
      ) : error ? (
        <ProblemAlert error={error} />
      ) : isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("people.username")}</TableHead>
                <TableHead>{t("people.profile")}</TableHead>
                <TableHead>{t("people.status")}</TableHead>
                <TableHead>{t("people.expiresAt")}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {people.map((person) => (
                <PersonRow key={person.user_id} tenantId={tenantId} person={person} onIssued={setIssued} />
              ))}
              {people.length === 0 && <EmptyRow columns={5} />}
            </TableBody>
          </Table>
          <LoadMore hasMore={hasNextPage} pending={isFetchingNextPage} onLoad={() => void fetchNextPage()} />
        </>
      )}
    </>
  );
}

function PersonRow({
  tenantId,
  person,
  onIssued,
}: {
  tenantId: string;
  person: Onboarding;
  onIssued: (person: Onboarding) => void;
}) {
  const {t} = useTranslation("ops");
  const {t: tc} = useTranslation();
  const me = useMe();
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({queryKey: onboardingsQuery(tenantId).queryKey});
  const run = async (action: () => Promise<Onboarding>) => {
    try {
      const answer = await action();
      await refresh();
      return answer;
    } catch (error) {
      notifyProblem(error, tc);
      throw error;
    }
  };

  return (
    <TableRow>
      <TableCell>
        <span className="font-medium">{person.username}</span>
        {(person.display_name || person.email) && (
          <span className="block text-xs text-muted-foreground">
            {[person.display_name, person.email].filter(Boolean).join(" · ")}
          </span>
        )}
      </TableCell>
      <TableCell>{person.profile ?? "—"}</TableCell>
      <TableCell>
        <Badge variant={statusVariant[person.status]}>{t(`people.statuses.${person.status}`)}</Badge>
      </TableCell>
      <TableCell className="text-xs text-muted-foreground">
        {person.status === "activated" && person.activated_at
          ? t("people.activatedAt", {date: formatDate(person.activated_at)})
          : formatDate(person.expires_at)}
      </TableCell>
      <TableCell className="text-right">
        {isOpen(person.status) && (
          <div className="flex justify-end gap-2">
            {canCall(me, "kagi.reissueTemporaryPassword") && (
              <ConfirmAction
                label={t("people.reissue")}
                description={t("people.reissueHint", {username: person.username})}
                icon={<RotateCcwIcon />}
                onConfirm={() => run(() => reissueTemporaryPassword(tenantId, person.user_id)).then(onIssued)}
              />
            )}
            {canCall(me, "kagi.cancelOnboarding") && (
              <ConfirmAction
                label={t("people.cancel")}
                description={t("people.cancelHint", {username: person.username})}
                icon={<XIcon />}
                destructive
                onConfirm={() => run(() => cancelOnboarding(tenantId, person.user_id))}
              />
            )}
          </div>
        )}
      </TableCell>
    </TableRow>
  );
}

function IssuedPassword({person, onClose}: {person: Onboarding; onClose: () => void}) {
  const {t} = useTranslation("ops");
  const {t: tc} = useTranslation();
  return (
    <Card className="mb-6 max-w-xl border-emerald-600/40">
      <CardHeader>
        <CardTitle className="text-base">{t("people.issued", {username: person.username})}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3 text-sm">
        <Alert>
          <AlertDescription>{t("people.passwordOnce", {date: formatDate(person.expires_at)})}</AlertDescription>
        </Alert>
        <Field id="issued-password" label={t("people.password")}>
          <CopyField value={person.temporary_password ?? ""} label={t("people.password")} />
        </Field>
        <Field id="issued-link" label={t("people.link")}>
          <CopyField value={window.location.origin} label={t("people.link")} />
        </Field>
        <div>
          <Button variant="outline" size="sm" onClick={onClose}>
            {tc("actions.close")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function CreatePersonDialog({tenantId, onIssued}: {tenantId: string; onIssued: (person: Onboarding) => void}) {
  const {t} = useTranslation("ops");
  const {t: tc} = useTranslation();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const form = useForm<PersonForm>({
    resolver: zodResolver(buildPersonSchema(t)),
    defaultValues: {username: "", display_name: "", email: "", profile: "tenant-admin"},
  });
  const create = useMutation({
    mutationFn: ({display_name, ...body}: PersonForm) =>
      createOnboarding(tenantId, {...body, display_name: display_name || undefined}),
    onSuccess: async (person) => {
      onIssued(person);
      setOpen(false);
      form.reset();
      await queryClient.invalidateQueries({queryKey: onboardingsQuery(tenantId).queryKey});
    },
    onError: (error) => notifyProblem(error, tc),
  });
  const errors = form.formState.errors;

  return (
    <FormDialog
      label={t("people.add")}
      description={t("people.mfaHint")}
      open={open}
      onOpenChange={setOpen}
      pending={create.isPending}
      submitLabel={t("people.create")}
      icon={<UserPlusIcon />}
      onSubmit={(event) => void form.handleSubmit((body) => create.mutate(body))(event)}
    >
      <Field
        id="person-email"
        label={t("people.emailLabel")}
        hint={t("people.emailHint")}
        error={errors.email?.message}
      >
        <Input id="person-email" type="email" autoComplete="off" {...form.register("email")} />
      </Field>
      <Field id="person-name" label={t("people.displayName")} error={errors.display_name?.message}>
        <Input id="person-name" {...form.register("display_name")} />
      </Field>
      <Field id="person-username" label={t("people.username")} error={errors.username?.message}>
        <Input id="person-username" autoComplete="off" {...form.register("username")} />
      </Field>
      <Field id="person-profile" label={t("people.profile")}>
        <Controller
          control={form.control}
          name="profile"
          render={({field}) => (
            <SearchSelect
              id="person-profile"
              options={clientProfiles.map((profile) => ({
                value: profile,
                label: profile,
                description: t(`people.profiles.${profile}`),
              }))}
              value={field.value}
              onChange={field.onChange}
              placeholder={t("people.profile")}
              searchPlaceholder={t("people.profile")}
              emptyText={t("people.tenantEmpty")}
            />
          )}
        />
      </Field>
    </FormDialog>
  );
}
