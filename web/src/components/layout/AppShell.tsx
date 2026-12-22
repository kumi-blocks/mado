import {type ReactNode, useEffect, useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {Link, useLocation, useNavigate} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {useTheme} from "next-themes";
import {
  RiBuilding2Line,
  RiComputerLine,
  RiExpandUpDownLine,
  RiHistoryLine,
  RiLogoutBoxRLine,
  RiMoonLine,
  RiSearchLine,
  RiSettings3Line,
  RiShieldCheckLine,
  RiShieldFlashLine,
  RiSunLine,
} from "@remixicon/react";
import {cn} from "cn";
import {Badge} from "@/components/ui/badge";
import {Button} from "@/components/ui/button";
import {KumiMark, KumiWordmark} from "@/components/brand/KumiLogo";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import {Avatar, AvatarFallback} from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {Kbd} from "@/components/ui/kbd";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import {Separator} from "@/components/ui/separator";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import {Tooltip, TooltipContent, TooltipProvider, TooltipTrigger} from "@/components/ui/tooltip";
import {canCall, logout, readTenantLabel, useMe, type Me} from "@/api/session";
import {buildSignInURL, goTo} from "@/api/navigation";
import {usePersonName} from "@/lib/people";
import {buildMenu, buildSettingsMenu, isSwitchedOff, type NavItem, type NavSection} from "@/lib/nav";
import {notifyProblem} from "@/components/ProblemAlert";
import {SettingsDialog} from "@/components/layout/SettingsDialog";
import {useOpenSettings} from "@/components/layout/settingsLink";
import {overviewTenantsQuery} from "@/routes/overview/queries";

// AppShell is the frame of every signed-in page: the sidebar with the daily work, the top bar with the page's
// place, "Go to" and RiSettings3Line, and the RiSettings3Line dialog.
export function AppShell({children}: {children: ReactNode}) {
  const {t} = useTranslation();
  const [commandOpen, setCommandOpen] = useState(false);
  useRecordRecent();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setCommandOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <TooltipProvider delay={300}>
      <SidebarProvider>
        <a
          href="#content"
          className="sr-only z-50 rounded-md bg-background px-3 py-2 text-sm font-medium focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
        >
          {t("shell.skip")}
        </a>
        <AppSidebar />
        <SidebarInset className="min-w-0">
          <TopBar onGoTo={() => setCommandOpen(true)} />
          <div
            id="content"
            tabIndex={-1}
            className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 outline-none md:px-8"
          >
            {children}
          </div>
        </SidebarInset>
        <GoToMenu open={commandOpen} onOpenChange={setCommandOpen} />
        <SettingsDialog />
      </SidebarProvider>
    </TooltipProvider>
  );
}

// findActiveItem answers the menu item the page belongs to: the one whose address is the longest start of it.
function findActiveItem(menu: NavSection[], pathname: string): {section: NavSection; item: NavItem} | undefined {
  let found: {section: NavSection; item: NavItem} | undefined;
  for (const section of menu) {
    for (const item of section.items) {
      const matches = item.to === "/" ? pathname === "/" : pathname === item.to || pathname.startsWith(`${item.to}/`);
      if (matches && (!found || item.to.length > found.item.to.length)) {
        found = {section, item};
      }
    }
  }
  return found;
}

const RECENT_KEY = "mado.recent-pages";

function readRecent(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter((key): key is string => typeof key === "string") : [];
  } catch {
    return [];
  }
}

// useRecordRecent keeps, in this browser, the last pages of the menu the person opened, for "Go to".
function useRecordRecent() {
  const me = useMe();
  const {pathname} = useLocation();
  const key = findActiveItem(buildMenu(me), pathname)?.item.key;
  useEffect(() => {
    if (!key) return;
    const recent = [key, ...readRecent().filter((stored) => stored !== key)].slice(0, 5);
    localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
  }, [key]);
}

function readInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[words.length - 1][0]).toUpperCase();
}

