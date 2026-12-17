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

export const routeTree = rootRoute.addChildren([
  landingRoute,
  tenantRoute.addChildren([overviewRoute, usersRoute, userRoute, appsRoute, appRoute]),
]);

export function buildRouter(queryClient: QueryClient) {
  return createRouter({routeTree, context: {queryClient}, defaultPreload: "intent", defaultPreloadStaleTime: 0});
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof buildRouter>;
  }
}
