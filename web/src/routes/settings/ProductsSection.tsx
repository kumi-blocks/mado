import {useTranslation} from "react-i18next";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Badge} from "@/components/ui/badge";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {PageHeader} from "@/components/layout/Shell";
import {useMe} from "@/api/session";

// ProductsPage is Settings > Products, read only: the contract is commercial, Kanri's, and changes through the
// operator; turning on a product the tenant did not contract would do nothing, since the product refuses (ADR 32).
export function ProductsPage() {
  const {t} = useTranslation("settings");
  const {t: tc} = useTranslation();
  const me = useMe();
  const products = me.products ?? [];
  return (
    <>
      <PageHeader title={t("products.title")} subtitle={t("products.subtitle")} />
      {me.contract_unavailable && (
        <Alert className="mb-4">
          <AlertDescription>{tc("overview.contractUnavailable")}</AlertDescription>
        </Alert>
      )}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("products.name")}</TableHead>
            <TableHead>{t("products.contract")}</TableHead>
            <TableHead>{t("products.installation")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {products.map((product) => (
            <TableRow key={product.name}>
              <TableCell className="font-medium capitalize">{product.name}</TableCell>
              <TableCell className="flex gap-1">
                {product.contracted ? (
                  <Badge variant="secondary">{tc("overview.contracted")}</Badge>
                ) : (
                  <Badge variant="outline">{tc("overview.notContracted")}</Badge>
                )}
                {product.usage_blocked && <Badge variant="destructive">{tc("overview.usageBlocked")}</Badge>}
              </TableCell>
              <TableCell>
                {product.installed ? (
                  t("products.installed")
                ) : (
                  <Badge variant="secondary">{tc("overview.notInstalled")}</Badge>
                )}
              </TableCell>
            </TableRow>
          ))}
          {products.length === 0 && (
            <TableRow>
              <TableCell colSpan={3} className="text-center text-muted-foreground">
                {tc("states.empty")}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </>
  );
}
