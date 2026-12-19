import {Link} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {RiArrowRightSLine, RiFileList3Line} from "@remixicon/react";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";
import {Card, CardContent, CardDescription, CardHeader, CardTitle} from "@/components/ui/card";
import {Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle} from "@/components/ui/item";
import {KumiWordmark} from "@/components/brand/KumiLogo";
import {CopyField} from "@/components/CopyField";
import {PageHeader} from "@/components/layout/PageHeader";
import {useOpenSettings} from "@/components/layout/settingsLink";
import {readTenantLabel, useMe} from "@/api/session";
import {buildMenu} from "@/lib/nav";
import {ProductState} from "@/routes/settings/ProductsSection";
import {PlatformOverview} from "./overview/PlatformOverview";
import {TenantOverview} from "./overview/TenantOverview";

// OverviewPage is where the console opens: for an organization, its money, activity and webhooks at a glance with its
// contract and sign-in address; for Kumi's operators, the tenants, the platform's changes and the signing key.
export function OverviewPage() {
  const {t} = useTranslation();
  const me = useMe();
  const openSettings = useOpenSettings();
  const tenant = me.area === "tenant";
  const products = me.products ?? [];
  const shortcuts = buildMenu(me)
    .flatMap((section) => section.items)
    .filter((item) => ["tenants", "plans", "people", "team"].includes(item.key));

  return (
    <>
      <PageHeader
        title={
          tenant ? (
            readTenantLabel(me, t("platformName"))
          ) : (
            <KumiWordmark label={t("platformName")} className="-my-1 h-9 w-auto" />
          )
        }
        subtitle={tenant ? t("overview.subtitle") : t("overview.subtitlePlatform")}
        actions={
          tenant &&
          products.length > 0 && (
            <Button variant="outline" onClick={() => openSettings("products")}>
              <RiFileList3Line data-icon="inline-start" />
              {t("settings.products")}
            </Button>
          )
        }
      />
      <div className="grid gap-6">
        {me.contract_unavailable && (
          <Alert>
            <AlertDescription>{t("overview.contractUnavailable")}</AlertDescription>
          </Alert>
        )}
        {tenant ? <TenantOverview /> : <PlatformOverview />}
        <div className="grid gap-4 lg:grid-cols-3">
          {tenant && products.length > 0 && (
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="text-base font-semibold">{t("overview.products")}</CardTitle>
                <CardDescription>{t("overview.productsHint")}</CardDescription>
              </CardHeader>
              <CardContent>
                <ItemGroup className="-mx-2 gap-0">
                  {products.map((product) => (
                    <Item key={product.name} size="xs">
                      <ItemContent>
                        <ItemTitle className="capitalize">{product.name}</ItemTitle>
                        <ItemDescription className="text-xs">
                          {t(`overview.descriptions.${product.name}`, {defaultValue: ""})}
                        </ItemDescription>
                      </ItemContent>
                      <ItemActions>
                        <ProductState product={product} />
                      </ItemActions>
                    </Item>
                  ))}
                </ItemGroup>
              </CardContent>
            </Card>
          )}
          {tenant && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base font-semibold">{t("overview.link")}</CardTitle>
                <CardDescription>{t("overview.linkHint")}</CardDescription>
              </CardHeader>
              <CardContent>
                <CopyField value={window.location.origin} label={t("overview.link")} />
              </CardContent>
            </Card>
          )}
          {!tenant && shortcuts.length > 0 && (
            <Card className="lg:col-span-3">
              <CardHeader>
                <CardTitle className="text-base font-semibold">{t("overview.start")}</CardTitle>
              </CardHeader>
              <CardContent>
                <ItemGroup className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                  {shortcuts.map((item) => {
                    const Icon = item.icon;
                    return (
                      <Item key={item.key} variant="outline" size="sm" render={<Link to={item.to} />}>
                        <ItemMedia variant="icon">
                          <Icon aria-hidden />
                        </ItemMedia>
                        <ItemContent>
                          <ItemTitle>{t(item.label)}</ItemTitle>
                          <ItemDescription className="text-xs">{t(`overview.shortcuts.${item.key}`)}</ItemDescription>
                        </ItemContent>
                        <ItemActions>
                          <RiArrowRightSLine aria-hidden className="size-4 text-muted-foreground" />
                        </ItemActions>
                      </Item>
                    );
                  })}
                </ItemGroup>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
