import {type FormEvent, type ReactNode, useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Link, useNavigate, useParams} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {RiAddLine, RiDeleteBinLine} from "@remixicon/react";
import {toast} from "sonner";
import {z} from "zod";
import {Button} from "@/components/ui/button";
import {Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle} from "@/components/ui/card";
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
import {translateExtension} from "@/routes/extensions/names";
import {translateProduct} from "./PlanTerms";
import {
  type Catalog,
  catalogQuery,
  createPlanVersion,
  type ExtensionTerms,
  type NewPlanVersion,
  type PlanDetail,
  planQuery,
  plansQuery,
} from "./queries";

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
const extensionSchema = z.object({
  name: z.string(),
  rps: z.string(),
  burst: z.string(),
  limits: z.array(limitSchema),
});
const versionDraftSchema = z.object({
  key: z.string(),
  products: z.array(productSchema),
  extensions: z.array(extensionSchema),
});

type LimitDraft = z.infer<typeof limitSchema>;
type MeterDraft = z.infer<typeof meterSchema>;
export type ProductDraft = z.infer<typeof productSchema>;
export type ExtensionDraft = z.infer<typeof extensionSchema>;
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

function readLimitDrafts(limits: Record<string, number> = {}): LimitDraft[] {
  return Object.entries(limits).map(([name, value]) => ({id: buildId(), name, value: String(value)}));
}

// readExtensionDrafts starts every extension of the catalog from the latest version; what it does not limit starts
// empty.
function readExtensionDrafts(plan: PlanDetail, names: string[]): ExtensionDraft[] {
  const terms = (plan.versions ?? []).at(-1)?.extensions ?? {};
  return names.map((name) => ({
    name,
    rps: String(terms[name]?.rate?.rps ?? ""),
    burst: String(terms[name]?.rate?.burst ?? ""),
    limits: readLimitDrafts(terms[name]?.resource_limits),
  }));
}

// findOnly answers the one name left to pick, so nobody picks from a list of one.
function findOnly(names: string[]): string | undefined {
  return names.length === 1 ? names[0] : undefined;
}

// readProductDrafts starts a new version from the latest one, or from one product before the first.
function readProductDrafts(plan: PlanDetail, sold: string[]): ProductDraft[] {
  const latest = (plan.versions ?? []).at(-1);
  if (!latest) return [buildProduct(findOnly(sold))];
  return Object.entries(latest.products)
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([name, terms]) => ({
      id: buildId(),
      name,
      rps: String(terms.rate.rps),
      burst: String(terms.rate.burst),
      limits: readLimitDrafts(terms.resource_limits),
      meters: (terms.meters ?? []).map((meter) => ({
        id: buildId(),
        name: meter.name,
        included: String(meter.included),
        policy: meter.quota_policy === "hard" ? "hard" : "soft",
      })),
    }));
}

// reserveIds keeps the ids of the rows typed before the sign-in ahead of those of the rows still to come.
function reserveIds({products, extensions}: VersionDraft) {
  nextId = Math.max(
    nextId,
    ...products.flatMap((p) => [p.id, ...p.limits.map((l) => l.id), ...p.meters.map((m) => m.id)]),
    ...extensions.flatMap((e) => e.limits.map((l) => l.id)),
  );
}

export type DraftError =
  | "productName"
  | "productTaken"
  | "notSold"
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

const namePattern = /^[a-z][a-z0-9_]{0,62}$/;

function isWhole(value: string, min: number): boolean {
  return /^\d+$/.test(value.trim()) && Number(value) >= min;
}

function isRate(value: string): boolean {
  return value.trim() !== "" && Number.isFinite(Number(value)) && Number(value) > 0;
}

function checkLimits(limits: LimitDraft[], errors: Map<string, DraftError>): Record<string, number> {
  const checked: Record<string, number> = {};
  for (const limit of limits) {
    const key = limit.name.trim();
    if (!namePattern.test(key)) errors.set(`${limit.id}.name`, "limitName");
    else if (key in checked) errors.set(`${limit.id}.name`, "limitTaken");
    if (!isWhole(limit.value, 0)) errors.set(`${limit.id}.value`, "limitValue");
    checked[key] = Number(limit.value);
  }
  return checked;
}