// IdentitySeal says whose console this is before anything else: the organization's own logo when it set one, or
// Kumi's mark, and Kumi's wordmark in Kumi's operations.
function IdentitySeal({me}: {me: Me}) {
  const {t} = useTranslation();
  const brand = me.brand ?? {};
  const platform = me.area === "platform";
  const name = brand.display_name || readTenantLabel(me, t("platformName"));
  const {resolvedTheme} = useTheme();
  const logo = resolvedTheme === "dark" ? brand.logo_dark_url || brand.logo_url : brand.logo_url || brand.logo_dark_url;
  const [broken, setBroken] = useState("");
  if (platform) {
    return (
      <div className="flex h-10 items-center gap-2 px-1 group-data-[collapsible=icon]:px-0" title={me.tenant_id}>
        <KumiMark className="hidden size-8 shrink-0 group-data-[collapsible=icon]:block" />
        <KumiWordmark label={name} className="h-8 w-auto shrink-0 group-data-[collapsible=icon]:hidden" />
        <Badge variant="outline" className="ml-auto group-data-[collapsible=icon]:hidden">
          {t("area.platform")}
        </Badge>
      </div>
    );
  }
  return (
    <div className="flex h-10 items-center gap-2.5 px-1 group-data-[collapsible=icon]:px-0">
      <span className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-card">
        {logo && logo !== broken ? (
          <img
            src={logo}
            alt=""
            data-testid="brand-logo"
            className="size-7 object-contain"
            onError={() => setBroken(logo)}
          />
        ) : (
          <KumiMark className="size-5" />
        )}
      </span>
      <div className="grid min-w-0 leading-tight group-data-[collapsible=icon]:hidden">
        <span className="truncate text-sm font-semibold" title={me.tenant_id}>
          {name}
        </span>
        <span className="truncate text-xs text-muted-foreground">{t("area.tenant")}</span>
      </div>
    </div>
  );
}

