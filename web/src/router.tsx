import {createRootRouteWithContext, createRoute, createRouter, Link, Outlet, redirect} from "@tanstack/react-router";
import {RiMapPinLine} from "@remixicon/react";
import type {QueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {Toaster} from "@/components/ui/sonner";
import {isApiError, SESSION_REQUIRED} from "@/api/problem";
import {meQuery} from "@/api/session";
import {OverviewPage} from "@/routes/OverviewPage";
import {ConsoleLayout} from "@/routes/ConsoleLayout";
import {AcceptInvitationPage, AcceptRecoveryPage, ResetPasswordPage} from "@/routes/sign-in/PasswordLinkPage";
import {SignInPage, type SignInSearch} from "@/routes/sign-in/SignInPage";
import {AppPage} from "@/routes/org/AppPage";
import {AppsPage} from "@/routes/org/AppsPage";
import {UserPage} from "@/routes/org/UserPage";
import {UsersPage} from "@/routes/org/UsersPage";
import {AccountPage} from "@/routes/ledger/AccountPage";
import {AssetsPage} from "@/routes/ledger/AssetsPage";
import {LedgerPage} from "@/routes/ledger/LedgerPage";
import {LedgersPage} from "@/routes/ledger/LedgersPage";
import {TransactionPage} from "@/routes/ledger/TransactionPage";
import {HoldersPage} from "@/routes/ledger/HoldersPage";
import {HolderPage} from "@/routes/ledger/HolderPage";
import {HoldsPage} from "@/routes/ledger/HoldsPage";
import {HoldPage} from "@/routes/ledger/HoldPage";
import {RoutePage} from "@/routes/ledger/RoutePage";
import {ScheduledTransactionPage} from "@/routes/ledger/ScheduledTransactionPage";
import {DailyClosePage} from "@/routes/ledger/DailyClosePage";
import {ContextsPage} from "@/routes/control/ContextsPage";
import {DecisionPage} from "@/routes/control/DecisionPage";
import {DecisionsPage, readDecisionFilter} from "@/routes/control/DecisionsPage";
import {PoliciesPage} from "@/routes/control/PoliciesPage";
import {PolicyPage} from "@/routes/control/PolicyPage";
import {PolicyVersionPage} from "@/routes/control/PolicyVersionPage";
import {readReviewFilter, ReviewPage, ReviewsPage} from "@/routes/control/ReviewsPage";
import {SimulationPage} from "@/routes/control/SimulationPage";
import {EventsPage} from "@/routes/events/EventsPage";
import {SubscriptionPage} from "@/routes/events/SubscriptionPage";
import {SubscriptionsPage} from "@/routes/events/SubscriptionsPage";
import {PlansPage} from "@/routes/ops/PlansPage";
import {PlanPage} from "@/routes/ops/PlanPage";
import {PlanVersionPage} from "@/routes/ops/PlanVersionPage";
import {AccessMatrixPage} from "@/routes/ops/AccessMatrixPage";
import {OperatorsPage} from "@/routes/ops/OperatorsPage";
import {SigningKeysPage} from "@/routes/ops/SigningKeysPage";
import {RegistryPage} from "@/routes/ops/RegistryPage";
import {ClientPeoplePage} from "@/routes/ops/ClientPeoplePage";
import {TenantPage} from "@/routes/ops/TenantPage";
import {TenantsPage} from "@/routes/ops/TenantsPage";
import {EntryPage} from "@/routes/audit/EntryPage";
import {KumiAccessPage} from "@/routes/org/KumiAccessPage";
import {ExtensionGate} from "@/routes/extensions/ExtensionGate";
import {ExtensionsPage} from "@/routes/extensions/ExtensionsPage";
import {InstalledLicensePage} from "@/routes/licenses/InstalledLicensePage";
import {OwnLicensesPage} from "@/routes/licenses/OwnLicensesPage";
import {LicensesPage} from "@/routes/ops/LicensesPage";
import {TrailPage} from "@/routes/audit/TrailPage";
import {PlatformTrailPage} from "@/routes/audit/PlatformTrailPage";
import {NewProfilePage, ProfilePage} from "@/routes/org/ProfilePage";
import {ProfilesPage} from "@/routes/org/ProfilesPage";
import {ProblemAlert} from "@/components/ProblemAlert";
import {EmptyState} from "@/components/data/EmptyState";
import {Button} from "@/components/ui/button";
import {isSettingsSection, type SettingsSectionKey} from "@/lib/nav";

interface RouterContext {
  queryClient: QueryClient;
}

function NotFound() {
  const {t} = useTranslation();
  return (
    <EmptyState
      icon={RiMapPinLine}
      title={t("states.notFound")}
      description={t("states.notFoundHint")}
      action={
        <Button variant="outline" nativeButton={false} render={<Link to="/" />}>
          {t("states.goHome")}
        </Button>
      }
    />
  );
}

// The toasts stay at the top: at the bottom they cover the action bar of the editors, and one under the pointer, which
// has just saved there, does not go away.
const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: () => (
    <>
      <Outlet />
      <Toaster position="top-center" />
    </>
  ),
  notFoundComponent: NotFound,
});

const signInRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sign-in",
  component: SignInPage,
  validateSearch: (search: Record<string, unknown>): SignInSearch => ({
    ...(typeof search.return_to === "string" && {return_to: search.return_to}),
    ...(search.step_up === true && {step_up: true}),
    ...(typeof search.max_age === "number" && {max_age: search.max_age}),
    ...(search.sso === "continue" && {sso: "continue" as const}),
    ...(typeof search.sso_error === "string" && {sso_error: search.sso_error}),
  }),
});

// The reset link of the email carries its token in the fragment, which the page reads (ADR 30 phase B).
const resetPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/reset-password",
  component: ResetPasswordPage,
});

// The invitation of a customer's first administrator carries its token the same way (ADR 42).
const acceptInvitationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/accept-invitation",
  component: AcceptInvitationPage,
});

// So does the recovery of an organization that lost its administrators (ADR 42).
const acceptRecoveryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/accept-recovery",
  component: AcceptRecoveryPage,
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
// The tenant is the session's, from /bff/me. ?settings=<section> opens the Settings dialog on any page.
const consoleRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "console",
  validateSearch: (search: Record<string, unknown>): {settings?: SettingsSectionKey} =>
    isSettingsSection(search.settings) ? {settings: search.settings} : {},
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
  errorComponent: ({error, reset}) => (
    <div className="mx-auto max-w-2xl p-8">
      <ProblemAlert error={error} onRetry={reset} />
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
// The pages that became sections of the Settings dialog keep their addresses: they open the dialog.
function buildSettingsRedirect(path: string, to: "/" | "/audit", section: SettingsSectionKey) {
  return createRoute({
    getParentRoute: () => consoleRoute,
    path,
    beforeLoad: () => {
      throw redirect({to, search: {settings: section}, replace: true});
    },
  });
}
const settingsRedirects = [
  buildSettingsRedirect("/org/security", "/", "security"),
  buildSettingsRedirect("/org/brand", "/", "brand"),
  buildSettingsRedirect("/settings/system", "/", "system"),
  buildSettingsRedirect("/settings/products", "/", "products"),
  buildSettingsRedirect("/audit/settings", "/audit", "audit"),
];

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
const holdersRoute = createRoute({getParentRoute: () => consoleRoute, path: "/ledger/holders", component: HoldersPage});
const holderRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/ledger/holders/$holderId",
  component: HolderPage,
});
const holdsRoute = createRoute({getParentRoute: () => consoleRoute, path: "/ledger/holds", component: HoldsPage});
const holdRoute = createRoute({getParentRoute: () => consoleRoute, path: "/ledger/holds/$holdId", component: HoldPage});
const ledgerRouteRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/ledger/$ledgerId/routes/$routeCode",
  component: RoutePage,
});
const scheduledRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/ledger/scheduled/$scheduledId",
  component: ScheduledTransactionPage,
});
const closeRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/ledger/$ledgerId/closes/$day",
  component: DailyClosePage,
});
const policiesRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/control/policies",
  component: PoliciesPage,
});
const policyRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/control/policies/$policyId",
  component: PolicyPage,
});
const policyVersionRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/control/policies/$policyId/versions/$version",
  component: PolicyVersionPage,
});
const simulationRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/control/policies/$policyId/simulations/$simulationId",
  component: SimulationPage,
});
const contextsRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/control/contexts",
  component: ContextsPage,
});
const reviewsRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/control/reviews",
  component: ReviewsPage,
  validateSearch: readReviewFilter,
});
const reviewRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/control/reviews/$decisionId",
  component: ReviewPage,
});
const decisionsRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/control/decisions",
  component: DecisionsPage,
  validateSearch: readDecisionFilter,
});
const decisionRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/control/decisions/$decisionId",
  component: DecisionPage,
});
function NagarePages() {
  const {t} = useTranslation();
  return <ExtensionGate name="nagare" title={t("nav.events")} />;
}
const nagareRoute = createRoute({getParentRoute: () => consoleRoute, id: "nagare", component: NagarePages});
const subscriptionsRoute = createRoute({
  getParentRoute: () => nagareRoute,
  path: "/events/subscriptions",
  component: SubscriptionsPage,
});
const subscriptionRoute = createRoute({
  getParentRoute: () => nagareRoute,
  path: "/events/subscriptions/$subscriptionId",
  component: SubscriptionPage,
});
const eventsRoute = createRoute({getParentRoute: () => nagareRoute, path: "/events", component: EventsPage});