// checkExtensions answers the terms of the extensions the version limits, without those it leaves as they are.
function checkExtensions(drafts: ExtensionDraft[], errors: Map<string, DraftError>): NewPlanVersion["extensions"] {
  const extensions: Record<string, ExtensionTerms> = {};
  for (const draft of drafts) {
    const rated = draft.rps.trim() !== "" || draft.burst.trim() !== "";
    if (rated && !isRate(draft.rps)) errors.set(`${draft.name}.rps`, "rps");
    if (rated && !isWhole(draft.burst, 1)) errors.set(`${draft.name}.burst`, "burst");
    const limits = checkLimits(draft.limits, errors);
    if (!rated && draft.limits.length === 0) continue;
    extensions[draft.name] = {
      ...(rated && {rate: {rps: Number(draft.rps), burst: Number(draft.burst)}}),
      ...(draft.limits.length > 0 && {resource_limits: limits}),
    };
  }
  return Object.keys(extensions).length > 0 ? extensions : undefined;
}

// checkPlanVersion turns the drafts into the body Kanri takes and names every field it would refuse, by the id of
// the product, the limit or the meter, as Kanri checks them (ADR 04, section 1).
export function checkPlanVersion(
  drafts: ProductDraft[],
  extensionDrafts: ExtensionDraft[],
  sold: string[],
): VersionCheck {
  const errors = new Map<string, DraftError>();
  const products: NewPlanVersion["products"] = {};
  if (drafts.length === 0) errors.set("products", "noProduct");
  for (const draft of drafts) {
    const {name} = draft;
    if (!name) errors.set(`${draft.id}.name`, "productName");
    else if (!sold.includes(name)) errors.set(`${draft.id}.name`, "notSold");
    else if (name in products) errors.set(`${draft.id}.name`, "productTaken");
    if (!isRate(draft.rps)) errors.set(`${draft.id}.rps`, "rps");
    if (!isWhole(draft.burst, 1)) errors.set(`${draft.id}.burst`, "burst");
    const limits = checkLimits(draft.limits, errors);
    const seen = new Set<string>();
    const meters = draft.meters.map((meter) => {
      const meterName = meter.name.trim();
      if (!namePattern.test(meterName)) errors.set(`${meter.id}.name`, "meterName");
      else if (seen.has(meterName)) errors.set(`${meter.id}.name`, "meterTaken");
      seen.add(meterName);
      if (!isWhole(meter.included, 0)) errors.set(`${meter.id}.included`, "meterIncluded");
      return {name: meterName, included: Number(meter.included), period: "month", quota_policy: meter.policy};
    });
    products[name] = {rate: {rps: Number(draft.rps), burst: Number(draft.burst)}, resource_limits: limits, meters};
  }
  const extensions = checkExtensions(extensionDrafts, errors);
  return {body: {products, ...(extensions && {extensions})}, errors};
}

// PlanVersionPage publishes the next version of a plan, which never changes afterwards: tenants move to it only when
// an operator changes their contract (ADR 32, point 1; ADR 04).
export function PlanVersionPage() {
  const {t} = useTranslation("ops");
  const {planId} = useParams({from: "/console/ops/plans/$planId/new-version"});
  const {data: plan, error: planError, refetch: refetchPlan} = useQuery(planQuery(planId));
  const {data: catalog, error: catalogError, refetch: refetchCatalog} = useQuery(catalogQuery);
  const error = planError ?? catalogError;
  const back = <BackLink to="/ops/plans/$planId" params={{planId}} label={plan?.name ?? t("plans.title")} />;
  if (error) {
    return (
      <>
        <PageHeader back={back} title={t("plans.newVersion")} />
        <ProblemAlert
          error={error}
          onRetry={() => {
            void refetchPlan();
            void refetchCatalog();
          }}
        />
      </>
    );
  }
  if (!plan || !catalog) {
    return (
      <div className="grid gap-6" aria-busy>
        <Skeleton className="h-12 w-72" />
        <Skeleton className="h-80 w-full" />
      </div>
    );
  }
  return (
    <>
      <PageHeader
        back={back}
        title={t("plans.newVersionOf", {name: plan.name})}
        subtitle={t("plans.newVersionHint", {version: plan.latest_version + 1})}
      />
      <VersionEditor plan={plan} catalog={catalog} />
    </>
  );
}

