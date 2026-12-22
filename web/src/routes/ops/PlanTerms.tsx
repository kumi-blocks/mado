import {useQuery} from "@tanstack/react-query";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {Skeleton} from "@/components/ui/skeleton";
import {ProblemAlert} from "@/components/ProblemAlert";
import {planQuery, type ProductTerms} from "./queries";

// translateProduct answers the name the console gives a product, or the one Kanri uses for one it does not know.
export function translateProduct(t: TFunction<"ops">, name: string): string {
  return t(`plans.productNames.${name}`, {defaultValue: name});
}

function describeTerms(t: TFunction<"ops">, terms: ProductTerms): string {
  const limits = Object.entries(terms.resource_limits)
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([name, value]) => `${value.toLocaleString("en")} ${name.replaceAll("_", " ")}`);
  const meters = (terms.meters ?? []).map((meter) =>
    t("plans.meterGiven", {included: meter.included.toLocaleString("en"), name: meter.name.replaceAll("_", " ")}),
  );
  const rate = terms.rate?.rps;
  return [
    ...(rate === undefined ? [] : [t("plans.rateGiven", {rps: rate.toLocaleString("en")})]),
    ...limits,
    ...meters,
  ].join(" · ");
}

// PlanTerms says which products a plan version gives a tenant, and how much of each, before the tenant points to it.
export function PlanTerms({planId, version}: {planId: string; version: number}) {
  const {t} = useTranslation("ops");
  const {data: plan, error, isPending, refetch} = useQuery(planQuery(planId));
  if (isPending) return <Skeleton className="h-20 w-full" />;
  if (error) return <ProblemAlert error={error} onRetry={() => void refetch()} />;
  const given = (plan.versions ?? []).find((candidate) => candidate.version === version);
  if (!given) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {t("plans.noSuchVersion", {name: plan.name, version})}
      </p>
    );
  }
  const products = Object.entries(given.products).toSorted(([a], [b]) => a.localeCompare(b));
  return (
    <section aria-label={t("plans.gives")} className="grid gap-2 rounded-xl border bg-muted/40 p-3">
      <h3 className="text-[13px] font-medium">{t("plans.gives")}</h3>
      {products.length === 0 && <p className="text-xs text-muted-foreground">{t("plans.noProducts")}</p>}
      <ul className="grid gap-2">
        {products.map(([name, terms]) => (
          <li key={name} className="grid gap-0.5">
            <span className="text-sm font-medium">{translateProduct(t, name)}</span>
            <span className="text-xs text-muted-foreground">{describeTerms(t, terms)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
