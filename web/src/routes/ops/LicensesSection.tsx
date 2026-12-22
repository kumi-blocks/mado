import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiAlertLine, RiFileShield2Line} from "@remixicon/react";
import {toast} from "sonner";
import {z} from "zod";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Textarea} from "@/components/ui/textarea";
import {DataTable} from "@/components/data/DataTable";
import {DateTime} from "@/components/data/DateTime";
import {EmptyState} from "@/components/data/EmptyState";
import {Section} from "@/components/data/Section";
import {DownloadButton} from "@/components/DownloadButton";
import {Field} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {StepUpNotice} from "@/components/StepUpNotice";
import {canCall, type Me, useMe} from "@/api/session";
import {formatDay} from "@/lib/dates";
import {matchDraft, useKeepDraft, useRestoredDraft} from "@/lib/draft";
import {useIdempotencyKey} from "@/lib/idempotency";
import {LicenseStateBadge} from "@/routes/licenses/LicenseParts";
import {findCurrentLicense} from "@/routes/licenses/queries";
import {IssueLicenseDialog} from "./IssueLicenseDialog";
import {cancelLicense, type License, readPackage, tenantLicensesQuery} from "./licenses";
import type {Tenant} from "./queries";

function isLive(license: License): boolean {
  return license.state === "active" || license.state === "expiring";
}

function buildLicenseColumns(t: TFunction<"ops">, me: Me): ColumnDef<License>[] {
  return [
    {
      accessorKey: "id",
      header: t("licenses.license"),
      cell: ({row}) => (
        <span className="grid">
          <span className="font-mono text-[13px]">{row.original.id}</span>
          <span className="text-xs text-muted-foreground">{t("licenses.key", {kid: row.original.kid})}</span>
        </span>
      ),
    },
    {
      accessorKey: "state",
      header: t("licenses.state"),
      cell: ({row}) => <LicenseStateBadge state={row.original.state} />,
    },
    {
      accessorKey: "created_at",
      header: t("licenses.registered"),
      cell: ({row}) => (
        <span className="grid">
          <DateTime value={row.original.created_at} format="day" className="w-fit" />
          <span className="max-w-64 truncate text-xs text-muted-foreground" title={readReason(row.original)}>
            {readReason(row.original)}
          </span>
        </span>
      ),
    },
    {
      accessorKey: "expires_at",
      header: t("licenses.expires"),
      meta: {align: "right"},
      cell: ({row}) => <DateTime value={row.original.expires_at} format="day" />,
    },
    {
      id: "actions",
      header: () => <span className="sr-only">{t("licenses.actions")}</span>,
      meta: {align: "right"},
      cell: ({row}) => {
        const license = row.original;
        const downloadable = license.state !== "cancelled" && license.state !== "superseded";
        return (
          <span className="inline-flex items-center gap-1">
            {downloadable && canCall(me, "kanri.getLicensePackage") && (
              <DownloadButton
                label={t("licenses.package")}
                size="sm"
                read={() => readPackage(license.tenant_id, license.id)}
              />
            )}
            {isLive(license) && canCall(me, "kanri.cancelLicense") && <CancelLicenseDialog license={license} />}
          </span>
        );
      },
    },
  ];
}

function readReason(license: License): string {
  return license.cancel_reason ?? license.reason;
}

// LicensesSection is the licenses of a tenant that runs its own installation, or of Kumi's own: the operator takes
// the draft, signs it away from here and registers it (ADR 39).
export function LicensesSection({tenant}: {tenant: Tenant}) {
  const {t} = useTranslation("ops");
  const me = useMe();
  const {data, error, isPending, refetch} = useQuery(tenantLicensesQuery(tenant.id));
  const licenses = data?.licenses ?? [];
  const current = findCurrentLicense(licenses);
  const canIssue =
    canCall(me, "kanri.registerLicense") && canCall(me, "kanri.getLicenseDraft") && tenant.status === "active";
  const issue = canIssue && <IssueLicenseDialog tenant={tenant} />;
  return (
    <Section title={t("licenses.title")} description={t("licenses.sectionHint")} actions={licenses.length > 0 && issue}>
      {current && !current.matches_contract && (
        <Alert>
          <RiAlertLine className="text-warning!" />
          <AlertDescription>{t("licenses.contractChanged")}</AlertDescription>
        </Alert>
      )}
      <DataTable
        label={t("licenses.title")}
        columns={buildLicenseColumns(t, me)}
        data={licenses}
        isPending={isPending}
        error={error}
        onRetry={() => void refetch()}
        getRowId={(license) => license.id}
        empty={
          <EmptyState
            icon={RiFileShield2Line}
            title={t("licenses.none")}
            description={t("licenses.noneHint")}
            action={issue}
          />
        }
      />
    </Section>
  );
}

const isCancelDraft = matchDraft(z.object({key: z.string(), reason: z.string()}));

function CancelLicenseDialog({license}: {license: License}) {
  const {t} = useTranslation("ops");
  const queryClient = useQueryClient();
  const draftKey = `cancel-license:${license.id}`;
  const restored = useRestoredDraft(draftKey, isCancelDraft);
  const [open, setOpen] = useState(restored !== undefined);
  const [key, renewKey] = useIdempotencyKey(restored?.key);
  const [reason, setReason] = useState(restored?.reason ?? "");
  const [checked, setChecked] = useState(false);
  useKeepDraft(draftKey, open ? {key, reason} : undefined);
  const cancel = useMutation({
    mutationFn: () => cancelLicense(license.tenant_id, license.id, reason.trim(), key),
    onSuccess: async () => {
      renewKey();
      setOpen(false);
      toast.success(t("licenses.cancelled"));
      await queryClient.invalidateQueries({queryKey: tenantLicensesQuery(license.tenant_id).queryKey});
      await queryClient.invalidateQueries({queryKey: ["kanri", "licenses"]});
    },
  });
  return (
    <FormDialog
      label={t("licenses.cancel")}
      description={t("licenses.cancelHint", {date: formatDay(license.expires_at)})}
      icon={null}
      triggerVariant="ghost"
      triggerSize="sm"
      destructive
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          cancel.reset();
          setChecked(false);
        }
      }}
      pending={cancel.isPending}
      error={cancel.error}
      onSubmit={(event) => {
        event.preventDefault();
        setChecked(true);
        if (reason.trim()) cancel.mutate();
      }}
    >
      <Field
        id="cancel-license-reason"
        label={t("tenants.reason")}
        hint={t("licenses.reasonHint")}
        error={checked && !reason.trim() ? t("tenants.required") : undefined}
      >
        <Textarea id="cancel-license-reason" value={reason} onChange={(event) => setReason(event.target.value)} />
      </Field>
      <StepUpNotice operation="kanri.cancelLicense" keepsForm restored={restored !== undefined && !cancel.isSuccess} />
    </FormDialog>
  );
}
