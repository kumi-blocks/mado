import {MutationCache, QueryCache, QueryClient} from "@tanstack/react-query";
import {EXTENSION_DISABLED, isApiError, isStepUp, SESSION_REQUIRED} from "@/api/problem";
import {buildSignInURL, goTo, readCurrentPath, signInAgain} from "@/api/navigation";

// leaveForLogin sends the browser to the console's sign-in when the session ended or the action needs a second
// factor, and answers whether it did. Queries and mutations reach it through their caches; other actions through
// ConfirmAction and notifyProblem.
export function leaveForLogin(error: unknown): boolean {
  if (isStepUp(error)) {
    signInAgain(readCurrentPath(), error.maxAge);
    return true;
  }
  if (isApiError(error, SESSION_REQUIRED)) {
    goTo(buildSignInURL(readCurrentPath()));
    return true;
  }
  return false;
}

export function createQueryClient(): QueryClient {
  // handleError also reads the session again when an extension was turned off somewhere else, so the menu and the
  // pages learn it (ADR 41).
  const handleError = (error: unknown) => {
    if (isApiError(error, EXTENSION_DISABLED)) void queryClient.invalidateQueries({queryKey: ["bff", "me"]});
    leaveForLogin(error);
  };
  const queryClient = new QueryClient({
    queryCache: new QueryCache({onError: handleError}),
    mutationCache: new MutationCache({onError: handleError}),
    defaultOptions: {
      queries: {
        retry: (count, error) => !isApiError(error) && count < 2,
        refetchOnWindowFocus: false,
      },
    },
  });
  return queryClient;
}
