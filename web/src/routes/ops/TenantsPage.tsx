import {useState} from "react";
import {useInfiniteQuery, useMutation, useQueryClient} from "@tanstack/react-query";
import {Link, useNavigate} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiAddLine, RiBuilding2Line} from "@remixicon/react";
import {toast} from "sonner";
import {z} from "zod";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Label} from "@/components/ui/label";
import {RadioGroup, RadioGroupItem} from "@/components/ui/radio-group";
import {DataTable} from "@/components/data/DataTable";
import {EmptyState} from "@/components/data/EmptyState";
import {StatusBadge, type Tone} from "@/components/data/StatusBadge";
import {PageHeader} from "@/components/layout/PageHeader";
import {Field} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {StepUpNotice} from "@/components/StepUpNotice";
import {kanri} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {matchDraft, useKeepDraft, useRestoredDraft} from "@/lib/draft";
import {useIdempotencyKey} from "@/lib/idempotency";
import {type PlanChoice, planChoiceSchema, PlanVersionFields, readPlanVersion} from "./PlanVersionFields";
import {ContractEndField, needsContractEnd} from "./ContractEndField";
import {type Tenant, type TenantKind, type TenantStatus, tenantsQuery} from "./queries";
import {DateTime} from "@/components/data/DateTime";

const statusTones: Record<TenantStatus, Tone> = {
  provisioning: "info",
  active: "success",
  suspended: "warning",
  closed: "neutral",
};

const customerKinds = ["saas", "byoc"] as const satisfies TenantKind[];

const tenantStatuses: TenantStatus[] = ["provisioning", "active", "suspended", "closed"];

export function TenantStatusBadge({status}: {status: TenantStatus}) {
  const {t} = useTranslation("ops");
  return <StatusBadge tone={statusTones[status]}>{t(`tenants.${status}`)}</StatusBadge>;
}

// buildTenantColumns are the columns of the tenants' table: the name links to the tenant, its ID under it.
function buildTenantColumns(t: TFunction<"ops">): ColumnDef<Tenant>[] {
  return [
    {
      accessorKey: "name",
      header: t("tenants.name"),
      enableSorting: true,
      cell: ({row}) => (
        <span className="grid">
          <Link to="/ops/tenants/$tenantId" params={{tenantId: row.original.id}} className="w-fit link">
            {row.original.name}
          </Link>
          <span className="font-mono text-xs text-muted-foreground">{row.original.id}</span>
        </span>
      ),
    },
    {
      id: "plan",
      accessorFn: (tenant) => (tenant.plan ? `${tenant.plan.id} v${tenant.plan.version}` : ""),
      header: t("tenants.plan"),
      enableSorting: true,
      cell: ({row}) => (
        <span>
          <span className="font-mono text-[13px]">{row.original.plan?.id}</span>
          <span className="text-muted-foreground">{` v${row.original.plan?.version}`}</span>
        </span>
      ),
    },
    {
      accessorKey: "kind",
      header: t("tenants.kind"),
      enableSorting: true,
      cell: ({row}) => <span className="text-muted-foreground">{t(`tenants.kinds.${row.original.kind}`)}</span>,
    },
    {
      accessorKey: "status",
      header: t("tenants.status"),
      enableSorting: true,
      cell: ({row}) => <TenantStatusBadge status={row.original.status} />,
    },
    {
      accessorKey: "created_at",
      header: t("tenants.createdAt"),
      enableSorting: true,
      meta: {align: "right", className: "text-muted-foreground"},
      cell: ({row}) => <DateTime value={row.original.created_at} />,
    },
  ];
}

const tenantDraftKey = "tenant:new";
const tenantDraftSchema = z.object({
  key: z.string(),
  name: z.string(),
  kind: z.enum(["saas", "byoc"]),
  plan: planChoiceSchema,
  contractEnd: z.string(),
});

type TenantDraft = z.infer<typeof tenantDraftSchema>;

const isTenantDraft = matchDraft(tenantDraftSchema);