function AppSidebar() {
  const {t} = useTranslation();
  const me = useMe();
  const {pathname} = useLocation();
  const {isMobile, setOpenMobile} = useSidebar();
  const menu = buildMenu(me);
  const active = findActiveItem(menu, pathname);

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="border-b border-sidebar-border px-3 py-3">
        <IdentitySeal me={me} />
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label={t("nav.main")}>
          {menu.map((section) => (
            <SidebarGroup key={section.key} data-testid={`nav-${section.key}`} className="py-1.5">
              {section.key !== "home" && <SidebarGroupLabel className="text-xs">{t(section.label)}</SidebarGroupLabel>}
              <SidebarGroupContent>
                <SidebarMenu>
                  {section.items.map((item) => {
                    const Icon = item.icon;
                    return (
                      <SidebarMenuItem key={item.key}>
                        <SidebarMenuButton
                          isActive={active?.item.key === item.key}
                          tooltip={t(item.label)}
                          render={<Link to={item.to} onClick={() => isMobile && setOpenMobile(false)} />}
                        >
                          <Icon aria-hidden />
                          <span>{t(item.label)}</span>
                        </SidebarMenuButton>
                        {isSwitchedOff(me, item) && (
                          <SidebarMenuBadge className="font-normal text-muted-foreground">
                            {t("nav.off")}
                          </SidebarMenuBadge>
                        )}
                      </SidebarMenuItem>
                    );
                  })}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ))}
        </nav>
      </SidebarContent>
      <SidebarFooter className="border-t border-sidebar-border">
        <UserMenu me={me} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

function readSessionLine(me: Me, t: (key: string) => string): string {
  if (me.mfa) return t("session.mfa");
  return me.mfa_required ? t("session.noMfa") : t("session.mfaOff");
}

function UserMenu({me}: {me: Me}) {
  const {t} = useTranslation();
  const {theme = "system", setTheme} = useTheme();
  const openSettings = useOpenSettings();
  const tokenName = me.user.name !== me.user.subject ? me.user.name : "";
  const personName = usePersonName(me, tokenName ? "" : me.user.subject);
  const name = tokenName || personName || t("session.someone");
  const SessionIcon = me.mfa ? RiShieldCheckLine : RiShieldFlashLine;

  const signOut = async () => {
    try {
      await logout();
      goTo(buildSignInURL());
    } catch (error) {
      notifyProblem(error, t);
    }
  };

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <SidebarMenuButton
                size="lg"
                data-testid="user-menu"
                aria-label={t("session.menu")}
                className="data-popup-open:bg-sidebar-accent"
              />
            }
          >
            <Avatar aria-hidden className="size-8 rounded-lg">
              <AvatarFallback className="rounded-lg bg-sidebar-accent text-xs font-semibold">
                {readInitials(name)}
              </AvatarFallback>
            </Avatar>
            <span className="grid min-w-0 flex-1 text-left leading-tight">
              <span className="truncate text-sm font-medium" title={me.user.subject}>
                {name}
              </span>
              <span
                className="flex items-center gap-1 truncate text-xs text-muted-foreground"
                title={readSessionLine(me, t)}
              >
                <SessionIcon className={cn("size-3 shrink-0", me.mfa ? "text-success" : "text-warning")} aria-hidden />
                <span className="truncate">{me.user.email || readSessionLine(me, t)}</span>
              </span>
            </span>
            <RiExpandUpDownLine className="ml-auto size-4 opacity-60" aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="w-(--anchor-width) min-w-60">
            <DropdownMenuGroup>
              <DropdownMenuLabel className="grid font-normal">
                <span className="truncate text-sm font-medium">{name}</span>
                {me.user.email && <span className="truncate text-xs text-muted-foreground">{me.user.email}</span>}
                <span className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                  <SessionIcon
                    className={cn("size-3.5 shrink-0", me.mfa ? "text-success" : "text-warning")}
                    aria-hidden
                  />
                  {readSessionLine(me, t)}
                </span>
              </DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => openSettings("account")}>
                <RiSettings3Line />
                {t("settings.open")}
              </DropdownMenuItem>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <RiComputerLine />
                  {t("session.theme")}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  <DropdownMenuRadioGroup value={theme} onValueChange={setTheme}>
                    <DropdownMenuRadioItem value="system">
                      <RiComputerLine />
                      {t("session.themes.system")}
                    </DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="light">
                      <RiSunLine />
                      {t("session.themes.light")}
                    </DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="dark">
                      <RiMoonLine />
                      {t("session.themes.dark")}
                    </DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => void signOut()}>
              <RiLogoutBoxRLine />
              {t("session.signOut")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function TopBar({onGoTo}: {onGoTo: () => void}) {
  const {t} = useTranslation();
  const me = useMe();
  const {pathname} = useLocation();
  const openSettings = useOpenSettings();
  const active = findActiveItem(buildMenu(me), pathname);

  return (
    <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center gap-2 border-b bg-background/90 px-3 backdrop-blur md:px-4">
      <SidebarTrigger aria-label={t("shell.toggleSidebar")} />
      <Separator orientation="vertical" className="mx-1 h-4 self-center" />
      {active && (
        <Breadcrumb className="min-w-0">
          <BreadcrumbList className="flex-nowrap">
            {active.section.key !== "home" && (
              <>
                <BreadcrumbItem className="hidden md:inline-flex">{t(active.section.label)}</BreadcrumbItem>
                <BreadcrumbSeparator className="hidden md:inline-flex" />
              </>
            )}
            <BreadcrumbItem className="min-w-0">
              {pathname === active.item.to ? (
                <BreadcrumbPage className="truncate">{t(active.item.label)}</BreadcrumbPage>
              ) : (
                <BreadcrumbLink render={<Link to={active.item.to} />} className="truncate">
                  {t(active.item.label)}
                </BreadcrumbLink>
              )}
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
      )}
      <div className="ml-auto flex items-center gap-1.5">
        <Button
          variant="outline"
          size="sm"
          onClick={onGoTo}
          aria-label={t("shell.goTo")}
          className="justify-start gap-2 text-muted-foreground sm:w-56 md:w-64"
        >
          <RiSearchLine data-icon="inline-start" />
          <span className="hidden flex-1 text-left font-normal sm:inline">{t("shell.search")}</span>
          <Kbd className="hidden sm:inline-flex">⌘K</Kbd>
        </Button>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("settings.open")}
                onClick={() => openSettings("account")}
              />
            }
          >
            <RiSettings3Line />
          </TooltipTrigger>
          <TooltipContent>{t("settings.open")}</TooltipContent>
        </Tooltip>
      </div>
    </header>
  );
}

