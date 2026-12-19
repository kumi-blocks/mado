import {useTranslation} from "react-i18next";
import {RiAddLine, RiDeleteBinLine} from "@remixicon/react";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Field} from "@/components/Field";
import {formatMinorUnits, toMinorUnits} from "@/lib/money";
import {type Account, type Asset, readScale, type RouteLeg} from "./queries";

export type AccountMode = "account" | "param";

// AccountRef is a fixed account or the name of a parameter the caller fills when it posts through the route.
export interface AccountRef {
  mode: AccountMode;
  accountId: string;
  param: string;
  balanceKey: string;
}

export interface RouteLegDraft {
  id: number;
  name: string;
  direction: "debit" | "credit";
  target: AccountRef;
  asset: string;
  source: RouteLeg["amount"]["source"];
  value: string;
  basisPoints: string;
}

let nextId = 0;

export function buildDraftId(): number {
  nextId += 1;
  return nextId;
}

export function buildAccountRef(): AccountRef {
  return {mode: "account", accountId: "", param: "", balanceKey: ""};
}

export function buildRouteLeg(direction: "debit" | "credit"): RouteLegDraft {
  return {
    id: buildDraftId(),
    name: "",
    direction,
    target: buildAccountRef(),
    asset: "",
    source: "amount",
    value: "",
    basisPoints: "",
  };
}

export function readAccountRef(ref: {account_id?: string; account_param?: string; balance_key?: string}): AccountRef {
  return {
    mode: ref.account_param ? "param" : "account",
    accountId: ref.account_id ?? "",
    param: ref.account_param ?? "",
    balanceKey: ref.balance_key ?? "",
  };
}

// readRouteLegDrafts turns a version's legs back into rows, for an edit that starts from the version shown.
export function readRouteLegDrafts(legs: RouteLeg[], assets: Asset[]): RouteLegDraft[] {
  return legs.map((leg) => ({
    id: buildDraftId(),
    name: leg.name,
    direction: leg.direction,
    target: readAccountRef(leg),
    asset: leg.asset,
    source: leg.amount.source,
    value: leg.amount.value ? formatMinorUnits(leg.amount.value, readScale(assets, leg.asset)) : "",
    basisPoints: leg.amount.basis_points === undefined ? "" : String(leg.amount.basis_points),
  }));
}

export function writeAccountRef(ref: AccountRef): {account_id?: string; account_param?: string; balance_key?: string} {
  const balanceKey = ref.balanceKey.trim() || undefined;
  return ref.mode === "param"
    ? {account_param: ref.param.trim(), balance_key: balanceKey}
    : {account_id: ref.accountId, balance_key: balanceKey};
}

export function isAccountRefSet(ref: AccountRef): boolean {
  return ref.mode === "param" ? /^[a-z][a-z0-9_]{0,63}$/.test(ref.param.trim()) : ref.accountId !== "";
}

export interface RouteCheck {
  legs: RouteLeg[];
  invalid: Map<number, string[]>;
}

// checkRouteLegs builds the legs Kura takes and names, per row, the fields it would refuse.
export function checkRouteLegs(drafts: RouteLegDraft[], assets: Asset[]): RouteCheck {
  const legs: RouteLeg[] = [];
  const invalid = new Map<number, string[]>();
  const names = new Set<string>();
  for (const draft of drafts) {
    const wrong: string[] = [];
    const name = draft.name.trim();
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(name) || names.has(name)) wrong.push("name");
    names.add(name);
    if (!isAccountRefSet(draft.target)) wrong.push("account");
    if (!draft.asset) wrong.push("asset");
    const amount: RouteLeg["amount"] = {source: draft.source};
    if (draft.source === "fixed") {
      amount.value = draft.asset ? toMinorUnits(draft.value, readScale(assets, draft.asset)) : "";
      if (!amount.value) wrong.push("value");
    }
    if (draft.source === "share") {
      const points = Number(draft.basisPoints);
      if (!/^\d+$/.test(draft.basisPoints.trim()) || points < 1 || points > 10000) wrong.push("basisPoints");
      amount.basis_points = points;
    }
    if (wrong.length > 0) invalid.set(draft.id, wrong);
    legs.push({name, direction: draft.direction, asset: draft.asset, amount, ...writeAccountRef(draft.target)});
  }
  return {legs, invalid};
}