export function TenantsPage() {
  const {t} = useTranslation("ops");
  const me = useMe();
  const {data, error, isPending, refetch, fetchNextPage, hasNextPage, isFetchingNextPage} =
    useInfiniteQuery(tenantsQuery);
  const tenants = data?.pages.flatMap((page) => page.tenants ?? []) ?? [];
  const canCreate = canCall(me, "kanri.createTenant") && canCall(me, "kanri.listPlans");
  const none = !isPending && !error && tenants.length === 0;
  const restored = useRestoredDraft(tenantDraftKey, isTenantDraft);
  const [creating, setCreating] = useState(restored !== undefined);
  const createButton = (
    <Button onClick={() => setCreating(true)}>
      <RiAddLine />
      {t("tenants.new")}
    </Button>
  );

  return (
    <>
      <PageHeader
        title={t("tenants.title")}
        subtitle={t("tenants.subtitle")}
        actions={canCreate && !isPending && !none && createButton}
      />
      <DataTable
        label={t("tenants.title")}
        columns={buildTenantColumns(t)}
        data={tenants}
        isPending={isPending}
        error={error}
        onRetry={() => void refetch()}
        getRowId={(tenant) => tenant.id}
        search={{placeholder: t("tenants.search"), searchText: (tenant) => `${tenant.name} ${tenant.id}`}}
        filters={[
          {
            columnId: "status",
            label: t("tenants.status"),
            options: tenantStatuses.map((status) => ({value: status, label: t(`tenants.${status}`)})),
          },
          {
            columnId: "kind",
            label: t("tenants.kind"),
            options: customerKinds.map((kind) => ({value: kind, label: t(`tenants.kinds.${kind}`)})),
          },
        ]}
        initialSort={[{id: "created_at", desc: true}]}
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        fetchNextPage={fetchNextPage}
        empty={
          <EmptyState
            icon={RiBuilding2Line}
            title={t("tenants.empty")}
            description={t("tenants.emptyHint")}
            action={canCreate && createButton}
          />
        }
      />
      {canCreate && <CreateTenantDialog restored={restored} open={creating} onOpenChange={setCreating} />}
    </>
  );
}

interface CreateTenantDialogProps {
  restored?: TenantDraft;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function CreateTenantDialog({restored, open, onOpenChange}: CreateTenantDialogProps) {
  const {t} = useTranslation("ops");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [key, renewKey] = useIdempotencyKey(restored?.key);
  const [name, setName] = useState(restored?.name ?? "");
  const [plan, setPlan] = useState<PlanChoice>(restored?.plan ?? {planId: "", version: ""});
  const [kind, setKind] = useState(restored?.kind ?? "saas");
  const [contractEnd, setContractEnd] = useState(restored?.contractEnd ?? "");
  const [checked, setChecked] = useState(false);
  useKeepDraft(tenantDraftKey, open ? ({key, name, kind, plan, contractEnd} satisfies TenantDraft) : undefined);
  const valid = name.trim() !== "" && readPlanVersion(plan) > 0 && (!needsContractEnd(kind) || contractEnd !== "");
  const create = useMutation({
    mutationFn: () =>
      readData(
        kanri.POST("/kanri/v1/tenants", {
          params: {header: {"Idempotency-Key": key}},
          body: {
            name: name.trim(),
            kind,
            plan_id: plan.planId,
            plan_version: readPlanVersion(plan),
            contract_ends_on: contractEnd || undefined,
          },
        }),
      ),
    onSuccess: async (created) => {
      renewKey();
      onOpenChange(false);
      toast.success(t("tenants.created"), {description: t("tenants.createdHint", {name: created.name})});
      await queryClient.invalidateQueries({queryKey: ["kanri", "tenants"]});
      await navigate({to: "/ops/tenants/$tenantId", params: {tenantId: created.id}});
    },
  });

  return (
    <FormDialog
      label={t("tenants.new")}
      description={t("tenants.newHint")}
      hideTrigger
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) {
          create.reset();
          setChecked(false);
        }
      }}
      pending={create.isPending}
      error={create.error}
      onSubmit={(event) => {
        event.preventDefault();
        setChecked(true);
        if (valid) create.mutate();
      }}
    >
      <Field
        id="tenant-name"
        label={t("tenants.name")}
        hint={t("tenants.nameHint")}
        error={checked && !name.trim() ? t("tenants.required") : undefined}
      >
        <Input id="tenant-name" value={name} onChange={(event) => setName(event.target.value)} />
      </Field>
      <fieldset className="grid gap-1.5">
        <legend className="mb-1.5 text-[13px] font-medium">{t("tenants.kindQuestion")}</legend>
        <RadioGroup
          value={kind}
          onValueChange={(value) => setKind(value === "byoc" ? "byoc" : "saas")}
          className="grid gap-2 sm:grid-cols-2"
        >
          {customerKinds.map((option) => (
            <Label
              key={option}
              htmlFor={`tenant-kind-${option}`}
              className="items-start gap-2.5 rounded-xl border p-3 font-normal has-data-checked:border-primary has-data-checked:bg-primary/5"
            >
              <RadioGroupItem id={`tenant-kind-${option}`} value={option} className="mt-0.5" />
              <span className="grid gap-0.5">
                <span className="font-medium">{t(`tenants.kinds.${option}`)}</span>
                <span className="text-xs text-muted-foreground">{t(`tenants.kindHints.${option}`)}</span>
              </span>
            </Label>
          ))}
        </RadioGroup>
        <p className="text-xs text-muted-foreground">{t("tenants.kindFixed")}</p>
      </fieldset>
      <PlanVersionFields
        value={plan}
        onChange={setPlan}
        error={checked && !readPlanVersion(plan) ? t("tenants.required") : undefined}
      />
      <ContractEndField
        id="tenant-contract-end"
        kind={kind}
        value={contractEnd}
        onChange={setContractEnd}
        checked={checked}
      />
      <StepUpNotice operation="kanri.createTenant" keepsForm restored={restored !== undefined && !create.isSuccess} />
    </FormDialog>
  );
}
