import {useId, useState} from "react";
import {useInfiniteQuery, useMutation, useQueryClient} from "@tanstack/react-query";
import {useNavigate, useSearch} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import {zodResolver} from "@hookform/resolvers/zod";
import type {TFunction} from "i18next";
import {Controller, useForm} from "react-hook-form";
import {useTranslation} from "react-i18next";
import {
  RiArrowGoBackLine,
  RiBuilding2Line,
  RiCloseLine,
  RiGroupLine,
  RiKey2Line,
  RiUserAddLine,
} from "@remixicon/react";
import {toast} from "sonner";
import {z} from "zod";
import {canCall, useMe} from "@/api/session";
import {DataTable} from "@/components/data/DataTable";
import {EmptyState} from "@/components/data/EmptyState";
import {StatusBadge, type Tone} from "@/components/data/StatusBadge";
import {ConfirmAction} from "@/components/ConfirmAction";
import {CopyField} from "@/components/CopyField";
import {Field, formatDate} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {PageHeader} from "@/components/layout/PageHeader";
import {SearchSelect} from "@/components/Picker";
import {ProblemAlert} from "@/components/ProblemAlert";
import {StepUpNotice} from "@/components/StepUpNotice";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Label} from "@/components/ui/label";
import {RadioGroup, RadioGroupItem} from "@/components/ui/radio-group";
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

const onboardingStatuses: OnboardingStatus[] = ["pending", "expired", "activated", "cancelled"];

const statusTones: Record<OnboardingStatus, Tone> = {
  pending: "info",
  expired: "warning",
  activated: "success",
  cancelled: "neutral",
};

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

interface OnboardingActions {
  canReissue: boolean;
  canCancel: boolean;
  reissue: (person: Onboarding) => Promise<void>;
  cancel: (person: Onboarding) => Promise<void>;
}

// buildOnboardingColumns are the columns of a tenant's onboardings; the actions apply while the first sign-in is
// still to come.
function buildOnboardingColumns(
  t: TFunction<"ops">,
  tc: TFunction,
  actions: OnboardingActions,
): ColumnDef<Onboarding>[] {
  return [
    {
      accessorKey: "username",
      header: t("people.person"),
      enableSorting: true,
      cell: ({row}) => {
        const person = row.original;
        const details = [person.display_name, person.email].filter(Boolean).join(" · ");
        return (
          <span className="grid">
            <span className="font-medium">{person.username}</span>
            {details && <span className="text-xs text-muted-foreground">{details}</span>}
          </span>
        );
      },
    },
    {
      id: "profile",
      accessorFn: (person) => person.profile ?? "",
      header: t("people.profile"),
      enableSorting: true,
      meta: {mono: true},
      cell: ({row}) => row.original.profile ?? "—",
    },
    {
      accessorKey: "status",
      header: t("people.status"),
      enableSorting: true,
      cell: ({row}) => (
        <StatusBadge tone={statusTones[row.original.status]}>{t(`people.statuses.${row.original.status}`)}</StatusBadge>
      ),
    },
    {
      id: "expires_at",
      accessorFn: (person) => person.activated_at ?? person.expires_at,
      header: t("people.expiresAt"),
      enableSorting: true,
      meta: {align: "right", className: "text-muted-foreground"},
      cell: ({row}) =>
        row.original.status === "activated" && row.original.activated_at
          ? t("people.activatedAt", {date: formatDate(row.original.activated_at)})
          : formatDate(row.original.expires_at),
    },
    {
      id: "actions",
      header: tc("table.actions"),
      meta: {align: "right"},
      cell: ({row}) => {
        const person = row.original;
        if (!isOpen(person.status)) return null;
        return (
          <div className="flex justify-end gap-1">
            {actions.canReissue && (
              <ConfirmAction
                size="sm"
                variant="ghost"
                icon={<RiArrowGoBackLine />}
                label={t("people.reissue")}
                title={t("people.reissueTitle", {username: person.username})}
                description={t("people.reissueHint")}
                onConfirm={() => actions.reissue(person)}
              />
            )}
            {actions.canCancel && (
              <ConfirmAction
                destructive
                size="sm"
                variant="ghost"
                icon={<RiCloseLine />}
                label={t("people.cancel")}
                title={t("people.cancelTitle", {username: person.username})}
                description={t("people.cancelHint")}
                onConfirm={() => actions.cancel(person)}
              />
            )}
          </div>
        );
      },
    },
  ];
}

