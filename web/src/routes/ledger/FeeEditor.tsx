import {useState} from "react";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {RiAddLine, RiDeleteBinLine, RiPencilLine} from "@remixicon/react";
import {toast} from "sonner";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Field} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {MultiSelect} from "@/components/Picker";
import {StepUpNotice} from "@/components/StepUpNotice";
import {kura} from "@/api/client";
import {readData} from "@/api/problem";
import {useIdempotencyKey} from "@/lib/idempotency";
import {formatMinorUnits, toNonNegativeMinorUnits} from "@/lib/money";
import {
  type Account,
  type Asset,
  type Fee,
  type FeePackage,
  feePackageQuery,
  type Holder,
  readScale,
  type Route,
} from "./queries";
import {
  type AccountRef,
  AccountRefFields,
  buildAccountRef,
  buildDraftId,
  isAccountRefSet,
  readAccountRef,
  writeAccountRef,
} from "./RouteParts";

interface TierDraft {
  id: number;
  from: string;
  basisPoints: string;
  fixed: string;
}

export interface FeeDraft {
  id: number;
  name: string;
  asset: string;
  debit: AccountRef;
  credit: AccountRef;
  tiers: TierDraft[];
  minimum: string;
  maximum: string;
}

function buildTier(from = "0"): TierDraft {
  return {id: buildDraftId(), from, basisPoints: "", fixed: ""};
}

function buildFee(asset: string): FeeDraft {
  return {
    id: buildDraftId(),
    name: "",
    asset,
    debit: buildAccountRef(),
    credit: buildAccountRef(),
    tiers: [buildTier()],
    minimum: "",
    maximum: "",
  };
}

function readFeeDrafts(fees: Fee[], assets: Asset[]): FeeDraft[] {
  return fees.map((fee) => {
    const scale = readScale(assets, fee.asset);
    return {
      id: buildDraftId(),
      name: fee.name,
      asset: fee.asset,
      debit: readAccountRef(fee.debit),
      credit: readAccountRef(fee.credit),
      tiers: fee.tiers.map((tier) => ({
        id: buildDraftId(),
        from: formatMinorUnits(tier.from_amount, scale),
        basisPoints: tier.basis_points ? String(tier.basis_points) : "",
        fixed: tier.fixed && tier.fixed !== "0" ? formatMinorUnits(tier.fixed, scale) : "",
      })),
      minimum: fee.minimum && fee.minimum !== "0" ? formatMinorUnits(fee.minimum, scale) : "",
      maximum: fee.maximum && fee.maximum !== "0" ? formatMinorUnits(fee.maximum, scale) : "",
    };
  });
}

export interface FeeCheck {
  fees: Fee[];
  invalid: Set<string>;
}

function readOptionalMinor(typed: string, scale: number): string | undefined | null {
  if (typed.trim() === "") return undefined;
  return toNonNegativeMinorUnits(typed, scale) || null;
}

