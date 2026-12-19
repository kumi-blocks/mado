import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiProhibitedLine, RiRestartLine} from "@remixicon/react";
import {toast} from "sonner";
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";
import {CopyButton} from "@/components/CopyField";
import {ApiError, isApiError, SESSION_REQUIRED, STEP_UP_REQUIRED} from "@/api/problem";
import {leaveForLogin} from "@/queryClient";

// translateProblem picks the console's text for the code, and the product's own detail otherwise.
export function translateProblem(error: unknown, t: TFunction): string {
  if (error instanceof ApiError) {
    const known = t(`errors:${error.code}`, {defaultValue: ""});
    if (known) {
      return known;
    }
    return error.problem.detail || error.problem.title || t("errors:unknown", {status: error.status});
  }
  return error instanceof Error ? error.message : String(error);
}

// leavesForLogin answers whether the error sends the browser to the sign-in, so no surface shows it.
function leavesForLogin(error: unknown): boolean {
  return isApiError(error, STEP_UP_REQUIRED) || isApiError(error, SESSION_REQUIRED);
}

// ProblemAlert shows a problem where it happened: in place of what failed to load, or at the top of the form or
// confirmation whose action failed.
export function ProblemAlert({error, onRetry, className}: {error: unknown; onRetry?: () => void; className?: string}) {
  const {t} = useTranslation();
  if (!error || leavesForLogin(error)) return null;
  const traceId = error instanceof ApiError ? error.traceId : "";
  return (
    <Alert variant="destructive" role="alert" className={className}>
      <RiProhibitedLine className="size-4" />
      <AlertTitle className="line-clamp-none">{translateProblem(error, t)}</AlertTitle>
      {(traceId || onRetry) && (
        <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          {traceId && (
            <span className="inline-flex items-center gap-1 text-muted-foreground">
              {t("problem.trace")}: <code className="font-mono">{traceId}</code>
              <CopyButton value={traceId} label={t("problem.trace")} />
            </span>
          )}
          {onRetry && (
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              <RiRestartLine />
              {t("actions.retry")}
            </Button>
          )}
        </AlertDescription>
      )}
    </Alert>
  );
}

// notifyProblem is for a one-click action with no form or dialog to show the problem in.
export function notifyProblem(error: unknown, t: TFunction) {
  if (leaveForLogin(error)) {
    return;
  }
  const traceId = error instanceof ApiError ? error.traceId : "";
  toast.error(translateProblem(error, t), traceId ? {description: `${t("problem.trace")}: ${traceId}`} : undefined);
}
