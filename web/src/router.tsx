import {createRootRouteWithContext, createRoute, createRouter, Outlet} from "@tanstack/react-router";
import type {QueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {Toaster} from "@/components/ui/sonner";
import {isApiError, SESSION_REQUIRED} from "@/api/problem";
import {buildLoginURL, goTo} from "@/api/navigation";
import {meQuery} from "@/api/session";
import {LandingPage} from "@/routes/LandingPage";
import {OverviewPage} from "@/routes/OverviewPage";
import {TenantLayout} from "@/routes/TenantLayout";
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

const landingRoute = createRoute({getParentRoute: () => rootRoute, path: "/", component: LandingPage});

// The tenant routes need the session first: without one the browser goes to Kagi and comes back to the same page.
const tenantRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/t/$tenant",
  beforeLoad: async ({context, params, location}) => {
    try {
      await context.queryClient.ensureQueryData(meQuery);
    } catch (error) {
      if (isApiError(error, SESSION_REQUIRED)) {
        goTo(buildLoginURL(params.tenant, location.href));
        await new Promise(() => undefined);
      }
      throw error;
    }
  },
  component: TenantLayout,
  errorComponent: ({error}) => (
    <div className="p-8">
      <ProblemAlert error={error} />
    </div>
  ),
});

const overviewRoute = createRoute({getParentRoute: () => tenantRoute, path: "/", component: OverviewPage});
const usersRoute = createRoute({getParentRoute: () => tenantRoute, path: "/org/users", component: UsersPage});
const userRoute = createRoute({getParentRoute: () => tenantRoute, path: "/org/users/$userId", component: UserPage});
const appsRoute = createRoute({getParentRoute: () => tenantRoute, path: "/org/apps", component: AppsPage});
const appRoute = createRoute({getParentRoute: () => tenantRoute, path: "/org/apps/$appId", component: AppPage});

const ledgersRoute = createRoute({getParentRoute: () => tenantRoute, path: "/ledger", component: LedgersPage});
const assetsRoute = createRoute({getParentRoute: () => tenantRoute, path: "/ledger/assets", component: AssetsPage});
const accountRoute = createRoute({
  getParentRoute: () => tenantRoute,
  path: "/ledger/accounts/$accountId",
  component: AccountPage,
});
const transactionRoute = createRoute({
  getParentRoute: () => tenantRoute,
  path: "/ledger/transactions/$transactionId",
  component: TransactionPage,
});
const ledgerRoute = createRoute({getParentRoute: () => tenantRoute, path: "/ledger/$ledgerId", component: LedgerPage});
const subscriptionsRoute = createRoute({
  getParentRoute: () => tenantRoute,
  path: "/events/subscriptions",
  component: SubscriptionsPage,
});
const subscriptionRoute = createRoute({
  getParentRoute: () => tenantRoute,
  path: "/events/subscriptions/$subscriptionId",
  component: SubscriptionPage,
});
const eventsRoute = createRoute({getParentRoute: () => tenantRoute, path: "/events", component: EventsPage});

const tenantsRoute = createRoute({getParentRoute: () => tenantRoute, path: "/ops/tenants", component: TenantsPage});
const opsTenantRoute = createRoute({
  getParentRoute: () => tenantRoute,
  path: "/ops/tenants/$tenantId",
  component: TenantPage,
});
const plansRoute = createRoute({getParentRoute: () => tenantRoute, path: "/ops/plans", component: PlansPage});
const clientPeopleRoute = createRoute({
  getParentRoute: () => tenantRoute,
  path: "/ops/people",
  component: ClientPeoplePage,
  validateSearch: (search: Record<string, unknown>): {tenant?: string} =>
    typeof search.tenant === "string" ? {tenant: search.tenant} : {},
});
const trailRoute = createRoute({getParentRoute: () => tenantRoute, path: "/audit", component: TrailPage});
const entryRoute = createRoute({
  getParentRoute: () => tenantRoute,
  path: "/audit/entries/$entryId",
  component: EntryPage,
});
const auditSettingsRoute = createRoute({
  getParentRoute: () => tenantRoute,
  path: "/audit/settings",
  component: SettingsPage,
});

export const routeTree = rootRoute.addChildren([
  landingRoute,
  tenantRoute.addChildren([
    overviewRoute,
    usersRoute,
    userRoute,
    appsRoute,
    appRoute,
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
