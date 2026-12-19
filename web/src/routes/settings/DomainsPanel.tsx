import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useForm} from "react-hook-form";
import {zodResolver} from "@hookform/resolvers/zod";
import {z} from "zod";
import {useTranslation} from "react-i18next";
import {RiGlobalLine, RiRefreshLine} from "@remixicon/react";
import {toast} from "sonner";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {Input} from "@/components/ui/input";
import {DataTable} from "@/components/data/DataTable";
import {EmptyState} from "@/components/data/EmptyState";
import {Section} from "@/components/data/Section";
import {StatusBadge, type Tone} from "@/components/data/StatusBadge";
import {ConfirmAction} from "@/components/ConfirmAction";
import {CopyButton} from "@/components/CopyField";
import {FormDialog} from "@/components/FormDialog";
import {PendingButton} from "@/components/PendingButton";
import {notifyProblem} from "@/components/ProblemAlert";
import {StepUpNotice} from "@/components/StepUpNotice";
import {kagi} from "@/api/client";
import {isApiError, readData, sendCommand} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {FormField} from "./FormParts";
import {type IdentityDomain, identityDomainsQuery} from "./queries";

const statusTones: Record<IdentityDomain["status"], Tone> = {
  pending: "warning",
  verified: "success",
  lost: "danger",
};

// buildDomainColumns are the columns of the domains' table; verifying and removing need the write operation.
function buildDomainColumns(
  t: TFunction<"settings">,
  tc: TFunction,
  editable: boolean,
  remove: (domain: IdentityDomain) => Promise<void>,
): ColumnDef<IdentityDomain>[] {
  return [
    {
      accessorKey: "domain",
      header: t("domains.domain"),
      enableSorting: true,
      meta: {mono: true},
    },
    {
      accessorKey: "status",
      header: t("domains.status"),
      cell: ({row}) => (
        <StatusBadge tone={statusTones[row.original.status]}>
          {t(`domains.statuses.${row.original.status}`)}
        </StatusBadge>
      ),
    },
    {
      id: "record",
      header: t("domains.record"),
      cell: ({row}) => <TxtRecord domain={row.original} />,
    },
    {
      id: "actions",
      header: tc("table.actions"),
      meta: {align: "right"},
      cell: ({row}) =>
        editable && (
          <div className="flex justify-end gap-1">
            {row.original.status !== "verified" && <VerifyButton domain={row.original} />}
            <ConfirmAction
              destructive
              size="sm"
              variant="ghost"
              label={tc("actions.delete")}
              title={t("domains.deleteTitle", {domain: row.original.domain})}
              description={t("domains.deleteConfirm")}
              onConfirm={() => remove(row.original)}
            />
          </div>
        ),
    },
  ];
}

// TxtRecord is the record the organization publishes in the domain's DNS, each part with its copy button.
function TxtRecord({domain}: {domain: IdentityDomain}) {
  const {t} = useTranslation("settings");
  return (
    <dl className="grid grid-cols-[auto_1fr] items-center gap-x-2 text-xs">
      <dt className="text-muted-foreground">{t("domains.txtName")}</dt>
      <dd className="flex min-w-0 items-center gap-1">
        <span className="truncate font-mono">{domain.txt_name}</span>
        <CopyButton value={domain.txt_name} label={t("domains.txtName")} />
      </dd>
      <dt className="text-muted-foreground">{t("domains.txtValue")}</dt>
      <dd className="flex min-w-0 items-center gap-1">
        <span className="truncate font-mono">{domain.txt_value}</span>
        <CopyButton value={domain.txt_value} label={t("domains.txtValue")} />
      </dd>
    </dl>
  );
}

