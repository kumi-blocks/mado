import type {ReactNode} from "react";
import {useTranslation} from "react-i18next";
import {RiDeleteBinLine} from "@remixicon/react";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";
import {Card, CardAction, CardContent, CardHeader, CardTitle} from "@/components/ui/card";
import {Checkbox} from "@/components/ui/checkbox";
import {Input} from "@/components/ui/input";
import {Label} from "@/components/ui/label";
import {Textarea} from "@/components/ui/textarea";
import {Field} from "@/components/Field";
import {SearchSelect} from "@/components/Picker";
import {listTimeZones} from "@/lib/dates";
import {findAssetScale} from "./amounts";
import {Choice} from "./Choice";
import {type LimitDraft, readMeasure, type RuleDraft, usesClock} from "./policyDraft";

const effects = ["allow", "review", "deny"] as const;
const periods = ["transaction", "day", "week", "month"] as const;
const measures = ["amount", "count"] as const;
const holders = ["account", "group", "context"] as const;
const exceeded = ["review", "deny"] as const;

const maxDescription = 500;
const maxExpression = 2000;

interface RowProps<Draft> {
  draft: Draft;
  title: string;
  readError: (field: string) => string | undefined;
  onChange: (part: Partial<Draft>) => void;
  onRemove: () => void;
}

