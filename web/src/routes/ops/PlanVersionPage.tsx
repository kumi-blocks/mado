import {type FormEvent, type ReactNode, useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Link, useNavigate, useParams} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {RiAddLine, RiDeleteBinLine} from "@remixicon/react";
import {toast} from "sonner";
import {z} from "zod";
import {Button} from "@/components/ui/button";
import {Card, CardAction, CardContent, CardHeader, CardTitle} from "@/components/ui/card";
import {Field as UIField, FieldError, FieldLabel} from "@/components/ui/field";
import {Separator} from "@/components/ui/separator";
import {cn} from "cn";
import {Input} from "@/components/ui/input";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Skeleton} from "@/components/ui/skeleton";
import {Field} from "@/components/Field";
import {PendingButton} from "@/components/PendingButton";
import {ProblemAlert} from "@/components/ProblemAlert";
import {StepUpNotice} from "@/components/StepUpNotice";
import {BackLink, PageHeader} from "@/components/layout/PageHeader";
import {matchDraft, useKeepDraft, useRestoredDraft} from "@/lib/draft";
import {useIdempotencyKey} from "@/lib/idempotency";
import {createPlanVersion, type NewPlanVersion, type PlanDetail, planQuery, plansQuery} from "./queries";

const limitSchema = z.object({id: z.number(), name: z.string(), value: z.string()});
const meterSchema = z.object({
  id: z.number(),
  name: z.string(),
  included: z.string(),
  policy: z.enum(["soft", "hard"]),
});
const productSchema = z.object({
  id: z.number(),
  name: z.string(),
  rps: z.string(),
  burst: z.string(),
  limits: z.array(limitSchema),
  meters: z.array(meterSchema),
});
const versionDraftSchema = z.object({key: z.string(), products: z.array(productSchema)});

type LimitDraft = z.infer<typeof limitSchema>;
type MeterDraft = z.infer<typeof meterSchema>;
export type ProductDraft = z.infer<typeof productSchema>;
type VersionDraft = z.infer<typeof versionDraftSchema>;

const isVersionDraft = matchDraft(versionDraftSchema);

let nextId = 0;

function buildId(): number {
  nextId += 1;
  return nextId;
}

function buildProduct(name = ""): ProductDraft {
  return {id: buildId(), name, rps: "", burst: "", limits: [], meters: []};
}

// readProductDrafts starts a new version from the latest one, or from one empty product before the first.
export function readProductDrafts(plan: PlanDetail): ProductDraft[] {
  const latest = (plan.versions ?? []).at(-1);
  if (!latest) return [buildProduct("kura")];
  return Object.entries(latest.products)
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([name, terms]) => ({
      id: buildId(),
      name,
      rps: String(terms.rate.rps),
      burst: String(terms.rate.burst),
      limits: Object.entries(terms.resource_limits).map(([limit, value]) => ({
        id: buildId(),
        name: limit,
        value: String(value),
      })),
      meters: (terms.meters ?? []).map((meter) => ({
        id: buildId(),
        name: meter.name,
        included: String(meter.included),
        policy: meter.quota_policy === "hard" ? "hard" : "soft",
      })),
    }));
}

// restoreProducts keeps the ids of the rows typed before the sign-in ahead of those of the rows still to come.
function restoreProducts(products: ProductDraft[]): ProductDraft[] {
  nextId = Math.max(
    nextId,
    ...products.flatMap((p) => [p.id, ...p.limits.map((l) => l.id), ...p.meters.map((m) => m.id)]),
  );
  return products;
}

export type DraftError =
  | "productName"
  | "productTaken"
  | "rps"
  | "burst"
  | "limitName"
  | "limitTaken"
  | "limitValue"
  | "meterName"
  | "meterTaken"
  | "meterIncluded"
  | "noProduct";

export interface VersionCheck {
  body: NewPlanVersion;
  errors: Map<string, DraftError>;
}

const productPattern = /^[a-z][a-z0-9]{1,30}$/;
const namePattern = /^[a-z][a-z0-9_]{0,62}$/;

function isWhole(value: string, min: number): boolean {
  return /^\d+$/.test(value.trim()) && Number(value) >= min;
}

