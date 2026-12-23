import {type FormEvent, useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useNavigate} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {toast} from "sonner";
import {z} from "zod";
import {Field} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {SearchSelect} from "@/components/Picker";
import {ProblemAlert} from "@/components/ProblemAlert";
import {StepUpNotice} from "@/components/StepUpNotice";
import {mamori} from "@/api/client";
import {isApiError, readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {matchDraft} from "@/lib/draft";
import {Choice} from "./Choice";
import {contextsQuery, type Policy, policyQuery, REVISION_MISMATCH, simulationQuery, simulationsKey} from "./queries";

const modes = ["enforce", "advisory"] as const;
const periods = ["7", "30", "90"] as const;
const dayInMs = 86_400_000;

const requestSchema = z.object({
  // context is empty until the person picks one, which leaves the one that uses the policy.
  context: z.string(),
  mode: z.enum(modes),
  days: z.enum(periods),
});

export type SimulationRequest = z.infer<typeof requestSchema>;

export const isSimulationRequest = matchDraft(requestSchema);
export const newSimulationRequest: SimulationRequest = {context: "", mode: "enforce", days: "30"};

interface SimulateDialogProps {
  policy: Policy;
  request: SimulationRequest;
  onChange: (request: SimulationRequest) => void;
  onClose: () => void;
  restored: boolean;
}

export function SimulateDialog({policy, request, onChange, onClose, restored}: SimulateDialogProps) {
  const {t} = useTranslation("control");
  const me = useMe();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const contexts = useQuery(contextsQuery);
  const [checked, setChecked] = useState(false);
  const readable = canCall(me, "mamori.getSimulation");
  const usesPolicy = ({policy_id}: {policy_id: string}) => policy_id === policy.id;
  const known = (contexts.data ?? []).toSorted((a, b) => Number(usesPolicy(b)) - Number(usesPolicy(a)));
  const context = request.context || (known.find(usesPolicy)?.context ?? "");
  const contextError = context ? undefined : t("errors.pickContext");

  const ask = useMutation({
    mutationFn: ({mode, days}: SimulationRequest) =>
      readData(
        mamori.POST("/mamori/v1/simulations", {
          body: {
            policy_id: policy.id,
            revision: policy.revision,
            context,
            mode,
            from: new Date(Date.now() - Number(days) * dayInMs).toISOString(),
          },
        }),
      ),
    onError: async (error) => {
      if (isApiError(error, REVISION_MISMATCH)) {
        await queryClient.invalidateQueries({queryKey: policyQuery(policy.id).queryKey, exact: true});
      }
    },
    onSuccess: async (simulation) => {
      onClose();
      await queryClient.invalidateQueries({queryKey: simulationsKey});
      if (!readable) {
        toast.success(t("simulations.asked"));
        return;
      }
      queryClient.setQueryData(simulationQuery(simulation.id).queryKey, simulation);
      await navigate({
        to: "/control/policies/$policyId/simulations/$simulationId",
        params: {policyId: policy.id, simulationId: simulation.id},
      });
    },
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setChecked(true);
    if (!contextError) ask.mutate(request);
  };

  return (
    <FormDialog
      hideTrigger
      label={t("simulations.askTitle")}
      description={t("simulations.askHint")}
      submitLabel={t("simulations.ask")}
      open
      onOpenChange={(open) => !open && onClose()}
      pending={ask.isPending}
      error={ask.error}
      onSubmit={submit}
    >
      <ProblemAlert error={contexts.error} />
      <Field
        id="simulation-context"
        label={t("contexts.name")}
        hint={t("simulations.contextHint")}
        error={checked ? contextError : undefined}
      >
        <SearchSelect
          id="simulation-context"
          options={known.map((item) => ({
            value: item.context,
            label: item.context,
            description: usesPolicy(item) ? t("simulations.usesPolicy") : undefined,
          }))}
          value={context}
          onChange={(picked) => onChange({...request, context: picked})}
          placeholder={t("simulations.pickContext")}
          searchPlaceholder={t("simulations.searchContext")}
          emptyText={t("simulations.noContext")}
        />
      </Field>
      <Field id="simulation-mode" label={t("contexts.mode")} hint={t(`simulations.modeHints.${request.mode}`)}>
        <Choice
          id="simulation-mode"
          label={t("contexts.mode")}
          value={request.mode}
          options={modes.map((value) => ({value, label: t(`modes.${value}`)}))}
          onChange={(mode) => onChange({...request, mode})}
        />
      </Field>
      <Field id="simulation-period" label={t("simulations.period")} hint={t("simulations.periodHint")}>
        <Choice
          id="simulation-period"
          label={t("simulations.period")}
          value={request.days}
          options={periods.map((value) => ({value, label: t("simulations.days", {days: value})}))}
          onChange={(days) => onChange({...request, days})}
        />
      </Field>
      {!readable && <p className="text-sm text-muted-foreground">{t("simulations.writeOnly")}</p>}
      <StepUpNotice operation="mamori.createSimulation" keepsForm restored={restored} />
    </FormDialog>
  );
}