function RowCard({
  title,
  error,
  removeLabel,
  onRemove,
  children,
}: {
  title: string;
  error?: string;
  removeLabel: string;
  onRemove: () => void;
  children: ReactNode;
}) {
  return (
    <fieldset aria-label={title} className="min-w-0">
      <Card className="gap-5">
        <CardHeader className="border-b">
          <CardTitle className="font-mono text-sm">{title}</CardTitle>
          <CardAction>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-destructive hover:text-destructive"
              onClick={onRemove}
            >
              <RiDeleteBinLine data-icon="inline-start" />
              {removeLabel}
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="grid gap-5">
          {error && (
            <Alert variant="destructive" role="alert">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {children}
        </CardContent>
      </Card>
    </fieldset>
  );
}

function AssetInput({
  id,
  value,
  invalid,
  onChange,
}: {
  id: string;
  value: string;
  invalid: boolean;
  onChange: (asset: string) => void;
}) {
  return (
    <Input
      id={id}
      autoComplete="off"
      spellCheck={false}
      className="font-mono"
      placeholder="BRL"
      maxLength={16}
      aria-invalid={invalid}
      value={value}
      onChange={(event) => onChange(event.target.value.toUpperCase())}
    />
  );
}

// RuleEditor edits one rule: the expression that matches a transaction and what the policy answers when it does.
export function RuleEditor({draft, title, readError, onChange, onRemove}: RowProps<RuleDraft>) {
  const {t} = useTranslation("control");
  const id = (field: string) => `rule-${draft.id}-${field}`;
  return (
    <RowCard title={title} error={readError("row")} removeLabel={t("rules.remove")} onRemove={onRemove}>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Field id={id("code")} label={t("fields.code")} hint={t("rules.codeHint")} error={readError("code")}>
          <Input
            id={id("code")}
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
            placeholder="new-payee-at-night"
            maxLength={64}
            aria-invalid={readError("code") !== undefined}
            value={draft.code}
            onChange={(event) => onChange({code: event.target.value})}
          />
        </Field>
        <Field id={id("effect")} label={t("rules.effect")} hint={t("rules.effectHint")} error={readError("effect")}>
          <Choice
            id={id("effect")}
            label={t("rules.effect")}
            value={draft.effect}
            options={effects.map((value) => ({value, label: t(`effects.${value}`)}))}
            onChange={(effect) => onChange({effect})}
          />
        </Field>
      </div>
      <Field
        id={id("expression")}
        label={t("rules.expression")}
        hint={t("rules.expressionHint")}
        error={readError("expression")}
      >
        <Textarea
          id={id("expression")}
          spellCheck={false}
          className="font-mono text-[13px]"
          placeholder={'amount > 500000 && time.getHours("America/Sao_Paulo") >= 20'}
          maxLength={maxExpression}
          aria-invalid={readError("expression") !== undefined}
          value={draft.expression}
          onChange={(event) => onChange({expression: event.target.value})}
        />
      </Field>
      <div className="grid items-start gap-4 sm:grid-cols-[10rem_1fr]">
        <Field
          id={id("asset")}
          label={t("fields.asset")}
          optional={t("form.optional")}
          hint={t("rules.assetHint")}
          error={readError("asset")}
        >
          <AssetInput
            id={id("asset")}
            value={draft.asset}
            invalid={readError("asset") !== undefined}
            onChange={(asset) => onChange({asset})}
          />
        </Field>
        <Field
          id={id("description")}
          label={t("fields.description")}
          optional={t("form.optional")}
          error={readError("description")}
        >
          <Input
            id={id("description")}
            autoComplete="off"
            maxLength={maxDescription}
            value={draft.description}
            onChange={(event) => onChange({description: event.target.value})}
          />
        </Field>
      </div>
    </RowCard>
  );
}

// LimitEditor edits one limit: how much of what may pass in a period, for whom, and what happens past it.
export function LimitEditor({draft, title, readError, onChange, onRemove}: RowProps<LimitDraft>) {
  const {t} = useTranslation("control");
  const id = (field: string) => `limit-${draft.id}-${field}`;
  const measure = readMeasure(draft);
  const asset = draft.asset.trim();
  const readCeilingHint = () => {
    if (measure === "count") return t("limits.ceilingCountHint");
    if (!asset) return t("limits.ceilingHint");
    return findAssetScale(asset) === undefined ? t("limits.ceilingMinorHint", {asset}) : t("limits.ceilingIn", {asset});
  };
  return (
    <RowCard title={title} error={readError("row")} removeLabel={t("limits.remove")} onRemove={onRemove}>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Field id={id("code")} label={t("fields.code")} hint={t("limits.codeHint")} error={readError("code")}>
          <Input
            id={id("code")}
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
            placeholder="daily-total"
            maxLength={64}
            aria-invalid={readError("code") !== undefined}
            value={draft.code}
            onChange={(event) => onChange({code: event.target.value})}
          />
        </Field>
        <Field
          id={id("on_exceed")}
          label={t("limits.onExceed")}
          hint={t("limits.onExceedHint")}
          error={readError("on_exceed")}
        >
          <Choice
            id={id("on_exceed")}
            label={t("limits.onExceed")}
            value={draft.on_exceed}
            options={exceeded.map((value) => ({value, label: t(`effects.${value}`)}))}
            onChange={(on_exceed) => onChange({on_exceed})}
          />
        </Field>
        <Field id={id("period")} label={t("limits.period")} hint={t("limits.periodHint")} error={readError("period")}>
          <Choice
            id={id("period")}
            label={t("limits.period")}
            value={draft.period}
            options={periods.map((value) => ({value, label: t(`periods.${value}`)}))}
            onChange={(period) => onChange({period})}
          />
        </Field>
        {draft.period !== "transaction" && (
          <Field
            id={id("per")}
            label={t("limits.per")}
            hint={t(`limits.perHints.${draft.per}`)}
            error={readError("per")}
          >
            <Choice
              id={id("per")}
              label={t("limits.per")}
              value={draft.per}
              options={holders.map((value) => ({value, label: t(`per.${value}`)}))}
              onChange={(per) => onChange({per})}
            />
          </Field>
        )}
      </div>
      <div className="grid items-start gap-4 sm:grid-cols-3">
        {draft.period !== "transaction" && (
          <Field id={id("measure")} label={t("limits.measure")} error={readError("measure")}>
            <Choice
              id={id("measure")}
              label={t("limits.measure")}
              value={draft.measure}
              options={measures.map((value) => ({value, label: t(`measures.${value}`)}))}
              onChange={(next) => onChange({measure: next})}
            />
          </Field>
        )}
        <Field
          id={id("asset")}
          label={t("fields.asset")}
          optional={measure === "count" ? t("form.optional") : undefined}
          hint={measure === "count" ? t("limits.assetHint") : undefined}
          error={readError("asset")}
        >
          <AssetInput
            id={id("asset")}
            value={draft.asset}
            invalid={readError("asset") !== undefined}
            onChange={(next) => onChange({asset: next})}
          />
        </Field>
        <Field id={id("ceiling")} label={t("limits.ceiling")} hint={readCeilingHint()} error={readError("ceiling")}>
          <Input
            id={id("ceiling")}
            autoComplete="off"
            inputMode={measure === "count" ? "numeric" : "decimal"}
            className="text-right tabular-nums"
            aria-invalid={readError("ceiling") !== undefined}
            value={draft.ceiling}
            onChange={(event) => onChange({ceiling: event.target.value})}
          />
        </Field>
      </div>
      <div className="grid gap-3">
        <Label className="w-fit font-normal">
          <Checkbox checked={draft.windowed} onCheckedChange={(windowed) => onChange({windowed})} />
          {t("limits.windowed")}
        </Label>
        {(draft.windowed || usesClock(draft)) && (
          <div className="grid items-start gap-4 sm:grid-cols-3">
            {draft.windowed && (
              <>
                <Field id={id("from")} label={t("limits.from")} error={readError("from")}>
                  <Input
                    id={id("from")}
                    type="time"
                    aria-invalid={readError("from") !== undefined}
                    value={draft.from}
                    onChange={(event) => onChange({from: event.target.value})}
                  />
                </Field>
                <Field
                  id={id("to")}
                  label={t("limits.to")}
                  hint={draft.from && draft.to && draft.to < draft.from ? t("limits.crosses") : t("limits.toHint")}
                  error={readError("to")}
                >
                  <Input
                    id={id("to")}
                    type="time"
                    aria-invalid={readError("to") !== undefined}
                    value={draft.to}
                    onChange={(event) => onChange({to: event.target.value})}
                  />
                </Field>
              </>
            )}
            <Field
              id={id("timezone")}
              label={t("limits.timezone")}
              hint={t("limits.timezoneHint")}
              error={readError("timezone")}
            >
              <SearchSelect
                id={id("timezone")}
                options={listTimeZones().map((zone) => ({value: zone, label: zone}))}
                value={draft.timezone}
                onChange={(timezone) => onChange({timezone})}
                placeholder={t("limits.timezone")}
                searchPlaceholder={t("limits.timezoneSearch")}
                emptyText={t("limits.timezoneEmpty")}
              />
            </Field>
          </div>
        )}
      </div>
      <Field
        id={id("description")}
        label={t("fields.description")}
        optional={t("form.optional")}
        error={readError("description")}
      >
        <Input
          id={id("description")}
          autoComplete="off"
          maxLength={maxDescription}
          value={draft.description}
          onChange={(event) => onChange({description: event.target.value})}
        />
      </Field>
    </RowCard>
  );
}