// checkPlanVersion turns the drafts into the body Kanri takes and names every field it would refuse, by the id of
// the product, the limit or the meter, as Kanri checks them (ADR 04, section 1).
export function checkPlanVersion(drafts: ProductDraft[]): VersionCheck {
  const errors = new Map<string, DraftError>();
  const products: NewPlanVersion["products"] = {};
  if (drafts.length === 0) errors.set("products", "noProduct");
  for (const draft of drafts) {
    const name = draft.name.trim();
    if (!productPattern.test(name)) errors.set(`${draft.id}.name`, "productName");
    else if (name in products) errors.set(`${draft.id}.name`, "productTaken");
    const rps = Number(draft.rps);
    if (draft.rps.trim() === "" || !Number.isFinite(rps) || rps <= 0) errors.set(`${draft.id}.rps`, "rps");
    if (!isWhole(draft.burst, 1)) errors.set(`${draft.id}.burst`, "burst");
    const limits: Record<string, number> = {};
    for (const limit of draft.limits) {
      const key = limit.name.trim();
      if (!namePattern.test(key)) errors.set(`${limit.id}.name`, "limitName");
      else if (key in limits) errors.set(`${limit.id}.name`, "limitTaken");
      if (!isWhole(limit.value, 0)) errors.set(`${limit.id}.value`, "limitValue");
      limits[key] = Number(limit.value);
    }
    const seen = new Set<string>();
    const meters = draft.meters.map((meter) => {
      const meterName = meter.name.trim();
      if (!namePattern.test(meterName)) errors.set(`${meter.id}.name`, "meterName");
      else if (seen.has(meterName)) errors.set(`${meter.id}.name`, "meterTaken");
      seen.add(meterName);
      if (!isWhole(meter.included, 0)) errors.set(`${meter.id}.included`, "meterIncluded");
      return {name: meterName, included: Number(meter.included), period: "month", quota_policy: meter.policy};
    });
    products[name] = {rate: {rps, burst: Number(draft.burst)}, resource_limits: limits, meters};
  }
  return {body: {products}, errors};
}

// PlanVersionPage publishes the next version of a plan, which never changes afterwards: tenants move to it only when
// an operator changes their contract (ADR 32, point 1; ADR 04).
export function PlanVersionPage() {
  const {t} = useTranslation("ops");
  const {planId} = useParams({from: "/console/ops/plans/$planId/new-version"});
  const {data: plan, error, isPending, refetch} = useQuery(planQuery(planId));
  const back = <BackLink to="/ops/plans/$planId" params={{planId}} label={plan?.name ?? t("plans.title")} />;
  if (isPending) {
    return (
      <div className="grid gap-6" aria-busy>
        <Skeleton className="h-12 w-72" />
        <Skeleton className="h-80 w-full" />
      </div>
    );
  }
  if (error) {
    return (
      <>
        <PageHeader back={back} title={t("plans.newVersion")} />
        <ProblemAlert error={error} onRetry={() => void refetch()} />
      </>
    );
  }
  return (
    <>
      <PageHeader
        back={back}
        title={t("plans.newVersionOf", {name: plan.name})}
        subtitle={t("plans.newVersionHint", {version: plan.latest_version + 1})}
      />
      <VersionEditor plan={plan} />
    </>
  );
}

