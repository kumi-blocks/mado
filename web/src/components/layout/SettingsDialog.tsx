import {useRef, type ComponentType} from "react";
import {useTranslation} from "react-i18next";
import {cn} from "cn";
import {Dialog, DialogContent, DialogDescription, DialogTitle} from "@/components/ui/dialog";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {useMe} from "@/api/session";
import {buildSettingsMenu, isSettingsSection, type SettingsSectionKey} from "@/lib/nav";
import {useOpenSettings, useSettingsSection} from "@/components/layout/settingsLink";
import {AccountSection} from "@/routes/settings/AccountSection";
import {AuditRetentionSection} from "@/routes/settings/AuditRetentionSection";
import {BrandSection} from "@/routes/settings/BrandSection";
import {NotificationsSection} from "@/routes/settings/NotificationsSection";
import {ProductsSection} from "@/routes/settings/ProductsSection";
import {SecuritySection} from "@/routes/settings/SecuritySection";
import {SystemSection} from "@/routes/settings/SystemSection";

const contents: Record<SettingsSectionKey, ComponentType> = {
  account: AccountSection,
  system: SystemSection,
  brand: BrandSection,
  security: SecuritySection,
  notifications: NotificationsSection,
  products: ProductsSection,
  audit: AuditRetentionSection,
};

// SettingsDialog holds what is configured once and rarely changed, in sections the person may read. It opens on
// any page from ?settings=<section>; a section the person may not read opens Account instead (ADR 32, point 1).
export function SettingsDialog() {
  const {t} = useTranslation();
  const me = useMe();
  const requested = useSettingsSection();
  const openSettings = useOpenSettings();
  const contentRef = useRef<HTMLDivElement>(null);
  const sections = buildSettingsMenu(me);
  if (requested === undefined) return null;
  const current = sections.find((section) => section.key === requested) ?? sections[0];
  const Content = contents[current.key];

  return (
    <Dialog open onOpenChange={(open) => !open && openSettings(undefined)}>
      <DialogContent
        className="flex h-[100dvh] max-h-none w-full max-w-none flex-col gap-0 overflow-hidden rounded-none p-0 sm:h-[min(46rem,calc(100dvh-4rem))] sm:max-w-5xl sm:flex-row sm:rounded-xl"
        aria-describedby={undefined}
        initialFocus={contentRef}
      >
        <aside className="flex shrink-0 flex-col gap-3 border-b bg-sidebar p-3 pr-12 sm:w-60 sm:border-r sm:border-b-0 sm:pr-3">
          <DialogTitle className="px-2 pt-1 text-base font-semibold tracking-tight">{t("settings.title")}</DialogTitle>
          <DialogDescription className="sr-only">
            {me.area === "platform" ? t("settings.descriptionPlatform") : t("settings.description")}
          </DialogDescription>
          <div className="sm:hidden">
            <Select
              items={sections.map((section) => ({value: section.key, label: t(section.label)}))}
              value={current.key}
              onValueChange={(value) => isSettingsSection(value) && openSettings(value)}
            >
              <SelectTrigger className="w-full" aria-label={t("settings.sections")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {sections.map((section) => (
                    <SelectItem key={section.key} value={section.key}>
                      {t(section.label)}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
          <nav aria-label={t("settings.sections")} className="hidden sm:block">
            <ul className="grid gap-0.5">
              {sections.map((section) => {
                const Icon = section.icon;
                const selected = section.key === current.key;
                return (
                  <li key={section.key}>
                    <button
                      type="button"
                      aria-current={selected ? "page" : undefined}
                      onClick={() => openSettings(section.key)}
                      className={cn(
                        "flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm text-sidebar-foreground/75 outline-none hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring",
                        selected && "bg-sidebar-accent font-medium text-sidebar-accent-foreground",
                      )}
                    >
                      <Icon className={cn("size-4 shrink-0", !selected && "text-muted-foreground")} aria-hidden />
                      {t(section.label)}
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>
        </aside>
        <div ref={contentRef} tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto outline-none">
          <div className="mx-auto w-full max-w-3xl px-5 py-6 sm:px-10 sm:py-8">
            <Content />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