// VerifyButton asks Kagi to read the TXT record now; a record not there yet is a toast, as the table stays.
function VerifyButton({domain}: {domain: IdentityDomain}) {
  const {t} = useTranslation("settings");
  const {t: tc} = useTranslation();
  const queryClient = useQueryClient();
  const verify = useMutation({
    mutationFn: () =>
      readData(kagi.POST("/v1/identity-domains/{domain}/verify", {params: {path: {domain: domain.domain}}})),
    onSuccess: async (verified) => {
      await queryClient.invalidateQueries({queryKey: identityDomainsQuery.queryKey});
      toast.success(t("domains.verified", {domain: verified.domain}));
    },
    onError: (failure) => notifyProblem(failure, tc),
  });
  return (
    <PendingButton variant="outline" size="sm" pending={verify.isPending} onClick={() => verify.mutate()}>
      {!verify.isPending && <RiRefreshLine />}
      {t("domains.verify")}
    </PendingButton>
  );
}

// DomainsPanel is the organization's email domains: each one proved through a TXT record before its people can be
// sent to the organization's single sign-on (ADR 34, point 6).
export function DomainsPanel() {
  const {t} = useTranslation("settings");
  const {t: tc} = useTranslation();
  const me = useMe();
  const queryClient = useQueryClient();
  const {data, error, isPending, refetch} = useQuery(identityDomainsQuery);
  const editable = canCall(me, "kagi.claimIdentityDomain");
  const remove = async (domain: IdentityDomain) => {
    await sendCommand(kagi.DELETE("/v1/identity-domains/{domain}", {params: {path: {domain: domain.domain}}}));
    await queryClient.invalidateQueries({queryKey: identityDomainsQuery.queryKey});
    toast.success(t("domains.deleted", {domain: domain.domain}));
  };
  const columns = buildDomainColumns(t, tc, editable, remove);
  return (
    <Section
      title={t("domains.title")}
      description={t("domains.description")}
      actions={editable && <ClaimDomainDialog />}
    >
      {editable && <StepUpNotice operation="kagi.claimIdentityDomain" />}
      <DataTable
        label={t("domains.title")}
        columns={columns}
        data={data?.data ?? []}
        isPending={isPending}
        error={error}
        onRetry={() => void refetch()}
        getRowId={(domain) => domain.domain}
        empty={<EmptyState icon={RiGlobalLine} title={t("domains.empty")} description={t("domains.emptyHint")} />}
      />
    </Section>
  );
}

function buildDomainSchema(t: TFunction<"settings">) {
  return z.object({domain: z.string().refine((domain) => domain.trim() !== "", t("domains.required"))});
}

type DomainDraft = z.infer<ReturnType<typeof buildDomainSchema>>;

function ClaimDomainDialog() {
  const {t} = useTranslation("settings");
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const form = useForm<DomainDraft>({resolver: zodResolver(buildDomainSchema(t)), defaultValues: {domain: ""}});
  const claim = useMutation({
    mutationFn: (name: string) => readData(kagi.POST("/v1/identity-domains", {body: {domain: name}})),
    onSuccess: async (claimed) => {
      await queryClient.invalidateQueries({queryKey: identityDomainsQuery.queryKey});
      toast.success(t("domains.claimed", {domain: claimed.domain}));
      setOpen(false);
      form.reset();
    },
  });
  const fieldError = isApiError(claim.error)
    ? (claim.error.problem.errors ?? []).find((e) => e.field.endsWith("domain"))?.message
    : undefined;
  const error = form.formState.errors.domain?.message ?? fieldError;
  return (
    <FormDialog
      label={t("domains.new")}
      description={t("domains.newHint")}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) claim.reset();
      }}
      pending={claim.isPending}
      error={fieldError ? undefined : claim.error}
      submitLabel={t("domains.claim")}
      onSubmit={(event) => void form.handleSubmit(({domain}) => claim.mutate(domain.trim()))(event)}
    >
      <FormField id="domain-name" label={t("domains.domain")} description={t("domains.domainHint")} error={error}>
        <Input
          id="domain-name"
          placeholder="example.com"
          autoComplete="off"
          className="font-mono"
          aria-invalid={error ? true : undefined}
          {...form.register("domain")}
        />
      </FormField>
    </FormDialog>
  );
}
