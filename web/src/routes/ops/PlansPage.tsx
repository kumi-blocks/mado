import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Link, useNavigate} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import {zodResolver} from "@hookform/resolvers/zod";
import type {TFunction} from "i18next";
import {useForm, useWatch} from "react-hook-form";
import {useTranslation} from "react-i18next";
import {RiAddLine, RiStackLine} from "@remixicon/react";
import {toast} from "sonner";
import {z} from "zod";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {DataTable} from "@/components/data/DataTable";
import {EmptyState} from "@/components/data/EmptyState";
import {PageHeader} from "@/components/layout/PageHeader";
import {Field} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {StepUpNotice} from "@/components/StepUpNotice";
import {canCall, useMe} from "@/api/session";
import {matchDraft, useKeepDraft, useRestoredDraft} from "@/lib/draft";
import {useIdempotencyKey} from "@/lib/idempotency";
import {createPlan, type Plan, plansQuery} from "./queries";
import {DateTime} from "@/components/data/DateTime";

// buildPlanColumns are the columns of the plans' table: the ID the API knows a plan by, then its name and versions.
function buildPlanColumns(t: TFunction<"ops">): ColumnDef<Plan>[] {
  return [
    {
      accessorKey: "id",
      header: t("plans.id"),
      enableSorting: true,
      meta: {mono: true},
      cell: ({row}) => (
        <Link to="/ops/plans/$planId" params={{planId: row.original.id}} className="link">
          {row.original.id}
        </Link>
      ),
    },
    {
      accessorKey: "name",
      header: t("plans.name"),
      enableSorting: true,
      cell: ({row}) => <span className="font-medium">{row.original.name}</span>,
    },
    {
      accessorKey: "latest_version",
      header: t("plans.latestVersion"),
      enableSorting: true,
      meta: {align: "right"},
      cell: ({row}) =>
        row.original.latest_version > 0 ? (
          row.original.latest_version
        ) : (
          <span className="text-muted-foreground">{t("plans.noVersion")}</span>
        ),
    },
    {
      accessorKey: "created_at",
      header: t("plans.createdAt"),
      enableSorting: true,
      meta: {align: "right", className: "text-muted-foreground"},
      cell: ({row}) => <DateTime value={row.original.created_at} />,
    },
  ];
}

const planDraftKey = "plan:new";
const planDraftSchema = z.object({key: z.string(), values: z.object({id: z.string(), name: z.string()})});

type PlanDraft = z.infer<typeof planDraftSchema>;

const isPlanDraft = matchDraft(planDraftSchema);

export function PlansPage() {
  const {t} = useTranslation("ops");
  const me = useMe();
  const restored = useRestoredDraft(planDraftKey, isPlanDraft);
  const [creating, setCreating] = useState(restored !== undefined);
  const {data, error, isPending, refetch} = useQuery(plansQuery);
  const creatable = canCall(me, "kanri.createPlan");
  return (
    <>
      <PageHeader
        title={t("plans.title")}
        subtitle={t("plans.subtitle")}
        actions={creatable && <CreatePlanDialog restored={restored} open={creating} onOpenChange={setCreating} />}
      />
      <DataTable
        label={t("plans.title")}
        columns={buildPlanColumns(t)}
        data={data?.plans ?? []}
        isPending={isPending}
        error={error}
        onRetry={() => void refetch()}
        getRowId={(plan) => plan.id}
        search={{placeholder: t("plans.search"), searchText: (plan) => `${plan.name} ${plan.id}`}}
        initialSort={[{id: "id", desc: false}]}
        empty={
          <EmptyState
            icon={RiStackLine}
            title={t("plans.empty")}
            description={t("plans.emptyHint")}
            action={
              creatable && (
                <Button variant="outline" onClick={() => setCreating(true)}>
                  <RiAddLine />
                  {t("plans.new")}
                </Button>
              )
            }
          />
        }
      />
    </>
  );
}

function buildPlanSchema(t: TFunction<"ops">) {
  return z.object({
    id: z
      .string()
      .trim()
      .regex(/^[a-z][a-z0-9-]{1,62}$/, t("plans.idFormat")),
    name: z.string().trim().min(1, t("tenants.required")),
  });
}

type PlanForm = z.infer<ReturnType<typeof buildPlanSchema>>;

interface CreatePlanDialogProps {
  restored?: PlanDraft;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

// CreatePlanDialog creates a plan without versions; its first version is published from the plan's page.
function CreatePlanDialog({restored, open, onOpenChange}: CreatePlanDialogProps) {
  const {t} = useTranslation("ops");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [key, renewKey] = useIdempotencyKey(restored?.key);
  const form = useForm<PlanForm>({
    resolver: zodResolver(buildPlanSchema(t)),
    defaultValues: restored?.values ?? {id: "", name: ""},
  });
  const values = useWatch({control: form.control});
  useKeepDraft(planDraftKey, open ? {key, values} : undefined);
  const create = useMutation({
    mutationFn: (body: PlanForm) => createPlan(body, key),
    onSuccess: async (plan) => {
      renewKey();
      form.reset({id: "", name: ""});
      onOpenChange(false);
      toast.success(t("plans.created", {name: plan.name}));
      await queryClient.invalidateQueries({queryKey: plansQuery.queryKey});
      await navigate({to: "/ops/plans/$planId", params: {planId: plan.id}});
    },
  });
  const errors = form.formState.errors;
  return (
    <FormDialog
      label={t("plans.new")}
      description={t("plans.newHint")}
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) create.reset();
      }}
      pending={create.isPending}
      error={create.error}
      onSubmit={(event) => void form.handleSubmit((body) => create.mutate(body))(event)}
    >
      <Field id="plan-id" label={t("plans.id")} hint={t("plans.idHint")} error={errors.id?.message}>
        <Input
          id="plan-id"
          autoComplete="off"
          className="font-mono"
          placeholder="growth-2027"
          {...form.register("id")}
        />
      </Field>
      <Field id="plan-name" label={t("plans.name")} error={errors.name?.message}>
        <Input id="plan-name" autoComplete="off" {...form.register("name")} />
      </Field>
      <StepUpNotice operation="kanri.createPlan" keepsForm restored={restored !== undefined && !create.isSuccess} />
    </FormDialog>
  );
}
