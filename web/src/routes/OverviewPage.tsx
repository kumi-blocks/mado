import {useTranslation} from "react-i18next";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Badge} from "@/components/ui/badge";
import {Card, CardContent, CardHeader, CardTitle} from "@/components/ui/card";
import {PageHeader} from "@/components/layout/Shell";
import {readTenantLabel, useMe} from "@/api/session";
import {CopyField} from "@/components/CopyField";

export function OverviewPage() {
  const {t} = useTranslation();
  const me = useMe();
  const products = me.products ?? [];
  return (
    <>
      <PageHeader title={readTenantLabel(me, t("platformName"))} subtitle={t("overview.title")} />
      {me.area === "tenant" && (
        <Card className="mb-4">
          <CardHeader>
            <CardTitle className="text-base">{t("overview.link")}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2 text-sm text-muted-foreground">
            <p>{t("overview.linkHint")}</p>
            <CopyField value={`${window.location.origin}/t/${me.tenant_id}`} label={t("overview.link")} />
          </CardContent>
        </Card>
      )}
      {me.contract_unavailable && (
        <Alert className="mb-4">
          <AlertDescription>{t("overview.contractUnavailable")}</AlertDescription>
        </Alert>
      )}
      {products.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("overview.products")}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2">
            {products.map((product) => (
              <div key={product.name} className="flex items-center justify-between text-sm">
                <span className="font-medium capitalize">{product.name}</span>
                <span className="flex gap-1">
                  {!product.installed && <Badge variant="secondary">{t("overview.notInstalled")}</Badge>}
                  {product.contracted ? (
                    <Badge variant="secondary">{t("overview.contracted")}</Badge>
                  ) : (
                    <Badge variant="outline">{t("overview.notContracted")}</Badge>
                  )}
                  {product.usage_blocked && <Badge variant="destructive">{t("overview.usageBlocked")}</Badge>}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </>
  );
}
