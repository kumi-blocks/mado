import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Link, useNavigate} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiAddLine, RiShieldFlashLine} from "@remixicon/react";
import {toast} from "sonner";
import {z} from "zod";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {DataTable} from "@/components/data/DataTable";
import {DateTime} from "@/components/data/DateTime";
import {EmptyState} from "@/components/data/EmptyState";
import {StatusBadge} from "@/components/data/StatusBadge";
import {Field} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {PageHeader} from "@/components/layout/PageHeader";
import {StepUpNotice} from "@/components/StepUpNotice";
import {mamori} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {matchDraft, useKeepDraft, useRestoredDraft} from "@/lib/draft";
import {policiesQuery, policyQuery, type PolicySummary} from "./queries";

const maxName = 255;
const draftKey = "mamori-new-policy";
const isNameDraft = matchDraft(z.object({name: z.string()}));

// VersionInForce says which version decides now, or that none does.
export function VersionInForce({version}: {version?: number}) {
  const {t} = useTranslation("control");
  if (version === undefined) return <StatusBadge tone="neutral">{t("policies.neverPublished")}</StatusBadge>;
  return <StatusBadge tone="success">{t("policies.inForce", {version})}</StatusBadge>;
}

function buildPolicyColumns(t: TFunction<"control">): ColumnDef<PolicySummary>[] {
  return [
    {
      accessorKey: "name",
      header: t("policies.name"),
      enableSorting: true,
      cell: ({row}) => (
        <Link to="/control/policies/$policyId" params={{policyId: row.original.id}} className="link">
          {row.original.name}
        </Link>
      ),
    },
    {
      id: "version",
      accessorFn: (policy) => policy.published_version ?? 0,
      header: t("policies.version"),
      enableSorting: true,
      cell: ({row}) => <VersionInForce version={row.original.published_version} />,
    },
    {
      accessorKey: "updated_at",
      header: t("policies.updatedAt"),
      enableSorting: true,
      meta: {align: "right"},
      cell: ({row}) => <DateTime value={row.original.updated_at} className="text-muted-foreground" />,
    },
  ];
}

// PoliciesPage lists the policies of the organization, each with the version that decides now.
export function PoliciesPage() {
  const {t} = useTranslation("control");
  const me = useMe();
  const restored = useRestoredDraft(draftKey, isNameDraft);
  const [creating, setCreating] = useState(restored !== undefined);
  const {data, error, isPending, refetch} = useQuery(policiesQuery);
  const creatable = canCall(me, "mamori.createPolicy");
  return (
    <>
      <PageHeader
        title={t("policies.title")}
        subtitle={t("policies.subtitle")}
        actions={
          creatable && <CreatePolicyDialog open={creating} onOpenChange={setCreating} restored={restored?.name} />
        }
      />
      <DataTable
        label={t("policies.title")}
        columns={buildPolicyColumns(t)}
        data={data ?? []}
        isPending={isPending}
        error={error}
        onRetry={() => void refetch()}
        getRowId={(policy) => policy.id}
        initialSort={[{id: "name", desc: false}]}
        search={{placeholder: t("policies.search"), searchText: (policy) => `${policy.name} ${policy.id}`}}
        empty={
          <EmptyState
            icon={RiShieldFlashLine}
            title={t("policies.empty")}
            description={t("policies.emptyHint")}
            action={
              creatable && (
                <Button variant="outline" onClick={() => setCreating(true)}>
                  <RiAddLine data-icon="inline-start" />
                  {t("policies.first")}
                </Button>
              )
            }
          />
        }
      />
    </>
  );
}

interface CreatePolicyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  restored?: string;
}

// CreatePolicyDialog asks for the name alone: the rules and the limits are written in the draft it opens.
function CreatePolicyDialog({open, onOpenChange, restored}: CreatePolicyDialogProps) {
  const {t} = useTranslation("control");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [name, setName] = useState(restored ?? "");
  const [checked, setChecked] = useState(false);
  useKeepDraft(draftKey, open ? {name} : undefined);
  const create = useMutation({
    mutationFn: () => readData(mamori.POST("/mamori/v1/policies", {body: {name: name.trim(), rules: [], limits: []}})),
    onSuccess: async (created) => {
      queryClient.setQueryData(policyQuery(created.id).queryKey, created);
      toast.success(t("policies.created", {name: created.name}));
      onOpenChange(false);
      await navigate({to: "/control/policies/$policyId", params: {policyId: created.id}});
      await queryClient.invalidateQueries({queryKey: policiesQuery.queryKey, exact: true});
    },
  });
  return (
    <FormDialog
      label={t("policies.new")}
      description={t("policies.newHint")}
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
        if (name.trim()) create.mutate();
      }}
    >
      <Field
        id="policy-name"
        label={t("policies.name")}
        hint={t("policies.nameHint")}
        error={checked && !name.trim() ? t("errors.name") : undefined}
      >
        <Input
          id="policy-name"
          autoComplete="off"
          maxLength={maxName}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      <StepUpNotice operation="mamori.createPolicy" keepsForm restored={restored !== undefined} />
    </FormDialog>
  );
}
