import {useState} from "react";
import {useInfiniteQuery, useMutation, useQueryClient} from "@tanstack/react-query";
import {useNavigate, useSearch} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import {zodResolver} from "@hookform/resolvers/zod";
import type {TFunction} from "i18next";
import {useForm} from "react-hook-form";
import {useTranslation} from "react-i18next";
import {
  RiArrowGoBackLine,
  RiBuilding2Line,
  RiCloseLine,
  RiGroupLine,
  RiInformationLine,
  RiUserAddLine,
} from "@remixicon/react";
import {toast} from "sonner";
import {z} from "zod";
import {canCall, useMe} from "@/api/session";
import {DataTable} from "@/components/data/DataTable";
import {EmptyState} from "@/components/data/EmptyState";
import {StatusBadge, type Tone} from "@/components/data/StatusBadge";
import {ConfirmAction} from "@/components/ConfirmAction";
import {Field, formatDate} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {PageHeader} from "@/components/layout/PageHeader";
import {SearchSelect} from "@/components/Picker";
import {ProblemAlert} from "@/components/ProblemAlert";
import {StepUpNotice} from "@/components/StepUpNotice";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Input} from "@/components/ui/input";
import {
  cancelInvitation,
  type Invitation,
  type InvitationStatus,
  inviteFirstAdmin,
  invitationsQuery,
  resendInvitation,
  tenantsQuery,
} from "./queries";

const invitationStatuses: InvitationStatus[] = ["pending", "expired", "accepted", "cancelled", "closed"];

const statusTones: Record<InvitationStatus, Tone> = {
  pending: "info",
  expired: "warning",
  accepted: "success",
  cancelled: "neutral",
  closed: "neutral",
};

function buildPersonSchema(t: TFunction<"ops">) {
  return z.object({
    username: z
      .string()
      .min(1, t("people.required"))
      .regex(/^[A-Za-z0-9][A-Za-z0-9._@-]*$/, t("people.usernameFormat")),
    display_name: z.string().trim().max(100),
    email: z.email(t("people.email")),
  });
}

type PersonForm = z.infer<ReturnType<typeof buildPersonSchema>>;

// isResendable says the person has not chosen a password yet; isOpen, that the invitation still counts for the tenant.
function isResendable(status: InvitationStatus) {
  return status === "pending" || status === "expired";
}

function isOpen(status: InvitationStatus) {
  return isResendable(status) || status === "accepted";
}

interface InvitationActions {
  canResend: boolean;
  canCancel: boolean;
  resend: (invitation: Invitation) => Promise<void>;
  cancel: (invitation: Invitation) => Promise<void>;
}

// buildInvitationColumns are the columns of a tenant's invitations; the actions apply until someone enters it.
function buildInvitationColumns(
  t: TFunction<"ops">,
  tc: TFunction,
  actions: InvitationActions,
): ColumnDef<Invitation>[] {
  return [
    {
      accessorKey: "username",
      header: t("people.person"),
      enableSorting: true,
      cell: ({row}) => {
        const invitation = row.original;
        const details = [invitation.display_name, invitation.email].filter(Boolean).join(" · ");
        return (
          <span className="grid">
            <span className="font-medium">{invitation.username}</span>
            {details && <span className="text-xs text-muted-foreground">{details}</span>}
          </span>
        );
      },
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
      accessorKey: "sent_at",
      header: t("people.sentAt"),
      enableSorting: true,
      meta: {align: "right", className: "text-muted-foreground"},
      cell: ({row}) => formatDate(row.original.sent_at),
    },
    {
      accessorKey: "expires_at",
      header: t("people.expiresAt"),
      enableSorting: true,
      meta: {align: "right", className: "text-muted-foreground"},
      cell: ({row}) => (isResendable(row.original.status) ? formatDate(row.original.expires_at) : "—"),
    },
    {
      id: "actions",
      header: tc("table.actions"),
      meta: {align: "right"},
      cell: ({row}) => {
        const invitation = row.original;
        return (
          <div className="flex justify-end gap-1">
            {actions.canResend && isResendable(invitation.status) && (
              <ConfirmAction
                size="sm"
                variant="ghost"
                icon={<RiArrowGoBackLine />}
                label={t("people.resend")}
                title={t("people.resendTitle", {username: invitation.username})}
                description={t("people.resendHint")}
                onConfirm={() => actions.resend(invitation)}
              />
            )}
            {actions.canCancel && isOpen(invitation.status) && (
              <ConfirmAction
                destructive
                size="sm"
                variant="ghost"
                icon={<RiCloseLine />}
                label={t("people.cancel")}
                title={t("people.cancelTitle", {username: invitation.username})}
                description={t("people.cancelHint")}
                onConfirm={() => actions.cancel(invitation)}
              />
            )}
          </div>
        );
      },
    },
  ];
}