// checkFees builds the fees Kura takes and names, by "<row id>.<field>", every field it would refuse: the first tier
// starts at zero, each next tier starts above the one before, basis points go up to 10000 and a maximum is not
// below the minimum.
export function checkFees(drafts: FeeDraft[], assets: Asset[]): FeeCheck {
  const fees: Fee[] = [];
  const invalid = new Set<string>();
  const names = new Set<string>();
  for (const draft of drafts) {
    const scale = readScale(assets, draft.asset);
    const name = draft.name.trim();
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(name) || names.has(name)) invalid.add(`${draft.id}.name`);
    names.add(name);
    if (!draft.asset) invalid.add(`${draft.id}.asset`);
    if (!isAccountRefSet(draft.debit)) invalid.add(`${draft.id}.debit`);
    if (!isAccountRefSet(draft.credit)) invalid.add(`${draft.id}.credit`);
    let previous = -1n;
    const tiers = draft.tiers.map((tier, index) => {
      const from = toNonNegativeMinorUnits(tier.from, scale);
      if (from === "" || (index === 0 ? from !== "0" : BigInt(from) <= previous)) invalid.add(`${tier.id}.from`);
      previous = from === "" ? previous : BigInt(from);
      const points = tier.basisPoints.trim() === "" ? 0 : Number(tier.basisPoints);
      if (!Number.isInteger(points) || points < 0 || points > 10000) invalid.add(`${tier.id}.basisPoints`);
      const fixed = readOptionalMinor(tier.fixed, scale);
      if (fixed === null) invalid.add(`${tier.id}.fixed`);
      return {from_amount: from, basis_points: points || undefined, fixed: fixed ?? undefined};
    });
    const minimum = readOptionalMinor(draft.minimum, scale);
    const maximum = readOptionalMinor(draft.maximum, scale);
    if (minimum === null) invalid.add(`${draft.id}.minimum`);
    if (maximum === null || (minimum && maximum && BigInt(maximum) < BigInt(minimum))) {
      invalid.add(`${draft.id}.maximum`);
    }
    fees.push({
      name,
      asset: draft.asset,
      debit: writeAccountRef(draft.debit),
      credit: writeAccountRef(draft.credit),
      tiers,
      minimum: minimum ?? undefined,
      maximum: maximum ?? undefined,
    });
  }
  if (drafts.length === 0) invalid.add("fees");
  return {fees, invalid};
}

interface FeePackageDialogProps {
  route: Route;
  current: FeePackage | null;
  assets: Asset[];
  accounts: Account[];
  holders: Holder[];
}