function VersionEditor({plan}: {plan: PlanDetail}) {
  const {t} = useTranslation("ops");
  const {t: tc} = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const draftKey = `plan-version:${plan.id}`;
  const restored = useRestoredDraft(draftKey, isVersionDraft);
  const [key, renewKey] = useIdempotencyKey(restored?.key);
  const [drafts, setDrafts] = useState(() => (restored ? restoreProducts(restored.products) : readProductDrafts(plan)));
  useKeepDraft(draftKey, {key, products: drafts} satisfies VersionDraft);
  const [errors, setErrors] = useState<Map<string, DraftError>>(new Map());
  const publish = useMutation({
    mutationFn: (body: NewPlanVersion) => createPlanVersion(plan.id, body, key),
    onSuccess: async (version) => {
      renewKey();
      toast.success(t("plans.versionPublished", {version: version.version}));
      await queryClient.invalidateQueries({queryKey: planQuery(plan.id).queryKey});
      await queryClient.invalidateQueries({queryKey: plansQuery.queryKey, exact: true});
      await navigate({to: "/ops/plans/$planId", params: {planId: plan.id}});
    },
  });

  const change = (id: number, part: Partial<ProductDraft>) =>
    setDrafts((current) => current.map((draft) => (draft.id === id ? {...draft, ...part} : draft)));
  const readError = (id: string) => {
    const code = errors.get(id);
    return code ? t(`plans.errors.${code}`) : undefined;
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const checked = checkPlanVersion(drafts);
    setErrors(checked.errors);
    if (checked.errors.size === 0) publish.mutate(checked.body);
  };

  return (
    <form className="grid gap-6" noValidate onSubmit={submit}>
      <ProblemAlert error={publish.error} />
      {drafts.map((draft, index) => (
        <Card key={draft.id} className="gap-5">
          <CardHeader className="border-b">
            <CardTitle className="font-mono text-base font-semibold">
              {draft.name.trim() || t("plans.productNumber", {number: index + 1})}
            </CardTitle>
            <CardAction>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-destructive hover:text-destructive"
                onClick={() => setDrafts((current) => current.filter((item) => item.id !== draft.id))}
              >
                <RiDeleteBinLine data-icon="inline-start" />
                {t("plans.removeProduct")}
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="grid gap-6">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field
                id={`product-${index}-name`}
                label={t("tenants.product")}
                hint={t("plans.productHint")}
                error={readError(`${draft.id}.name`)}
              >
                <Input
                  id={`product-${index}-name`}
                  autoComplete="off"
                  className="font-mono"
                  value={draft.name}
                  onChange={(event) => change(draft.id, {name: event.target.value})}
                />
              </Field>
              <Field
                id={`product-${index}-rps`}
                label={t("tenants.rate")}
                hint={t("plans.rpsHint")}
                error={readError(`${draft.id}.rps`)}
              >
                <Input
                  id={`product-${index}-rps`}
                  inputMode="decimal"
                  className="text-right tabular-nums"
                  value={draft.rps}
                  onChange={(event) => change(draft.id, {rps: event.target.value})}
                />
              </Field>
              <Field
                id={`product-${index}-burst`}
                label={t("tenants.burst")}
                hint={t("plans.burstHint")}
                error={readError(`${draft.id}.burst`)}
              >
                <Input
                  id={`product-${index}-burst`}
                  inputMode="numeric"
                  className="text-right tabular-nums"
                  value={draft.burst}
                  onChange={(event) => change(draft.id, {burst: event.target.value})}
                />
              </Field>
            </div>
            <Separator />
            <div className="grid gap-6 xl:grid-cols-2">
              <LimitRows
                product={index}
                limits={draft.limits}
                readError={readError}
                onChange={(limits) => change(draft.id, {limits})}
              />
              <MeterRows
                product={index}
                meters={draft.meters}
                readError={readError}
                onChange={(meters) => change(draft.id, {meters})}
              />
            </div>
          </CardContent>
        </Card>
      ))}
      <div>
        <Button type="button" variant="outline" onClick={() => setDrafts((current) => [...current, buildProduct()])}>
          <RiAddLine data-icon="inline-start" />
          {t("plans.addProduct")}
        </Button>
        {errors.get("products") && (
          <p role="alert" className="mt-2 text-sm text-destructive">
            {t("plans.errors.noProduct")}
          </p>
        )}
      </div>
      <StepUpNotice operation="kanri.createPlanVersion" keepsForm restored={restored !== undefined} />
      <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-end gap-2 border-t bg-background/90 px-4 py-3 backdrop-blur md:-mx-8 md:px-8">
        <Button
          variant="outline"
          nativeButton={false}
          render={<Link to="/ops/plans/$planId" params={{planId: plan.id}} />}
        >
          {tc("actions.cancel")}
        </Button>
        <PendingButton type="submit" pending={publish.isPending}>
          {t("plans.publish", {version: plan.latest_version + 1})}
        </PendingButton>
      </div>
    </form>
  );
}

interface RowsProps<T> {
  product: number;
  readError: (id: string) => string | undefined;
  onChange: (rows: T[]) => void;
}