function VersionEditor({plan, catalog}: {plan: PlanDetail; catalog: Catalog}) {
  const {t} = useTranslation("ops");
  const {t: tc} = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const draftKey = `plan-version:${plan.id}`;
  const restored = useRestoredDraft(draftKey, isVersionDraft);
  const [key, renewKey] = useIdempotencyKey(restored?.key);
  const [drafts, setDrafts] = useState(() => {
    if (!restored) return readProductDrafts(plan, catalog.products);
    reserveIds(restored);
    return restored.products;
  });
  const [extensions, setExtensions] = useState(() =>
    readExtensionDrafts(plan, catalog.extensions).map(
      (draft) => restored?.extensions.find((typed) => typed.name === draft.name) ?? draft,
    ),
  );
  useKeepDraft(draftKey, {key, products: drafts, extensions} satisfies VersionDraft);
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

  const remaining = catalog.products.filter((name) => !drafts.some((draft) => draft.name === name));
  const canAdd = remaining.length > drafts.filter((draft) => !draft.name).length;

  const change = (id: number, part: Partial<ProductDraft>) =>
    setDrafts((current) => current.map((draft) => (draft.id === id ? {...draft, ...part} : draft)));
  const readError = (id: string) => {
    const code = errors.get(id);
    return code ? t(`plans.errors.${code}`) : undefined;
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const checked = checkPlanVersion(drafts, extensions, catalog.products);
    setErrors(checked.errors);
    if (checked.errors.size === 0) publish.mutate(checked.body);
  };

  return (
    <form className="grid gap-6" noValidate onSubmit={submit}>
      <ProblemAlert error={publish.error} />
      {drafts.map((draft, index) => (
        <Card key={draft.id} className="gap-5">
          <CardHeader className="border-b">
            <CardTitle className="text-base font-semibold">
              {draft.name ? translateProduct(t, draft.name) : t("plans.productNumber", {number: index + 1})}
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
            <div className="grid items-start gap-4 sm:grid-cols-3">
              <Field id={`product-${index}-name`} label={t("tenants.product")} error={readError(`${draft.id}.name`)}>
                <ProductSelect
                  id={`product-${index}-name`}
                  value={draft.name}
                  remaining={remaining}
                  onChange={(name) => change(draft.id, {name})}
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
                prefix={`product-${index}`}
                placeholder={limitExamples[draft.name]}
                hint={t("plans.limitsHint")}
                limits={draft.limits}
                readError={readError}
                onChange={(limits) => change(draft.id, {limits})}
              />
              <MeterRows
                prefix={`product-${index}`}
                meters={draft.meters}
                readError={readError}
                onChange={(meters) => change(draft.id, {meters})}
              />
            </div>
          </CardContent>
        </Card>
      ))}
      <div>
        <Button
          type="button"
          variant="outline"
          disabled={!canAdd}
          onClick={() => setDrafts((current) => [...current, buildProduct(findOnly(remaining))])}
        >
          <RiAddLine data-icon="inline-start" />
          {t("plans.addProduct")}
        </Button>
        {remaining.length === 0 && <p className="mt-2 text-xs text-muted-foreground">{t("plans.allProductsAdded")}</p>}
        {errors.get("products") && (
          <p role="alert" className="mt-2 text-sm text-destructive">
            {t("plans.errors.noProduct")}
          </p>
        )}
      </div>
      <ExtensionsCard extensions={extensions} readError={readError} onChange={setExtensions} />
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

interface ProductSelectProps {
  id: string;
  value: string;
  remaining: string[];
  onChange: (name: string) => void;
}

// ProductSelect offers the products the version does not have yet, with its own.
function ProductSelect({id, value, remaining, onChange}: ProductSelectProps) {
  const {t} = useTranslation("ops");
  const items = (value ? [value, ...remaining] : remaining)
    .map((name) => ({value: name, label: translateProduct(t, name)}))
    .toSorted((a, b) => a.label.localeCompare(b.label));
  return (
    <Select items={items} value={value || null} onValueChange={(name) => onChange(name ?? "")}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder={t("plans.pickProduct")} />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

interface ExtensionsCardProps {
  extensions: ExtensionDraft[];
  readError: (id: string) => string | undefined;
  onChange: (extensions: ExtensionDraft[]) => void;
}

const limitExamples: Record<string, string | undefined> = {kura: "ledgers", kiroku: "exports", nagare: "webhooks"};

// ExtensionsCard sets how much of each extension the version gives. It never contracts them: they come with every
// product, and the customer turns them on (ADR 41).
function ExtensionsCard({extensions, readError, onChange}: ExtensionsCardProps) {
  const {t} = useTranslation("ops");
  const {t: te} = useTranslation("extensions");
  const change = (name: string, part: Partial<ExtensionDraft>) =>
    onChange(extensions.map((draft) => (draft.name === name ? {...draft, ...part} : draft)));
  return (
    <Card className="gap-5">
      <CardHeader className="border-b">
        <CardTitle className="text-base font-semibold">{t("plans.extensions")}</CardTitle>
        <CardDescription>{t("plans.extensionsHint")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-8 xl:grid-cols-2">
        {extensions.map((draft) => (
          <fieldset key={draft.name} className="grid min-w-0 content-start gap-4">
            <legend className="mb-4 text-sm font-semibold">{translateExtension(te, draft.name)}</legend>
            <div className="grid gap-4 sm:grid-cols-2">
              {(["rps", "burst"] as const).map((field) => (
                <Field
                  key={field}
                  id={`extension-${draft.name}-${field}`}
                  label={t(field === "rps" ? "tenants.rate" : "tenants.burst")}
                  hint={t("plans.rateOptionalHint")}
                  error={readError(`${draft.name}.${field}`)}
                >
                  <Input
                    id={`extension-${draft.name}-${field}`}
                    inputMode={field === "rps" ? "decimal" : "numeric"}
                    className="text-right tabular-nums"
                    value={draft[field]}
                    onChange={(event) => change(draft.name, {[field]: event.target.value})}
                  />
                </Field>
              ))}
            </div>
            <LimitRows
              prefix={`extension-${draft.name}`}
              placeholder={limitExamples[draft.name]}
              limits={draft.limits}
              readError={readError}
              onChange={(limits) => change(draft.name, {limits})}
            />
          </fieldset>
        ))}
      </CardContent>
    </Card>
  );
}

interface RowsProps<T> {
  prefix: string;
  readError: (id: string) => string | undefined;
  onChange: (rows: T[]) => void;
}

function LimitRows({
  prefix,
  placeholder,
  hint,
  limits,
  readError,
  onChange,
}: RowsProps<LimitDraft> & {limits: LimitDraft[]; placeholder?: string; hint?: string}) {
  const {t} = useTranslation("ops");
  const update = (id: number, part: Partial<LimitDraft>) =>
    onChange(limits.map((limit) => (limit.id === id ? {...limit, ...part} : limit)));
  return (
    <fieldset className="grid content-start gap-2">
      <legend className={cn("text-sm font-semibold", !hint && "mb-2")}>{t("plans.limits")}</legend>
      {hint && <p className="mb-1 text-xs text-muted-foreground">{hint}</p>}
      {limits.map((limit, index) => (
        <div key={limit.id} className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] items-start gap-2">
          <RowField
            first={index === 0}
            id={`${prefix}-limit-${index}-name`}
            label={t("plans.limitName")}
            error={readError(`${limit.id}.name`)}
          >
            <Input
              id={`${prefix}-limit-${index}-name`}
              autoComplete="off"
              className="font-mono"
              placeholder={placeholder}
              value={limit.name}
              onChange={(event) => update(limit.id, {name: event.target.value})}
            />
          </RowField>
          <RowField
            first={index === 0}
            id={`${prefix}-limit-${index}-value`}
            label={t("plans.limitValue")}
            error={readError(`${limit.id}.value`)}
          >
            <Input
              id={`${prefix}-limit-${index}-value`}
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

function MeterRows({prefix, meters, readError, onChange}: RowsProps<MeterDraft> & {meters: MeterDraft[]}) {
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
            id={`${prefix}-meter-${index}-name`}
            label={t("plans.meterName")}
            error={readError(`${meter.id}.name`)}
          >
            <Input
              id={`${prefix}-meter-${index}-name`}
              autoComplete="off"
              className="font-mono"
              placeholder="transactions"
              value={meter.name}
              onChange={(event) => update(meter.id, {name: event.target.value})}
            />
          </RowField>
          <RowField
            first={index === 0}
            id={`${prefix}-meter-${index}-included`}
            label={t("plans.meterIncluded")}
            error={readError(`${meter.id}.included`)}
          >
            <Input
              id={`${prefix}-meter-${index}-included`}
              inputMode="numeric"
              className="text-right tabular-nums"
              value={meter.included}
              onChange={(event) => update(meter.id, {included: event.target.value})}
            />
          </RowField>
          <RowField first={index === 0} id={`${prefix}-meter-${index}-policy`} label={t("plans.meterPolicy")}>
            <Select
              items={[
                {value: "soft", label: t("plans.quota.soft")},
                {value: "hard", label: t("plans.quota.hard")},
              ]}
              value={meter.policy}
              onValueChange={(policy) => update(meter.id, {policy: policy === "hard" ? "hard" : "soft"})}
            >
              <SelectTrigger id={`${prefix}-meter-${index}-policy`} className="w-full">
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
