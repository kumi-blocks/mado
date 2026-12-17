import {MutationCache, QueryCache, QueryClient} from "@tanstack/react-query";
import {isApiError, SESSION_REQUIRED, STEP_UP_REQUIRED} from "@/api/problem";
import {buildLoginURL, buildStepUpURL, goTo, readCurrentPath} from "@/api/navigation";

export function readTenantFromPath(pathname: string): string {
  const match = /^\/t\/([^/]+)/.exec(pathname);
  return match ? decodeURIComponent(match[1]) : "";
}

// leaveForLogin sends the browser to Kagi when the session ended or the action needs a second factor, and answers
// whether it did; the pages show every other error themselves.
export function leaveForLogin(error: unknown): boolean {
  if (isApiError(error, STEP_UP_REQUIRED)) {
    goTo(buildStepUpURL(readCurrentPath()));
    return true;
  }
  if (isApiError(error, SESSION_REQUIRED)) {
    const tenant = readTenantFromPath(window.location.pathname);
    goTo(tenant ? buildLoginURL(tenant, readCurrentPath()) : "/");
    return true;
  }
  return false;
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache({onError: (error) => void leaveForLogin(error)}),
    mutationCache: new MutationCache({onError: (error) => void leaveForLogin(error)}),
    defaultOptions: {
      queries: {
        retry: (count, error) => !isApiError(error) && count < 2,
        refetchOnWindowFocus: false,
      },
    },
  });
}