const tenantsRoute = createRoute({getParentRoute: () => consoleRoute, path: "/ops/tenants", component: TenantsPage});
const opsTenantRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/ops/tenants/$tenantId",
  component: TenantPage,
});
const plansRoute = createRoute({getParentRoute: () => consoleRoute, path: "/ops/plans", component: PlansPage});
const planRoute = createRoute({getParentRoute: () => consoleRoute, path: "/ops/plans/$planId", component: PlanPage});
const planVersionRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/ops/plans/$planId/new-version",
  component: PlanVersionPage,
});
const clientPeopleRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/ops/people",
  component: ClientPeoplePage,
  validateSearch: (search: Record<string, unknown>): {tenant?: string} =>
    typeof search.tenant === "string" ? {tenant: search.tenant} : {},
});
const operatorsRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/ops/operators",
  component: OperatorsPage,
});
const accessMatrixRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/ops/access",
  component: AccessMatrixPage,
});
const kumiAccessRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/org/kumi-access",
  component: KumiAccessPage,
});
const licensesRoute = createRoute({getParentRoute: () => consoleRoute, path: "/ops/licenses", component: LicensesPage});
const registryRoute = createRoute({getParentRoute: () => consoleRoute, path: "/ops/registry", component: RegistryPage});
const signingKeysRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/ops/keys",
  component: SigningKeysPage,
});
const extensionsRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/extensions",
  component: ExtensionsPage,
});
const ownLicensesRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/licenses",
  component: OwnLicensesPage,
});
const installedLicenseRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/license",
  component: InstalledLicensePage,
});
const trailRoute = createRoute({getParentRoute: () => consoleRoute, path: "/audit", component: TrailPage});
const platformTrailRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/audit/platform",
  component: PlatformTrailPage,
});
const entryRoute = createRoute({
  getParentRoute: () => consoleRoute,
  path: "/audit/entries/$entryId",
  component: EntryPage,
});
export const routeTree = rootRoute.addChildren([
  signInRoute,
  resetPasswordRoute,
  acceptInvitationRoute,
  acceptRecoveryRoute,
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
    ledgersRoute,
    assetsRoute,
    accountRoute,
    transactionRoute,
    ledgerRoute,
    holdersRoute,
    holderRoute,
    holdsRoute,
    holdRoute,
    ledgerRouteRoute,
    scheduledRoute,
    closeRoute,
    policiesRoute,
    policyRoute,
    policyVersionRoute,
    simulationRoute,
    contextsRoute,
    reviewsRoute,
    reviewRoute,
    decisionsRoute,
    decisionRoute,
    nagareRoute.addChildren([subscriptionsRoute, subscriptionRoute, eventsRoute]),
    tenantsRoute,
    opsTenantRoute,
    clientPeopleRoute,
    plansRoute,
    planRoute,
    planVersionRoute,
    operatorsRoute,
    accessMatrixRoute,
    kumiAccessRoute,
    licensesRoute,
    registryRoute,
    signingKeysRoute,
    extensionsRoute,
    ownLicensesRoute,
    installedLicenseRoute,
    trailRoute,
    platformTrailRoute,
    entryRoute,
    ...settingsRedirects,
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
