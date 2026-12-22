import {useTranslation} from "react-i18next";
import {DayPicker} from "@/components/DayPicker";
import {Field} from "@/components/Field";
import type {TenantKind} from "./queries";

interface ContractEndFieldProps {
  id: string;
  kind: TenantKind;
  value: string;
  onChange: (value: string) => void;
  checked: boolean;
}

// needsContractEnd says whether the contract has to have an end: the license of an installation is dated by it
// (ADR 39).
export function needsContractEnd(kind: TenantKind): boolean {
  return kind === "byoc";
}

export function ContractEndField({id, kind, value, onChange, checked}: ContractEndFieldProps) {
  const {t} = useTranslation("ops");
  const required = needsContractEnd(kind);
  const error = checked && required && !value ? t("tenants.required") : undefined;
  return (
    <Field
      id={id}
      label={t("tenants.contractEnd")}
      optional={required ? undefined : t("tenants.optional")}
      hint={required ? t("tenants.contractEndHint") : undefined}
      error={error}
    >
      <DayPicker id={id} value={value} onChange={onChange} clearable={!required} invalid={error !== undefined} />
    </Field>
  );
}
