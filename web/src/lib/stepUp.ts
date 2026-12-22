import {useQuery} from "@tanstack/react-query";
import {useMe} from "@/api/session";
import {consoleCatalogQuery, scopeCatalogQuery} from "@/routes/org/queries";

// StepUpKind is what an operation may ask of the session: a second factor it does not have yet, or a recent one.
export type StepUpKind = "mfa" | "fresh";

// useStepUpKind says what sending the operation may ask of this session, from the marks the contracts or Kagi's
// catalog give the operation's scope. step_up asks the second factor when the tenant requires it and the session has
// none (ADR 32); fresh_mfa asks a recent one in every tenant, and only the product knows how old the last one is
// (ADR 40).
export function useStepUpKind(operation: string): StepUpKind | undefined {
  const me = useMe();
  const catalog = useQuery(consoleCatalogQuery);
  const scopes = useQuery(scopeCatalogQuery);
  const op = (catalog.data?.operations ?? []).find((o) => o.name === operation);
  if (!op) return undefined;
  const marked = (scopes.data?.modules ?? []).flatMap((m) => m.scopes ?? []).find((s) => s.name === op.scope);
  if (op.fresh_mfa || marked?.fresh_mfa) return "fresh";
  if (me.mfa || !me.mfa_required) return undefined;
  return op.step_up || marked?.step_up || marked?.money ? "mfa" : undefined;
}