function LimitRows({product, limits, readError, onChange}: RowsProps<LimitDraft> & {limits: LimitDraft[]}) {
  const {t} = useTranslation("ops");
  const update = (id: number, part: Partial<LimitDraft>) =>
    onChange(limits.map((limit) => (limit.id === id ? {...limit, ...part} : limit)));
  return (
    <fieldset className="grid content-start gap-2">
      <legend className="text-sm font-semibold">{t("plans.limits")}</legend>
      <p className="mb-1 text-xs text-muted-foreground">{t("plans.limitsHint")}</p>
      {limits.map((limit, index) => (
        <div key={limit.id} className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] items-start gap-2">
          <RowField
            first={index === 0}
            id={`product-${product}-limit-${index}-name`}
            label={t("plans.limitName")}
            error={readError(`${limit.id}.name`)}
          >
            <Input
              id={`product-${product}-limit-${index}-name`}
              autoComplete="off"
              className="font-mono"
              placeholder="ledgers"
              value={limit.name}
              onChange={(event) => update(limit.id, {name: event.target.value})}
            />
          </RowField>
          <RowField
            first={index === 0}
            id={`product-${product}-limit-${index}-value`}
            label={t("plans.limitValue")}
            error={readError(`${limit.id}.value`)}
          >
            <Input
              id={`product-${product}-limit-${index}-value`}
              inputMode="numeric"
              className="text-right tabular-nums"
              value={limit.value}
              onChange={(event) => update(limit.id, {value: event.target.value})}
            />
          </RowField>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={index === 0 ? "mt-6" : undefined}
            aria-label={t("plans.removeLimit", {name: limit.name || index + 1})}
            onClick={() => onChange(limits.filter((item) => item.id !== limit.id))}
          >
            <RiDeleteBinLine />
          </Button>
        </div>
      ))}
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange([...limits, {id: buildId(), name: "", value: ""}])}
        >
          <RiAddLine data-icon="inline-start" />
          {t("plans.addLimit")}
        </Button>
      </div>
    </fieldset>
  );
}

function MeterRows({product, meters, readError, onChange}: RowsProps<MeterDraft> & {meters: MeterDraft[]}) {
  const {t} = useTranslation("ops");
  const update = (id: number, part: Partial<MeterDraft>) =>
    onChange(meters.map((meter) => (meter.id === id ? {...meter, ...part} : meter)));
  return (
    <fieldset className="grid content-start gap-2">
      <legend className="text-sm font-semibold">{t("plans.meters")}</legend>
      <p className="mb-1 text-xs text-muted-foreground">{t("plans.metersHint")}</p>
      {meters.map((meter, index) => (
        <div
          key={meter.id}
          className="grid grid-cols-2 items-start gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]"
        >
          <RowField
            first={index === 0}
            id={`product-${product}-meter-${index}-name`}
            label={t("plans.meterName")}
            error={readError(`${meter.id}.name`)}
          >
            <Input
              id={`product-${product}-meter-${index}-name`}
              autoComplete="off"
              className="font-mono"
              placeholder="transactions"
              value={meter.name}
              onChange={(event) => update(meter.id, {name: event.target.value})}
            />
          </RowField>
          <RowField
            first={index === 0}
            id={`product-${product}-meter-${index}-included`}
            label={t("plans.meterIncluded")}
            error={readError(`${meter.id}.included`)}
          >
            <Input
              id={`product-${product}-meter-${index}-included`}
              inputMode="numeric"
              className="text-right tabular-nums"
              value={meter.included}
              onChange={(event) => update(meter.id, {included: event.target.value})}
            />
          </RowField>
          <RowField first={index === 0} id={`product-${product}-meter-${index}-policy`} label={t("plans.meterPolicy")}>
            <Select
              items={[
                {value: "soft", label: t("plans.quota.soft")},
                {value: "hard", label: t("plans.quota.hard")},
              ]}
              value={meter.policy}
              onValueChange={(policy) => update(meter.id, {policy: policy === "hard" ? "hard" : "soft"})}
            >
              <SelectTrigger id={`product-${product}-meter-${index}-policy`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="soft">{t("plans.quota.soft")}</SelectItem>
                  <SelectItem value="hard">{t("plans.quota.hard")}</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </RowField>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={index === 0 ? "mt-6" : undefined}
            aria-label={t("plans.removeMeter", {name: meter.name || index + 1})}
            onClick={() => onChange(meters.filter((item) => item.id !== meter.id))}
          >
            <RiDeleteBinLine />
          </Button>
        </div>
      ))}
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange([...meters, {id: buildId(), name: "", included: "", policy: "soft"}])}
        >
          <RiAddLine data-icon="inline-start" />
          {t("plans.addMeter")}
        </Button>
      </div>
    </fieldset>
  );
}

// RowField is one cell of a repeated row: the label shows over the first row only and stays for screen readers on
// the others.
function RowField({
  id,
  label,
  first,
  error,
  children,
}: {
  id: string;
  label: string;
  first: boolean;
  error?: string;
  children: ReactNode;
}) {
  return (
    <UIField data-invalid={error ? true : undefined} className="gap-1.5">
      <FieldLabel htmlFor={id} className={cn("text-[13px]", !first && "sr-only")}>
        {label}
      </FieldLabel>
      {children}
      {error && <FieldError className="text-xs">{error}</FieldError>}
    </UIField>
  );
}
