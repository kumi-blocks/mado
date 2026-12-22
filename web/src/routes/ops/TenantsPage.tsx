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
import {type Tenant, type TenantStatus, tenantsQuery} from "./queries";
import {DateTime} from "@/components/data/DateTime";

const statusTones: Record<TenantStatus, Tone> = {
  provisioning: "info",
  active: "success",
  suspended: "warning",
  closed: "neutral",
};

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
      accessorFn: (tenant) => `${tenant.plan.id} v${tenant.plan.version}`,
      header: t("tenants.plan"),
      enableSorting: true,
      cell: ({row}) => (
        <span>
          <span className="font-mono text-[13px]">{row.original.plan.id}</span>
          <span className="text-muted-foreground">{` v${row.original.plan.version}`}</span>
        </span>
      ),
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
const tenantDraftSchema = z.object({key: z.string(), name: z.string(), plan: planChoiceSchema});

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
  const [checked, setChecked] = useState(false);
  useKeepDraft(tenantDraftKey, open ? ({key, name, plan} satisfies TenantDraft) : undefined);
  const create = useMutation({
    mutationFn: () =>
      readData(
        kanri.POST("/kanri/v1/tenants", {
          params: {header: {"Idempotency-Key": key}},
          body: {name: name.trim(), plan_id: plan.planId, plan_version: readPlanVersion(plan)},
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
        if (name.trim() && readPlanVersion(plan)) create.mutate();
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
      <PlanVersionFields
        value={plan}
        onChange={setPlan}
        error={checked && !readPlanVersion(plan) ? t("tenants.required") : undefined}
      />
      <StepUpNotice operation="kanri.createTenant" keepsForm restored={restored !== undefined && !create.isSuccess} />
    </FormDialog>
  );
}