// FeePackageDialog writes the route's fee package, which becomes its next version and is active at once. Kagi asks for
// a recent second factor before it (ADR 32, point 2.3).
export function FeePackageDialog({route, current, assets, accounts, holders}: FeePackageDialogProps) {
  const {t} = useTranslation("ledger");
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [key, renewKey] = useIdempotencyKey();
  const firstAsset = route.legs[0]?.asset ?? "";
  const [drafts, setDrafts] = useState(() => (current ? readFeeDrafts(current.fees, assets) : [buildFee(firstAsset)]));
  const [freePerMonth, setFreePerMonth] = useState(String(current?.exemptions.free_per_month ?? ""));
  const [exempt, setExempt] = useState<string[]>(current?.exemptions.account_ids ?? []);
  const [exemptHolders, setExemptHolders] = useState<string[]>(current?.exemptions.holder_ids ?? []);
  const [description, setDescription] = useState(current?.description ?? "");
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const save = useMutation({
    mutationFn: (fees: Fee[]) =>
      readData(
        kura.PUT("/kura/v1/ledgers/{ledger_id}/routes/{route_code}/fees", {
          params: {path: {ledger_id: route.ledger_id, route_code: route.code}, header: {"Idempotency-Key": key}},
          body: {
            fees,
            description: description.trim() || undefined,
            exemptions: {
              account_ids: exempt.length > 0 ? exempt : undefined,
              holder_ids: exemptHolders.length > 0 ? exemptHolders : undefined,
              free_per_month: freePerMonth.trim() === "" ? undefined : Number(freePerMonth),
            },
          },
        }),
      ),
    onSuccess: (saved) => {
      renewKey();
      setOpen(false);
      queryClient.setQueryData(feePackageQuery(route.ledger_id, route.code).queryKey, saved);
      toast.success(t("fees.saved", {version: saved.version}));
    },
  });
  const readError = (field: string, message: string) => (invalid.has(field) ? message : undefined);
  const update = (id: number, part: Partial<FeeDraft>) =>
    setDrafts((list) => list.map((draft) => (draft.id === id ? {...draft, ...part} : draft)));
  const accountOptions = accounts.map((account) => ({
    value: account.id,
    label: account.name,
    description: account.alias,
  }));
  return (
    <FormDialog
      wide
      label={current ? t("fees.edit") : t("fees.new")}
      description={t("fees.editHint")}
      icon={current ? <RiPencilLine /> : <RiAddLine />}
      triggerVariant={current ? "outline" : "default"}
      triggerSize="sm"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) save.reset();
      }}
      pending={save.isPending}
      error={save.error}
      submitLabel={t("fees.save")}
      onSubmit={(event) => {
        event.preventDefault();
        const checked = checkFees(drafts, assets);
        const freeWrong = freePerMonth.trim() !== "" && !/^\d+$/.test(freePerMonth.trim());
        if (freeWrong) checked.invalid.add("free");
        setInvalid(checked.invalid);
        if (checked.invalid.size === 0) save.mutate(checked.fees);
      }}
    >
      <StepUpNotice operation="kura.putFeePackage" />
      <Field id="fees-description" label={t("transactions.description")} optional={t("form.optional")}>
        <Input
          id="fees-description"
          autoComplete="off"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </Field>
      {drafts.map((draft, index) => {
        const prefix = `fee-${index}`;
        return (
          <fieldset key={draft.id} className="grid gap-2 rounded-md border bg-muted/30 p-3">
            <legend className="sr-only">{t("fees.feeNumber", {number: index + 1})}</legend>
            <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] items-start gap-2">
              <Field
                id={`${prefix}-name`}
                label={t("fees.name")}
                error={readError(`${draft.id}.name`, t("routes.legNameError"))}
              >
                <Input
                  id={`${prefix}-name`}
                  autoComplete="off"
                  className="font-mono"
                  placeholder="pix_fee"
                  value={draft.name}
                  onChange={(event) => update(draft.id, {name: event.target.value})}
                />
              </Field>
              <Field
                id={`${prefix}-asset`}
                label={t("transactions.asset")}
                error={readError(`${draft.id}.asset`, t("transactions.missingAsset"))}
              >
                <Select
                  items={assets.map((asset) => ({value: asset.code, label: asset.code}))}
                  value={draft.asset}
                  onValueChange={(asset) => update(draft.id, {asset: asset ?? ""})}
                >
                  <SelectTrigger id={`${prefix}-asset`} className="w-full font-mono">
                    <SelectValue placeholder={t("transactions.pickAsset")} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {assets.map((asset) => (
                        <SelectItem key={asset.code} value={asset.code} className="font-mono">
                          {asset.code}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="mt-6"
                aria-label={t("fees.removeFee", {number: index + 1})}
                disabled={drafts.length <= 1}
                onClick={() => setDrafts((list) => list.filter((item) => item.id !== draft.id))}
              >
                <RiDeleteBinLine />
              </Button>
            </div>
            <AccountRefFields
              prefix={`${prefix}-debit`}
              label={t("fees.debit")}
              value={draft.debit}
              accounts={accounts}
              error={readError(`${draft.id}.debit`, t("routes.accountError"))}
              onChange={(debit) => update(draft.id, {debit})}
            />
            <AccountRefFields
              prefix={`${prefix}-credit`}
              label={t("fees.credit")}
              value={draft.credit}
              accounts={accounts}
              error={readError(`${draft.id}.credit`, t("routes.accountError"))}
              onChange={(credit) => update(draft.id, {credit})}
            />
            <div className="grid gap-2">
              <p className="text-[13px] font-medium">{t("fees.tiers")}</p>
              {draft.tiers.map((tier, tierIndex) => {
                const tierPrefix = `${prefix}-tier-${tierIndex}`;
                const change = (part: Partial<TierDraft>) =>
                  update(draft.id, {
                    tiers: draft.tiers.map((item) => (item.id === tier.id ? {...item, ...part} : item)),
                  });
                return (
                  <div key={tier.id} className="grid grid-cols-[repeat(3,minmax(0,1fr))_auto] items-start gap-2">
                    <Field
                      id={`${tierPrefix}-from`}
                      label={t("fees.from")}
                      error={readError(`${tier.id}.from`, t("fees.fromError"))}
                    >
                      <Input
                        id={`${tierPrefix}-from`}
                        inputMode="decimal"
                        className="text-right tabular-nums"
                        readOnly={tierIndex === 0}
                        value={tier.from}
                        onChange={(event) => change({from: event.target.value})}
                      />
                    </Field>
                    <Field
                      id={`${tierPrefix}-bps`}
                      label={t("routes.basisPoints")}
                      error={readError(`${tier.id}.basisPoints`, t("fees.basisPointsError"))}
                    >
                      <Input
                        id={`${tierPrefix}-bps`}
                        inputMode="numeric"
                        className="text-right tabular-nums"
                        value={tier.basisPoints}
                        onChange={(event) => change({basisPoints: event.target.value})}
                      />
                    </Field>
                    <Field
                      id={`${tierPrefix}-fixed`}
                      label={t("fees.fixed")}
                      error={readError(`${tier.id}.fixed`, t("transactions.invalidAmount"))}
                    >
                      <Input
                        id={`${tierPrefix}-fixed`}
                        inputMode="decimal"
                        className="text-right tabular-nums"
                        value={tier.fixed}
                        onChange={(event) => change({fixed: event.target.value})}
                      />
                    </Field>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="mt-6"
                      aria-label={t("fees.removeTier", {number: tierIndex + 1})}
                      disabled={tierIndex === 0}
                      onClick={() => update(draft.id, {tiers: draft.tiers.filter((item) => item.id !== tier.id)})}
                    >
                      <RiDeleteBinLine />
                    </Button>
                  </div>
                );
              })}
              <div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => update(draft.id, {tiers: [...draft.tiers, buildTier("")]})}
                >
                  <RiAddLine />
                  {t("fees.addTier")}
                </Button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field
                id={`${prefix}-minimum`}
                label={t("fees.minimum")}
                optional={t("form.optional")}
                error={readError(`${draft.id}.minimum`, t("transactions.invalidAmount"))}
              >
                <Input
                  id={`${prefix}-minimum`}
                  inputMode="decimal"
                  className="text-right tabular-nums"
                  value={draft.minimum}
                  onChange={(event) => update(draft.id, {minimum: event.target.value})}
                />
              </Field>
              <Field
                id={`${prefix}-maximum`}
                label={t("fees.maximum")}
                optional={t("form.optional")}
                error={readError(`${draft.id}.maximum`, t("fees.maximumError"))}
              >
                <Input
                  id={`${prefix}-maximum`}
                  inputMode="decimal"
                  className="text-right tabular-nums"
                  value={draft.maximum}
                  onChange={(event) => update(draft.id, {maximum: event.target.value})}
                />
              </Field>
            </div>
          </fieldset>
        );
      })}
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setDrafts((list) => [...list, buildFee(firstAsset)])}
        >
          <RiAddLine />
          {t("fees.addFee")}
        </Button>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          id="fees-free"
          label={t("fees.freePerMonth")}
          optional={t("form.optional")}
          hint={t("fees.freePerMonthHint")}
          error={invalid.has("free") ? t("fees.freeError") : undefined}
        >
          <Input
            id="fees-free"
            inputMode="numeric"
            className="text-right tabular-nums"
            value={freePerMonth}
            onChange={(event) => setFreePerMonth(event.target.value)}
          />
        </Field>
        <Field id="fees-exempt" label={t("fees.exemptAccounts")} optional={t("form.optional")}>
          <MultiSelect
            id="fees-exempt"
            value={exempt}
            onChange={setExempt}
            options={accountOptions}
            placeholder={t("fees.pickExempt")}
            searchPlaceholder={t("accounts.search")}
            emptyText={t("accounts.empty")}
          />
        </Field>
        <Field id="fees-exempt-holders" label={t("fees.exemptHolders")} optional={t("form.optional")}>
          <MultiSelect
            id="fees-exempt-holders"
            value={exemptHolders}
            onChange={setExemptHolders}
            options={[
              ...holders.map((holder) => ({value: holder.id, label: holder.name, description: holder.document})),
              ...exemptHolders
                .filter((id) => !holders.some((holder) => holder.id === id))
                .map((id) => ({value: id, label: id})),
            ]}
            placeholder={t("fees.pickExemptHolders")}
            searchPlaceholder={t("holders.search")}
            emptyText={t("holders.empty")}
          />
        </Field>
      </div>
    </FormDialog>
  );
}
