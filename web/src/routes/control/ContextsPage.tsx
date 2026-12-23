import {type FormEvent, useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Link} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiAddLine, RiRouteLine} from "@remixicon/react";
import {cn} from "cn";
import {toast} from "sonner";
import {z} from "zod";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {DataTable} from "@/components/data/DataTable";
import {DateTime} from "@/components/data/DateTime";
import {EmptyState} from "@/components/data/EmptyState";
import {Field} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {PageHeader} from "@/components/layout/PageHeader";
import {SearchSelect} from "@/components/Picker";
import {ProblemAlert} from "@/components/ProblemAlert";
import {StepUpNotice} from "@/components/StepUpNotice";
import {mamori} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {matchDraft, useKeepDraft, useRestoredDraft} from "@/lib/draft";
import {ModeBadge} from "./Badges";
import {Choice} from "./Choice";
import {type Context, type ContextMode, contextsQuery, policiesQuery, type PolicySummary} from "./queries";

const modes = ["off", "advisory", "enforce"] as const;
const namePattern = /^[a-z0-9][a-z0-9_.:-]{0,127}$/;
const draftKey = "mamori-context";

const bindingSchema = z.object({
  context: z.string(),
  policy_id: z.string(),
  mode: z.enum(modes),
  // revision is the one the person read, 0 for a context that does not exist yet.
  revision: z.number(),
});

type Binding = z.infer<typeof bindingSchema>;

const isBinding = matchDraft(bindingSchema);
const newBinding: Binding = {context: "", policy_id: "", mode: "advisory", revision: 0};

function buildContextColumns(
  t: TFunction<"control">,
  policies: Map<string, PolicySummary>,
  edit: ((context: Context) => void) | undefined,
): ColumnDef<Context>[] {
  const readName = (context: Context) => policies.get(context.policy_id)?.name ?? context.policy_id;
  return [
    {accessorKey: "context", header: t("contexts.name"), enableSorting: true, meta: {mono: true}},
    {
      id: "policy",
      accessorFn: readName,
      header: t("policies.one"),
      enableSorting: true,
      cell: ({row}) => (
        <Link to="/control/policies/$policyId" params={{policyId: row.original.policy_id}} className="link">
          {readName(row.original)}
        </Link>
      ),
    },
    {
      accessorKey: "mode",
      header: t("contexts.mode"),
      enableSorting: true,
      cell: ({row}) => <ModeBadge mode={row.original.mode} />,
    },
    {
      accessorKey: "updated_at",
      header: t("contexts.updatedAt"),
      enableSorting: true,
      cell: ({row}) => <DateTime value={row.original.updated_at} className="text-muted-foreground" />,
    },
    ...(edit
      ? [
          {
            id: "edit",
            header: "",
            meta: {align: "right" as const},
            cell: ({row}: {row: {original: Context}}) => (
              <Button
                variant="ghost"
                size="sm"
                aria-label={t("contexts.changeOf", {context: row.original.context})}
                onClick={() => edit(row.original)}
              >
                {t("contexts.change")}
              </Button>
            ),
          },
        ]
      : []),
  ];
}

// ContextsPage lists the flows of the organization that ask Mamori before a transaction, each with the policy that
// decides for it and what its answers do.
export function ContextsPage() {
  const {t} = useTranslation("control");
  const me = useMe();
  const restored = useRestoredDraft(draftKey, isBinding);
  const [binding, setBinding] = useState(restored);
  const contexts = useQuery(contextsQuery);
  const policies = useQuery(policiesQuery);
  const editable = canCall(me, "mamori.putContext");
  const byId = new Map((policies.data ?? []).map((policy) => [policy.id, policy]));
  useKeepDraft(draftKey, binding);

  return (
    <>
      <PageHeader
        title={t("contexts.title")}
        subtitle={t("contexts.subtitle")}
        actions={
          editable && (
            <Button onClick={() => setBinding(newBinding)}>
              <RiAddLine data-icon="inline-start" />
              {t("contexts.new")}
            </Button>
          )
        }
      />
      <DataTable
        label={t("contexts.title")}
        columns={buildContextColumns(t, byId, editable ? setBinding : undefined)}
        data={contexts.data ?? []}
        isPending={contexts.isPending}
        error={contexts.error}
        onRetry={() => void contexts.refetch()}
        getRowId={(context) => context.context}
        search={{
          placeholder: t("contexts.search"),
          searchText: (context) => `${context.context} ${byId.get(context.policy_id)?.name ?? ""}`,
        }}
        empty={<EmptyState icon={RiRouteLine} title={t("contexts.empty")} description={t("contexts.emptyHint")} />}
      />
      {binding && (
        <BindingDialog
          binding={binding}
          onChange={setBinding}
          onClose={() => setBinding(undefined)}
          policies={policies.data ?? []}
          policiesError={policies.error}
          restored={binding === restored}
        />
      )}
    </>
  );
}