// ClientPeoplePage lets a platform operator invite the first administrator of a customer tenant (ADR 42). Kagi emails
// the link, and no answer has it: the console shows only how the invitation goes.
export function ClientPeoplePage() {
  const {t} = useTranslation("ops");
  const {t: tc} = useTranslation();
  const me = useMe();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const search: {tenant?: string} = useSearch({strict: false});
  const tenantId = search.tenant ?? "";
  const tenantsList = useInfiniteQuery(tenantsQuery);
  const tenants = (tenantsList.data?.pages.flatMap((page) => page.tenants ?? []) ?? [])
    .filter((tenant) => tenant.status !== "closed")
    .map((tenant) => ({value: tenant.id, label: tenant.name, description: tenant.id}));
  const {data, error, isPending, refetch, fetchNextPage, hasNextPage, isFetchingNextPage} = useInfiniteQuery(
    invitationsQuery(tenantId),
  );
  const invitations = data?.pages.flatMap((page) => page.data ?? []) ?? [];
  const enteredAt = data?.pages[0]?.entered_at;
  const refresh = () => queryClient.invalidateQueries({queryKey: invitationsQuery(tenantId).queryKey});
  const columns = buildInvitationColumns(t, tc, {
    canResend: !enteredAt && canCall(me, "kagi.resendInvitation"),
    canCancel: !enteredAt && canCall(me, "kagi.cancelInvitation"),
    resend: async (invitation) => {
      await resendInvitation(tenantId, invitation.id);
      await refresh();
      toast.success(t("people.resent"));
    },
    cancel: async (invitation) => {
      await cancelInvitation(tenantId, invitation.id);
      await refresh();
      toast.success(t("people.cancelled"));
    },
  });

  return (
    <>
      <PageHeader
        title={t("people.title")}
        subtitle={t("people.subtitle")}
        actions={
          data && !enteredAt && canCall(me, "kagi.inviteFirstAdmin") ? (
            <InviteDialog tenantId={tenantId} current={invitations.find((i) => isOpen(i.status))} />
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
              onChange={(value) => void navigate({to: "/ops/people", search: value ? {tenant: value} : {}})}
              placeholder={t("people.tenantPlaceholder")}
              searchPlaceholder={t("people.tenantSearch")}
              emptyText={t("people.tenantEmpty")}
            />
          </Field>
          <ProblemAlert error={tenantsList.error} onRetry={() => void tenantsList.refetch()} />
        </div>
        {enteredAt && (
          <Alert className="max-w-2xl">
            <RiInformationLine />
            <AlertDescription className="text-foreground">
              {t("people.entered", {date: formatDate(enteredAt)})}
            </AlertDescription>
          </Alert>
        )}
        {tenantId ? (
          <DataTable
            label={t("people.title")}
            columns={columns}
            data={invitations}
            isPending={isPending}
            error={error}
            onRetry={() => void refetch()}
            getRowId={(invitation) => invitation.id}
            search={{
              placeholder: t("people.search"),
              searchText: (invitation) =>
                [invitation.username, invitation.display_name, invitation.email].filter(Boolean).join(" "),
            }}
            filters={[
              {
                columnId: "status",
                label: t("people.status"),
                options: invitationStatuses.map((status) => ({value: status, label: t(`people.statuses.${status}`)})),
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

function InviteDialog({tenantId, current}: {tenantId: string; current?: Invitation}) {
  const {t} = useTranslation("ops");
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const form = useForm<PersonForm>({
    resolver: zodResolver(buildPersonSchema(t)),
    defaultValues: {username: "", display_name: "", email: ""},
  });
  const invite = useMutation({
    mutationFn: ({display_name, ...body}: PersonForm) =>
      inviteFirstAdmin(tenantId, {...body, display_name: display_name || undefined}),
    onSuccess: async () => {
      setOpen(false);
      form.reset();
      toast.success(t("people.sent"));
      await queryClient.invalidateQueries({queryKey: invitationsQuery(tenantId).queryKey});
    },
  });
  const errors = form.formState.errors;

  return (
    <FormDialog
      label={t("people.invite")}
      description={t("people.inviteHint")}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) invite.reset();
      }}
      pending={invite.isPending}
      error={invite.error}
      submitLabel={t("people.send")}
      icon={<RiUserAddLine />}
      onSubmit={(event) => void form.handleSubmit((body) => invite.mutate(body))(event)}
    >
      {current && (
        <Alert>
          <RiInformationLine />
          <AlertDescription>{t("people.replaces", {username: current.username})}</AlertDescription>
        </Alert>
      )}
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
      <StepUpNotice operation="kagi.inviteFirstAdmin" />
    </FormDialog>
  );
}