interface AccountRefFieldsProps {
  prefix: string;
  label: string;
  value: AccountRef;
  accounts: Account[];
  error?: string;
  onChange: (value: AccountRef) => void;
}

// AccountRefFields picks a fixed account or names the parameter the caller fills in.
export function AccountRefFields({prefix, label, value, accounts, error, onChange}: AccountRefFieldsProps) {
  const {t} = useTranslation("ledger");
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-2">
      <Field id={`${prefix}-mode`} label={label}>
        <Select
          items={[
            {value: "account", label: t("routes.fixedAccount")},
            {value: "param", label: t("routes.accountParam")},
          ]}
          value={value.mode}
          onValueChange={(mode) => onChange({...value, mode: mode === "param" ? "param" : "account"})}
        >
          <SelectTrigger id={`${prefix}-mode`} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="account">{t("routes.fixedAccount")}</SelectItem>
              <SelectItem value="param">{t("routes.accountParam")}</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>
      {value.mode === "account" ? (
        <Field id={`${prefix}-account`} label={t("transactions.account")} error={error}>
          <Select
            items={accounts.map((account) => ({value: account.id, label: `${account.name} (${account.alias})`}))}
            value={value.accountId}
            onValueChange={(accountId) => onChange({...value, accountId: accountId ?? ""})}
          >
            <SelectTrigger id={`${prefix}-account`} className="w-full">
              <SelectValue placeholder={t("transactions.pickAccount")} />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {accounts.map((account) => (
                  <SelectItem key={account.id} value={account.id}>
                    {`${account.name} (${account.alias})`}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
      ) : (
        <Field id={`${prefix}-param`} label={t("routes.paramName")} error={error}>
          <Input
            id={`${prefix}-param`}
            autoComplete="off"
            className="font-mono"
            placeholder="payer"
            value={value.param}
            onChange={(event) => onChange({...value, param: event.target.value})}
          />
        </Field>
      )}
    </div>
  );
}

interface RouteLegsEditorProps {
  drafts: RouteLegDraft[];
  accounts: Account[];
  assets: Asset[];
  invalid: Map<number, string[]>;
  onChange: (drafts: RouteLegDraft[]) => void;
}

export function RouteLegsEditor({drafts, accounts, assets, invalid, onChange}: RouteLegsEditorProps) {
  const {t} = useTranslation("ledger");
  const update = (id: number, part: Partial<RouteLegDraft>) =>
    onChange(drafts.map((draft) => (draft.id === id ? {...draft, ...part} : draft)));
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-[13px] font-medium">{t("transactions.legs")}</legend>
      {drafts.map((draft, index) => {
        const prefix = `route-leg-${index}`;
        const wrong = invalid.get(draft.id) ?? [];
        const readError = (field: string, message: string) => (wrong.includes(field) ? message : undefined);
        return (
          <fieldset
            key={draft.id}
            aria-invalid={wrong.length > 0}
            className="grid gap-2 rounded-md border bg-muted/30 p-3 aria-invalid:border-destructive"
          >
            <legend className="sr-only">{t("transactions.leg", {number: index + 1})}</legend>
            <div className="grid grid-cols-2 items-start gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
              <Field
                id={`${prefix}-name`}
                label={t("routes.legName")}
                error={readError("name", t("routes.legNameError"))}
              >
                <Input
                  id={`${prefix}-name`}
                  autoComplete="off"
                  className="font-mono"
                  value={draft.name}
                  onChange={(event) => update(draft.id, {name: event.target.value})}
                />
              </Field>
              <Field id={`${prefix}-direction`} label={t("transactions.direction")}>
                <Select
                  items={[
                    {value: "debit", label: t("accounts.debit")},
                    {value: "credit", label: t("accounts.credit")},
                  ]}
                  value={draft.direction}
                  onValueChange={(direction) =>
                    update(draft.id, {direction: direction === "credit" ? "credit" : "debit"})
                  }
                >
                  <SelectTrigger id={`${prefix}-direction`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="debit">{t("accounts.debit")}</SelectItem>
                      <SelectItem value="credit">{t("accounts.credit")}</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <Field
                id={`${prefix}-asset`}
                label={t("transactions.asset")}
                error={readError("asset", t("transactions.missingAsset"))}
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
                className="self-end justify-self-end sm:mt-6 sm:self-start"
                aria-label={t("transactions.removeLeg", {number: index + 1})}
                disabled={drafts.length <= 2}
                onClick={() => onChange(drafts.filter((item) => item.id !== draft.id))}
              >
                <RiDeleteBinLine />
              </Button>
            </div>
            <AccountRefFields
              prefix={prefix}
              label={t("routes.accountFrom")}
              value={draft.target}
              accounts={accounts}
              error={readError("account", t("routes.accountError"))}
              onChange={(target) => update(draft.id, {target})}
            />
            <div className="grid grid-cols-3 gap-2">
              <Field id={`${prefix}-source`} label={t("routes.amountSource")}>
                <Select
                  items={[
                    {value: "amount", label: t("routes.sources.amount")},
                    {value: "fixed", label: t("routes.sources.fixed")},
                    {value: "share", label: t("routes.sources.share")},
                  ]}
                  value={draft.source}
                  onValueChange={(source) =>
                    update(draft.id, {source: source === "fixed" ? "fixed" : source === "share" ? "share" : "amount"})
                  }
                >
                  <SelectTrigger id={`${prefix}-source`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="amount">{t("routes.sources.amount")}</SelectItem>
                      <SelectItem value="fixed">{t("routes.sources.fixed")}</SelectItem>
                      <SelectItem value="share">{t("routes.sources.share")}</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              {draft.source === "fixed" && (
                <Field
                  id={`${prefix}-value`}
                  label={t("transactions.amount")}
                  error={readError("value", t("transactions.invalidAmount"))}
                >
                  <Input
                    id={`${prefix}-value`}
                    inputMode="decimal"
                    className="text-right tabular-nums"
                    value={draft.value}
                    onChange={(event) => update(draft.id, {value: event.target.value})}
                  />
                </Field>
              )}
              {draft.source === "share" && (
                <Field
                  id={`${prefix}-bps`}
                  label={t("routes.basisPoints")}
                  hint={t("routes.basisPointsHint")}
                  error={readError("basisPoints", t("routes.basisPointsError"))}
                >
                  <Input
                    id={`${prefix}-bps`}
                    inputMode="numeric"
                    className="text-right tabular-nums"
                    value={draft.basisPoints}
                    onChange={(event) => update(draft.id, {basisPoints: event.target.value})}
                  />
                </Field>
              )}
              <Field id={`${prefix}-key`} label={t("accounts.balanceKey")} optional={t("form.optional")}>
                <Input
                  id={`${prefix}-key`}
                  autoComplete="off"
                  className="font-mono"
                  placeholder="default"
                  value={draft.target.balanceKey}
                  onChange={(event) => update(draft.id, {target: {...draft.target, balanceKey: event.target.value}})}
                />
              </Field>
            </div>
          </fieldset>
        );
      })}
      <div>
        <Button type="button" variant="outline" size="sm" onClick={() => onChange([...drafts, buildRouteLeg("debit")])}>
          <RiAddLine />
          {t("transactions.addLeg")}
        </Button>
      </div>
    </fieldset>
  );
}
