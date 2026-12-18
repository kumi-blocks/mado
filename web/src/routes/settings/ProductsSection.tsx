import {useTranslation} from "react-i18next";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {StatusBadge} from "@/components/data/StatusBadge";
import {SettingsHeading} from "@/components/layout/SettingsHeading";
import {type Me, useMe} from "@/api/session";

type Product = NonNullable<Me["products"]>[number];

// ProductState is the contract's word for a product, and what stops it from working when something does.
export function ProductState({product}: {product: Product}) {
  const {t} = useTranslation();
  if (!product.contracted) return <StatusBadge tone="neutral">{t("overview.notContracted")}</StatusBadge>;
  return (
    <span className="flex flex-wrap gap-1">
      <StatusBadge tone={product.usage_blocked || !product.installed ? "neutral" : "success"}>
        {t("overview.contracted")}
      </StatusBadge>
      {product.usage_blocked && <StatusBadge tone="danger">{t("overview.usageBlocked")}</StatusBadge>}
      {!product.installed && <StatusBadge tone="warning">{t("overview.notInstalled")}</StatusBadge>}
    </span>
  );
}

// ProductsSection is Settings > Products and contract, read only: the contract is commercial, Kanri's, and changes
// through the operator; turning on a product the tenant did not contract would do nothing, since the product refuses
// (ADR 32).
export function ProductsSection() {
  const {t} = useTranslation("settings");
  const {t: tc} = useTranslation();
  const me = useMe();
  const products = me.products ?? [];
  return (
    <>
      <SettingsHeading title={t("products.title")} description={t("products.subtitle")} />
      {me.contract_unavailable && (
        <Alert className="mb-4">
          <AlertDescription>{tc("overview.contractUnavailable")}</AlertDescription>
        </Alert>
      )}
      {me.tenant_name && (
        <p className="mb-4 text-sm text-muted-foreground">{t("products.contractOf", {name: me.tenant_name})}</p>
      )}
      <div className="overflow-hidden rounded-lg border bg-card">
        <Table aria-label={t("products.title")}>
          <TableHeader className="bg-muted/60">
            <TableRow className="hover:bg-transparent">
              <TableHead className="h-8 px-3 text-xs text-muted-foreground">{t("products.name")}</TableHead>
              <TableHead className="h-8 px-3 text-xs text-muted-foreground">{t("products.what")}</TableHead>
              <TableHead className="h-8 px-3 text-xs text-muted-foreground">{t("products.state")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {products.map((product) => (
              <TableRow key={product.name}>
                <TableCell className="h-10 px-3 font-medium capitalize">{product.name}</TableCell>
                <TableCell className="h-10 px-3 whitespace-normal text-muted-foreground">
                  {tc(`overview.descriptions.${product.name}`, {defaultValue: ""})}
                </TableCell>
                <TableCell className="h-10 px-3">
                  <ProductState product={product} />
                </TableCell>
              </TableRow>
            ))}
            {products.length === 0 && (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={3} className="h-12 px-3 text-center text-muted-foreground">
                  {t("products.empty")}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
