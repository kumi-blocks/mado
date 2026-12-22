import type {ReactNode} from "react";
import {useTranslation} from "react-i18next";
import {DateTime} from "@/components/data/DateTime";
import {CopyButton} from "@/components/CopyField";
import {formatRelative} from "@/lib/dates";

interface LicenseFactsProps {
  expiresAt: string;
  notBefore: string;
  products: string[];
  id: string;
  contractEnd?: string;
}

// LicenseFacts are the dates and the products of one license, its expiry first.
export function LicenseFacts({expiresAt, notBefore, products, id, contractEnd}: LicenseFactsProps) {
  const {t} = useTranslation("licenses");
  const facts: {label: string; value: ReactNode}[] = [
    {
      label: t("expires"),
      value: (
        <>
          <DateTime value={expiresAt} format="day" />{" "}
          <span className="text-muted-foreground">({formatRelative(expiresAt)})</span>
        </>
      ),
    },
    ...(contractEnd ? [{label: t("contractEnd"), value: contractEnd}] : []),
    {label: t("from"), value: <DateTime value={notBefore} format="day" />},
    {label: t("products"), value: <span className="capitalize">{products.join(", ")}</span>},
    {
      label: t("id"),
      value: (
        <span className="flex min-w-0 items-center gap-1 font-mono text-[13px]">
          <span className="truncate">{id}</span>
          <CopyButton value={id} label={t("id")} />
        </span>
      ),
    },
  ];
  return (
    <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
      {facts.map((fact) => (
        <div key={fact.label} className="grid min-w-0 content-start gap-1">
          <dt className="text-xs text-muted-foreground">{fact.label}</dt>
          <dd className="min-w-0 text-sm">{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}
