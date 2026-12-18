import {createRootRouteWithContext, createRoute, createRouter, Outlet, redirect} from "@tanstack/react-router";
import type {QueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {Toaster} from "@/components/ui/sonner";
import {isApiError, SESSION_REQUIRED} from "@/api/problem";
import {meQuery} from "@/api/session";
import {OverviewPage} from "@/routes/OverviewPage";
import {ConsoleLayout} from "@/routes/ConsoleLayout";
import {SignInPage} from "@/routes/sign-in/SignInPage";
import {AppPage} from "@/routes/org/AppPage";
import {AppsPage} from "@/routes/org/AppsPage";
import {UserPage} from "@/routes/org/UserPage";
import {UsersPage} from "@/routes/org/UsersPage";
import {AccountPage} from "@/routes/ledger/AccountPage";
import {AssetsPage} from "@/routes/ledger/AssetsPage";
import {LedgerPage} from "@/routes/ledger/LedgerPage";
import {LedgersPage} from "@/routes/ledger/LedgersPage";
import {TransactionPage} from "@/routes/ledger/TransactionPage";
import {EventsPage} from "@/routes/events/EventsPage";
import {SubscriptionPage} from "@/routes/events/SubscriptionPage";
import {SubscriptionsPage} from "@/routes/events/SubscriptionsPage";
import {PlansPage} from "@/routes/ops/PlansPage";
import {ClientPeoplePage} from "@/routes/ops/ClientPeoplePage";
import {TenantPage} from "@/routes/ops/TenantPage";
import {TenantsPage} from "@/routes/ops/TenantsPage";
import {EntryPage} from "@/routes/audit/EntryPage";
import {SettingsPage} from "@/routes/audit/SettingsPage";
import {TrailPage} from "@/routes/audit/TrailPage";
import {NewProfilePage, ProfilePage} from "@/routes/org/ProfilePage";
import {ProfilesPage} from "@/routes/org/ProfilesPage";
import {BrandPage} from "@/routes/settings/BrandPage";
import {ProductsPage} from "@/routes/settings/ProductsPage";
import {SecurityPage} from "@/routes/settings/SecurityPage";
import {SystemPage} from "@/routes/settings/SystemPage";
import {ProblemAlert} from "@/components/ProblemAlert";

interface RouterContext {
  queryClient: QueryClient;
}

function NotFound() {
  const {t} = useTranslation();
  return <p className="p-8 text-sm text-muted-foreground">{t("states.notFound")}</p>;
}

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: () => (
    <>
      <Outlet />
      <Toaster />
    </>
  ),
  notFoundComponent: NotFound,
});

const signInRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sign-in",
  component: SignInPage,
  validateSearch: (search: Record<string, unknown>): {return_to?: string} =>
    typeof search.return_to === "string" ? {return_to: search.return_to} : {},
});

// Links of the time the tenant was in the URL go to the same page without it (ADR 30, point 5).
const legacyTenantRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/t/$",
  beforeLoad: ({location}) => {
    throw redirect({href: `/${location.pathname.split("/").slice(3).join("/")}`, replace: true});
  },
});

// The console needs the session first: without one the browser goes to the sign-in and comes back to the same page.
// The tenant is the session's, from /bff/me.
const consoleRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "console",
  beforeLoad: async ({context, location}) => {
    try {
      await context.queryClient.ensureQueryData(meQuery);
    } catch (error) {
      if (isApiError(error, SESSION_REQUIRED)) {
        throw redirect({to: "/sign-in", search: {return_to: location.href}});
      }
      throw error;
    }
  },
  component: ConsoleLayout,
  errorComponent: ({error}) => (
    <div className="p-8">
      <ProblemAlert error={error} />
    </div>
  ),
});

const overviewRoute = createRoute({getParentRoute: () => consoleRoute, path: "/", component: OverviewPage});
const usersRoute = createRoute({getParentRoute: () => consoleRoute, path: "/org/users", component: UsersPage});
const userRoute = createRoute({getParentRoute: () => consoleRoute, path: "/org/users/$userId", component: UserPage});
const appsRoute = createRoute({getParentRoute: () => consoleRoute, path: "/org/apps", component: AppsPage});
const appRoute = createRoute({getParentRoute: () => consoleRoute, path: "/org/apps/$appId", component: AppPage});
const profilesRoute = createRoute({getParentRoute: () => consoleRoute, path: "/org/profiles", component: ProfilesPage});
const newProfileRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/org/new-profile",
  component: NewProfilePage,
});
const profileRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/org/profiles/$name",
  component: ProfilePage,
});
const securityRoute = createRoute({getParentRoute: () => consoleRoute, path: "/org/security", component: SecurityPage});
const brandRoute = createRoute({getParentRoute: () => consoleRoute, path: "/org/brand", component: BrandPage});
const systemRoute = createRoute({getParentRoute: () => consoleRoute, path: "/settings/system", component: SystemPage});
const productsRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/settings/products",
  component: ProductsPage,
});

const ledgersRoute = createRoute({getParentRoute: () => consoleRoute, path: "/ledger", component: LedgersPage});
const assetsRoute = createRoute({getParentRoute: () => consoleRoute, path: "/ledger/assets", component: AssetsPage});
const accountRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/ledger/accounts/$accountId",
  component: AccountPage,
});
const transactionRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/ledger/transactions/$transactionId",
  component: TransactionPage,
});
const ledgerRoute = createRoute({getParentRoute: () => consoleRoute, path: "/ledger/$ledgerId", component: LedgerPage});
const subscriptionsRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/events/subscriptions",
  component: SubscriptionsPage,
});
const subscriptionRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/events/subscriptions/$subscriptionId",
  component: SubscriptionPage,
});
const eventsRoute = createRoute({getParentRoute: () => consoleRoute, path: "/events", component: EventsPage});

const tenantsRoute = createRoute({getParentRoute: () => consoleRoute, path: "/ops/tenants", component: TenantsPage});
const opsTenantRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/ops/tenants/$tenantId",
  component: TenantPage,
});
const plansRoute = createRoute({getParentRoute: () => consoleRoute, path: "/ops/plans", component: PlansPage});
const clientPeopleRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/ops/people",
  component: ClientPeoplePage,
  validateSearch: (search: Record<string, unknown>): {tenant?: string} =>
    typeof search.tenant === "string" ? {tenant: search.tenant} : {},
});
const trailRoute = createRoute({getParentRoute: () => consoleRoute, path: "/audit", component: TrailPage});
const entryRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/audit/entries/$entryId",
  component: EntryPage,
});
const auditSettingsRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/audit/settings",
  component: SettingsPage,
});

export const routeTree = rootRoute.addChildren([
  signInRoute,
  legacyTenantRoute,
  consoleRoute.addChildren([
    overviewRoute,
    usersRoute,
    userRoute,
    appsRoute,
    appRoute,
    profilesRoute,
    newProfileRoute,
    profileRoute,
    securityRoute,
    brandRoute,
    systemRoute,
    productsRoute,
    ledgersRoute,
    assetsRoute,
    accountRoute,
    transactionRoute,
    ledgerRoute,
    subscriptionsRoute,
    subscriptionRoute,
    eventsRoute,
    tenantsRoute,
    opsTenantRoute,
    clientPeopleRoute,
    plansRoute,
    trailRoute,
    entryRoute,
    auditSettingsRoute,
  ]),
]);

export function buildRouter(queryClient: QueryClient) {
  return createRouter({routeTree, context: {queryClient}, defaultPreload: "intent", defaultPreloadStaleTime: 0});
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof buildRouter>;
  }
}
