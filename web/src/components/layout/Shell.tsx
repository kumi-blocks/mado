import {type ReactNode} from "react";
import {Link} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {LogOut, ShieldAlert, ShieldCheck} from "lucide-react";
import {Button} from "@/components/ui/button";
import {Separator} from "@/components/ui/separator";
import {logout, readTenantLabel, useMe} from "@/api/session";
import {usePersonName} from "@/lib/people";
import {buildSignInURL, goTo} from "@/api/navigation";
import {buildMenu, type NavSection} from "@/lib/nav";
import {notifyProblem} from "@/components/ProblemAlert";

export function Shell({children}: {children: ReactNode}) {
  const {t} = useTranslation();
  const me = useMe();
  const menu = buildMenu(me);
  const main = menu.filter((section) => section.group === "main");
  const settings = menu.filter((section) => section.group === "settings");
  const brand = me.brand ?? {};
  const tokenName = me.user.name !== me.user.subject ? me.user.name : "";
  const personName = usePersonName(me, tokenName ? "" : me.user.subject);
  const name = tokenName || personName || t("session.someone");

  const signOut = async () => {
    try {
      await logout();
      goTo(buildSignInURL());
    } catch (error) {
      notifyProblem(error, t);
    }
  };

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      <aside className="flex w-60 shrink-0 flex-col border-r bg-sidebar text-sidebar-foreground px-3 py-4">
        <div className="px-2 pb-4">
          <div className="text-sm font-semibold">{t("product")}</div>
          <div className="flex items-center gap-2 pt-1">
            {brand.logo_url && (
              <picture>
                {brand.logo_dark_url && <source srcSet={brand.logo_dark_url} media="(prefers-color-scheme: dark)" />}
                <img
                  src={brand.logo_url}
                  alt=""
                  className="size-6 rounded object-contain"
                  referrerPolicy="no-referrer"
                />
              </picture>
            )}
            <div className="truncate text-sm" title={me.tenant_id}>
              {brand.display_name || readTenantLabel(me, t("platformName"))}
            </div>
          </div>
          <div className="text-xs text-muted-foreground">{t(`area.${me.area}`)}</div>
        </div>
        <nav aria-label={t("product")} className="flex flex-1 flex-col gap-4">
          <MenuSections sections={main} />
          {settings.length > 0 && (
            <div className="flex flex-col gap-4" data-testid="nav-settings">
              <div className="px-2 text-xs font-semibold text-foreground">{t("nav.settings")}</div>
              <MenuSections sections={settings} />
            </div>
          )}
        </nav>
        <Separator className="my-3" />
        <div className="flex flex-col gap-2 px-2 text-xs">
          <div className="truncate font-medium" title={me.user.subject}>
            {name}
          </div>
          <div className="flex items-center gap-1 text-muted-foreground">
            {me.mfa ? (
              <ShieldCheck className="size-3.5 text-emerald-600" />
            ) : (
              <ShieldAlert className="size-3.5 text-amber-600" />
            )}
            {me.mfa ? t("session.mfa") : me.mfa_required ? t("session.noMfa") : t("session.mfaOff")}
          </div>
          <Button variant="outline" size="sm" onClick={() => void signOut()}>
            <LogOut />
            {t("session.signOut")}
          </Button>
        </div>
      </aside>
      <main className="flex-1 overflow-x-auto px-8 py-6">{children}</main>
    </div>
  );
}

function MenuSections({sections}: {sections: NavSection[]}) {
  const {t} = useTranslation();
  return sections.map((section) => (
    <div key={section.key} data-testid={`nav-${section.key}`}>
      {section.items.length > 1 || section.label !== section.items[0].label ? (
        <div className="px-2 pb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {t(section.label)}
        </div>
      ) : null}
      <ul className="flex flex-col gap-0.5">
        {section.items.map((item) => (
          <li key={item.key}>
            <Link
              to={item.to}
              activeOptions={{exact: item.key === "overview"}}
              className="block rounded-md px-2 py-1.5 text-sm hover:bg-accent data-[status=active]:bg-accent data-[status=active]:font-medium"
            >
              {t(item.label)}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  ));
}

export function PageHeader({title, subtitle, actions}: {title: string; subtitle?: string; actions?: ReactNode}) {
  return (
    <div className="mb-6 flex items-start justify-between gap-4">
      <div>
        <h1 className="text-xl font-semibold">{title}</h1>
        {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      {actions && <div className="flex gap-2">{actions}</div>}
    </div>
  );
}
