import {useQuery} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {z} from "zod";
import {Input} from "@/components/ui/input";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Field} from "@/components/Field";
import {ProblemAlert} from "@/components/ProblemAlert";
import {PlanTerms} from "./PlanTerms";
import {plansQuery} from "./queries";

export const planChoiceSchema = z.object({planId: z.string(), version: z.string()});

export type PlanChoice = z.infer<typeof planChoiceSchema>;

export function PlanVersionFields({
  value,
  onChange,
  error,
}: {
  value: PlanChoice;
  onChange: (value: PlanChoice) => void;
  error?: string;
}) {
  const {t} = useTranslation("ops");
  const {data, error: failure} = useQuery(plansQuery);
  const plans = (data?.plans ?? []).filter((plan) => plan.latest_version > 0);
  const version = readPlanVersion(value);
  if (failure) return <ProblemAlert error={failure} />;
  return (
    <div className="grid gap-4 sm:grid-cols-[2fr_1fr] sm:items-start sm:gap-3">
      <Field id="contract-plan" label={t("tenants.plan")} error={error}>
        <Select
          items={plans.map((plan) => ({value: plan.id, label: `${plan.name} (${plan.id})`}))}
          value={value.planId}
          onValueChange={(planId) =>
            onChange({
              planId: planId ?? "",
              version: String(plans.find((plan) => plan.id === planId)?.latest_version ?? ""),
            })
          }
        >
          <SelectTrigger id="contract-plan" className="w-full">
            <SelectValue placeholder={t("tenants.pickPlan")} />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {plans.map((plan) => (
                <SelectItem key={plan.id} value={plan.id}>
                  {`${plan.name} (${plan.id})`}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>
      <Field id="contract-version" label={t("tenants.version")} hint={t("tenants.versionHint")}>
        <Input
          id="contract-version"
          type="number"
          min={1}
          value={value.version}
          onChange={(event) => onChange({...value, version: event.target.value})}
        />
      </Field>
      {data && plans.length === 0 && (
        <p className="text-sm text-muted-foreground sm:col-span-2">{t("tenants.noPlan")}</p>
      )}
      {version > 0 && (
        <div className="sm:col-span-2">
          <PlanTerms planId={value.planId} version={version} />
        </div>
      )}
    </div>
  );
}

export function readPlanVersion(choice: PlanChoice): number {
  const version = Number(choice.version);
  return choice.planId && Number.isInteger(version) && version >= 1 ? version : 0;
}