// ClientPeoplePage lets a platform operator onboard the first people of a customer tenant through Kagi's onboarding
// API: a tenant-admin or an auditor with a temporary password shown once, which the first sign-in changes (ADR 29).
export function ClientPeoplePage() {
  const {t} = useTranslation("ops");
  const {t: tc} = useTranslation();
  const me = useMe();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const search: {tenant?: string} = useSearch({strict: false});
  const tenantId = search.tenant ?? "";
  const [issued, setIssued] = useState<Onboarding | null>(null);
  const tenantsList = useInfiniteQuery(tenantsQuery);
  const tenants = (tenantsList.data?.pages.flatMap((page) => page.tenants ?? []) ?? [])
    .filter((tenant) => tenant.status !== "closed")
    .map((tenant) => ({value: tenant.id, label: tenant.name, description: tenant.id}));
  const {data, error, isPending, refetch, fetchNextPage, hasNextPage, isFetchingNextPage} = useInfiniteQuery(
    onboardingsQuery(tenantId),
  );
  const people = data?.pages.flatMap((page) => page.data ?? []) ?? [];
  const refresh = () => queryClient.invalidateQueries({queryKey: onboardingsQuery(tenantId).queryKey});
  const columns = buildOnboardingColumns(t, tc, {
    canReissue: canCall(me, "kagi.reissueTemporaryPassword"),
    canCancel: canCall(me, "kagi.cancelOnboarding"),
    reissue: async (person) => {
      const answer = await reissueTemporaryPassword(tenantId, person.user_id);
      await refresh();
      setIssued(answer);
      toast.success(t("people.reissued"));
    },
    cancel: async (person) => {
      await cancelOnboarding(tenantId, person.user_id);
      await refresh();
      if (issued?.user_id === person.user_id) setIssued(null);
      toast.success(t("people.cancelled"));
    },
  });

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
      <div className="grid gap-6">
        <div className="grid max-w-md gap-2">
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
          <ProblemAlert error={tenantsList.error} onRetry={() => void tenantsList.refetch()} />
        </div>
        {issued?.temporary_password && <IssuedPassword person={issued} onClose={() => setIssued(null)} />}
        {tenantId ? (
          <DataTable
            label={t("people.title")}
            columns={columns}
            data={people}
            isPending={isPending}
            error={error}
            onRetry={() => void refetch()}
            getRowId={(person) => person.user_id}
            search={{
              placeholder: t("people.search"),
              searchText: (person) => [person.username, person.display_name, person.email].filter(Boolean).join(" "),
            }}
            filters={[
              {
                columnId: "status",
                label: t("people.status"),
                options: onboardingStatuses.map((status) => ({value: status, label: t(`people.statuses.${status}`)})),
              },
            ]}
            hasNextPage={hasNextPage}
            isFetchingNextPage={isFetchingNextPage}
            fetchNextPage={fetchNextPage}
            empty={<EmptyState icon={RiGroupLine} title={t("people.empty")} description={t("people.emptyHint")} />}
          />
        ) : (
          <div className="rounded-lg border bg-card">
            <EmptyState
              icon={RiBuilding2Line}
              title={t("people.chooseTenant")}
              description={t("people.chooseTenantHint")}
            />
          </div>
        )}
      </div>
    </>
  );
}

// IssuedPassword shows a temporary password the one time Kagi answers it, with the address to send along.
function IssuedPassword({person, onClose}: {person: Onboarding; onClose: () => void}) {
  const {t} = useTranslation("ops");
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      aria-live="polite"
      className="grid max-w-2xl gap-4 rounded-lg border border-primary/30 bg-card p-4"
    >
      <div className="flex items-start gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-accent text-accent-foreground">
          <RiKey2Line className="size-4" aria-hidden />
        </span>
        <div className="grid gap-1">
          <h2 id={titleId} className="text-[15px] leading-6 font-semibold">
            {t("people.issued", {username: person.username})}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t("people.passwordOnce", {date: formatDate(person.expires_at)})}
          </p>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="issued-password" label={t("people.password")}>
          <CopyField id="issued-password" value={person.temporary_password ?? ""} label={t("people.password")} />
        </Field>
        <Field id="issued-link" label={t("people.link")}>
          <CopyField id="issued-link" value={window.location.origin} label={t("people.link")} />
        </Field>
      </div>
      <div>
        <Button variant="outline" size="sm" onClick={onClose}>
          {t("people.done")}
        </Button>
      </div>
    </section>
  );
}

function CreatePersonDialog({tenantId, onIssued}: {tenantId: string; onIssued: (person: Onboarding) => void}) {
  const {t} = useTranslation("ops");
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
      toast.success(t("people.created"));
      await queryClient.invalidateQueries({queryKey: onboardingsQuery(tenantId).queryKey});
    },
  });
  const errors = form.formState.errors;

  return (
    <FormDialog
      label={t("people.add")}
      description={t("people.addHint")}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) create.reset();
      }}
      pending={create.isPending}
      error={create.error}
      submitLabel={t("people.create")}
      icon={<RiUserAddLine />}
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
      <Field
        id="person-name"
        label={t("people.displayName")}
        optional={t("tenants.optional")}
        error={errors.display_name?.message}
      >
        <Input id="person-name" {...form.register("display_name")} />
      </Field>
      <Field
        id="person-username"
        label={t("people.username")}
        hint={t("people.usernameHint")}
        error={errors.username?.message}
      >
        <Input id="person-username" autoComplete="off" {...form.register("username")} />
      </Field>
      <fieldset className="grid gap-2">
        <legend className="mb-1.5 text-[13px] font-medium">{t("people.profile")}</legend>
        <Controller
          control={form.control}
          name="profile"
          render={({field}) => (
            <RadioGroup value={field.value} onValueChange={field.onChange} className="gap-2">
              {clientProfiles.map((profile) => (
                <Label
                  key={profile}
                  htmlFor={`person-profile-${profile}`}
                  className="flex cursor-pointer items-start gap-3 rounded-md border p-3 font-normal has-data-checked:border-primary/50 has-data-checked:bg-accent/40"
                >
                  <RadioGroupItem id={`person-profile-${profile}`} value={profile} className="mt-0.5" />
                  <span className="grid gap-0.5">
                    <span className="font-mono text-[13px] font-medium">{profile}</span>
                    <span className="text-xs text-muted-foreground">{t(`people.profiles.${profile}`)}</span>
                  </span>
                </Label>
              ))}
            </RadioGroup>
          )}
        />
      </fieldset>
      <StepUpNotice operation="kagi.createOnboardingPerson" />
    </FormDialog>
  );
}
