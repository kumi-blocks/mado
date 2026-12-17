import {useTranslation} from "react-i18next";
import {Copy, OctagonX} from "lucide-react";
import {toast} from "sonner";
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";
import {ApiError} from "@/api/problem";

// translateProblem picks the console's text for the code, and the product's own detail otherwise.
export function translateProblem(error: unknown, t: (key: string, options?: Record<string, unknown>) => string): string {
  if (error instanceof ApiError) {
    const known = t(`errors:${error.code}`, {defaultValue: ""});
    if (known) {
      return known;
    }
    return error.problem.detail || error.problem.title || t("errors:unknown", {status: error.status});
  }
  return error instanceof Error ? error.message : String(error);
}

export function ProblemAlert({error}: {error: unknown}) {
  const {t} = useTranslation();
  const traceId = error instanceof ApiError ? error.traceId : "";
  return (
    <Alert variant="destructive" role="alert">
      <OctagonX className="size-4" />
      <AlertTitle>{translateProblem(error, t)}</AlertTitle>
      {traceId && (
        <AlertDescription className="flex items-center gap-2 text-xs">
          <span>{t("problem.trace")}: <code>{traceId}</code></span>
          <Button
            variant="ghost"
            size="sm"
            aria-label={t("problem.copyTrace")}
            onClick={() => void navigator.clipboard.writeText(traceId).then(() => toast.success(t("actions.copied")))}
          >
            <Copy />
          </Button>
        </AlertDescription>
      )}
    </Alert>
  );
}

export function notifyProblem(error: unknown, t: (key: string, options?: Record<string, unknown>) => string) {
  const traceId = error instanceof ApiError ? error.traceId : "";
  toast.error(translateProblem(error, t), traceId ? {description: `${t("problem.trace")}: ${traceId}`} : undefined);
}