// GoToMenu is ⌘K: the pages opened lately, every page and settings section the person may open, the tenants for
// Kumi's operators, and the theme and sign-out, by name.
function GoToMenu({open, onOpenChange}: {open: boolean; onOpenChange: (open: boolean) => void}) {
  const {t} = useTranslation();
  const me = useMe();
  const navigate = useNavigate();
  const openSettings = useOpenSettings();
  const {setTheme} = useTheme();
  const pages = buildMenu(me).flatMap((section) => section.items);
  const settings = buildSettingsMenu(me);
  const recent = open
    ? readRecent()
        .map((key) => pages.find((item) => item.key === key))
        .filter((item): item is NavItem => item !== undefined)
    : [];
  const readsTenants = me.area === "platform" && canCall(me, "kanri.listTenants");
  const tenants = useQuery({...overviewTenantsQuery, enabled: open && readsTenants});

  const run = (action: () => void) => {
    onOpenChange(false);
    action();
  };

  const signOut = async () => {
    try {
      await logout();
      goTo(buildSignInURL());
    } catch (error) {
      notifyProblem(error, t);
    }
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("shell.goTo")}
      description={t("shell.goToPlaceholder")}
    >
      <Command>
        <CommandInput placeholder={t("shell.goToPlaceholder")} />
        <CommandList>
          <CommandEmpty>{t("shell.goToEmpty")}</CommandEmpty>
          {recent.length > 0 && (
            <CommandGroup heading={t("shell.recent")}>
              {recent.map((item) => (
                <CommandItem
                  key={item.key}
                  value={`recent ${t(item.label)}`}
                  onSelect={() => run(() => void navigate({to: item.to}))}
                >
                  <RiHistoryLine aria-hidden />
                  {t(item.label)}
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          <CommandGroup heading={t("shell.pages")}>
            {pages.map((item) => {
              const Icon = item.icon;
              return (
                <CommandItem
                  key={item.key}
                  value={`page ${t(item.label)}`}
                  onSelect={() => run(() => void navigate({to: item.to}))}
                >
                  <Icon aria-hidden />
                  {t(item.label)}
                </CommandItem>
              );
            })}
          </CommandGroup>
          {readsTenants && (tenants.data?.tenants ?? []).length > 0 && (
            <CommandGroup heading={t("nav.tenants")}>
              {(tenants.data?.tenants ?? []).map((tenant) => (
                <CommandItem
                  key={tenant.id}
                  value={`tenant ${tenant.name} ${tenant.id}`}
                  onSelect={() =>
                    run(() => void navigate({to: "/ops/tenants/$tenantId", params: {tenantId: tenant.id}}))
                  }
                >
                  <RiBuilding2Line aria-hidden />
                  {tenant.name}
                  <CommandShortcut className="font-mono tracking-normal">{tenant.plan?.id}</CommandShortcut>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          <CommandGroup heading={t("shell.settings")}>
            {settings.map((section) => {
              const Icon = section.icon;
              return (
                <CommandItem
                  key={section.key}
                  value={`settings ${t(section.label)}`}
                  onSelect={() => run(() => openSettings(section.key))}
                >
                  <Icon aria-hidden />
                  {t(section.label)}
                </CommandItem>
              );
            })}
          </CommandGroup>
          <CommandSeparator />
          <CommandGroup heading={t("shell.actions")}>
            <CommandItem value="action theme light" onSelect={() => run(() => setTheme("light"))}>
              <RiSunLine aria-hidden />
              {t("shell.themeLight")}
            </CommandItem>
            <CommandItem value="action theme dark" onSelect={() => run(() => setTheme("dark"))}>
              <RiMoonLine aria-hidden />
              {t("shell.themeDark")}
            </CommandItem>
            <CommandItem value="action theme system" onSelect={() => run(() => setTheme("system"))}>
              <RiComputerLine aria-hidden />
              {t("shell.themeSystem")}
            </CommandItem>
            <CommandItem value="action sign out" onSelect={() => run(() => void signOut())}>
              <RiLogoutBoxRLine aria-hidden />
              {t("session.signOut")}
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
