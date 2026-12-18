import {MutationCache, QueryCache, QueryClient} from "@tanstack/react-query";
import {isApiError, SESSION_REQUIRED, STEP_UP_REQUIRED} from "@/api/problem";
import {buildSignInURL, goTo, readCurrentPath, signInAgain} from "@/api/navigation";

// leaveForLogin sends the browser to the console's sign-in when the session ended or the action needs a second
// factor, and answers whether it did. Queries and mutations reach it through their caches; other actions through
// ConfirmAction and notifyProblem.
export function leaveForLogin(error: unknown): boolean {
  if (isApiError(error, STEP_UP_REQUIRED)) {
    signInAgain(readCurrentPath());
    return true;
  }
  if (isApiError(error, SESSION_REQUIRED)) {
    goTo(buildSignInURL(readCurrentPath()));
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
