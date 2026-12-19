import {Link} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {RiArrowRightSLine} from "@remixicon/react";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";
import {CopyField} from "@/components/CopyField";
import {Section} from "@/components/data/Section";
import {PageHeader} from "@/components/layout/PageHeader";
import {useOpenSettings} from "@/components/layout/settingsLink";
import {readTenantLabel, useMe} from "@/api/session";
import {buildMenu} from "@/lib/nav";
import {ProductState} from "@/routes/settings/ProductsSection";

// OverviewPage is where the console opens: the organization's contract and the address its people sign in at,
// and for Kumi's operators the places their work starts.
export function OverviewPage() {
  const {t} = useTranslation();
  const me = useMe();
  const openSettings = useOpenSettings();
  const products = me.products ?? [];
  const shortcuts = buildMenu(me)
    .flatMap((section) => section.items)
    .filter((item) => ["tenants", "plans", "people", "team"].includes(item.key));

  return (
    <>
      <PageHeader
        title={readTenantLabel(me, t("platformName"))}
        subtitle={me.area === "platform" ? t("overview.subtitlePlatform") : t("overview.subtitle")}
      />
      <div className="grid gap-8">
        {me.contract_unavailable && (
          <Alert>
            <AlertDescription>{t("overview.contractUnavailable")}</AlertDescription>
          </Alert>
        )}
        {products.length > 0 && (
          <Section
            title={t("overview.products")}
            description={t("overview.productsHint")}
            actions={
              me.area === "tenant" && (
                <Button variant="ghost" size="sm" onClick={() => openSettings("products")}>
                  {t("settings.products")}
                  <RiArrowRightSLine />
                </Button>
              )
            }
          >
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {products.map((product) => (
                <li key={product.name} className="flex flex-col gap-2 rounded-lg border bg-card p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold capitalize">{product.name}</span>
                    <ProductState product={product} />
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {t(`overview.descriptions.${product.name}`, {defaultValue: ""})}
                  </p>
                </li>
              ))}
            </ul>
          </Section>
        )}
        {shortcuts.length > 0 && (
          <Section title={t("overview.start")}>
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {shortcuts.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.key}>
                    <Link
                      to={item.to}
                      className="group flex h-full items-start gap-3 rounded-lg border bg-card p-4 hover:border-primary/40 hover:bg-accent/40"
                    >
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-accent text-accent-foreground">
                        <Icon className="size-4" aria-hidden />
                      </span>
                      <span className="grid gap-0.5">
                        <span className="font-medium group-hover:text-primary">{t(item.label)}</span>
                        <span className="text-sm text-muted-foreground">{t(`overview.shortcuts.${item.key}`)}</span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </Section>
        )}
        {me.area === "tenant" && (
          <Section title={t("overview.link")} description={t("overview.linkHint")}>
            <div className="max-w-xl">
              <CopyField value={window.location.origin} label={t("overview.link")} />
            </div>
          </Section>
        )}
      </div>
    </>
  );
}