interface BindingDialogProps {
  binding: Binding;
  onChange: (binding: Binding) => void;
  onClose: () => void;
  policies: PolicySummary[];
  policiesError: unknown;
  restored: boolean;
}

// BindingDialog chooses the policy and the mode of a context, over the revision that was on the screen when it opened.
function BindingDialog({binding, onChange, onClose, policies, policiesError, restored}: BindingDialogProps) {
  const {t} = useTranslation("control");
  const queryClient = useQueryClient();
  const [checked, setChecked] = useState(false);
  const isNew = binding.revision === 0;
  const context = binding.context.trim();
  const save = useMutation({
    mutationFn: ({policy_id, mode, revision}: Binding) =>
      readData(
        mamori.PUT("/mamori/v1/contexts/{context}", {
          params: {path: {context}},
          body: {policy_id, mode, revision},
        }),
      ),
    onSuccess: (saved) => {
      toast.success(t(`contexts.saved.${saved.mode}`, {context: saved.context}));
      onClose();
    },
    onSettled: () => queryClient.invalidateQueries({queryKey: contextsQuery.queryKey}),
  });
  const nameError = namePattern.test(context) ? undefined : t("errors.context");
  const policyError = binding.policy_id ? undefined : t("errors.policy");
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setChecked(true);
    if (!nameError && !policyError) save.mutate(binding);
  };
  const options = policies
    .filter((policy) => policy.published_version !== undefined)
    .map((policy) => ({
      value: policy.id,
      label: policy.name,
      description: t("policies.inForce", {version: policy.published_version}),
    }));
  return (
    <FormDialog
      hideTrigger
      label={isNew ? t("contexts.new") : t("contexts.changeOf", {context})}
      description={isNew ? t("contexts.newHint") : undefined}
      submitLabel={isNew ? t("contexts.new") : t("contexts.save")}
      open
      onOpenChange={(open) => !open && onClose()}
      pending={save.isPending}
      error={save.error}
      onSubmit={submit}
    >
      {isNew && (
        <Field
          id="context-name"
          label={t("contexts.name")}
          hint={t("contexts.nameHint")}
          error={checked ? nameError : undefined}
        >
          <Input
            id="context-name"
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
            placeholder="pix-out"
            maxLength={128}
            value={binding.context}
            onChange={(event) => onChange({...binding, context: event.target.value})}
          />
        </Field>
      )}
      <ProblemAlert error={policiesError} />
      <Field
        id="context-policy"
        label={t("policies.one")}
        hint={t("contexts.policyHint")}
        error={checked ? policyError : undefined}
      >
        <SearchSelect
          id="context-policy"
          options={options}
          value={binding.policy_id}
          onChange={(policy_id) => onChange({...binding, policy_id})}
          placeholder={t("contexts.pickPolicy")}
          searchPlaceholder={t("contexts.searchPolicy")}
          emptyText={t("contexts.noPolicy")}
        />
      </Field>
      <Field id="context-mode" label={t("contexts.mode")}>
        <Choice
          id="context-mode"
          label={t("contexts.mode")}
          value={binding.mode}
          options={modes.map((value) => ({value, label: t(`modes.${value}`)}))}
          onChange={(mode: ContextMode) => onChange({...binding, mode})}
        />
        <dl className="grid gap-1.5 pt-1 text-xs text-muted-foreground">
          {modes.map((mode) => (
            <div key={mode} className={cn("flex gap-2", mode === binding.mode && "text-foreground")}>
              <dt className="w-16 shrink-0 font-medium">{t(`modes.${mode}`)}</dt>
              <dd>{t(`modeHints.${mode}`)}</dd>
            </div>
          ))}
        </dl>
      </Field>
      <StepUpNotice operation="mamori.putContext" keepsForm restored={restored} />
    </FormDialog>
  );
}
