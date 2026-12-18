import {useQuery} from "@tanstack/react-query";
import {useMe} from "@/api/session";
import {consoleCatalogQuery, scopeCatalogQuery} from "@/routes/org/queries";

// useAsksForStepUp says whether sending the operation will ask this session for the second factor: the tenant
// requires it, the session has none, and the contracts or Kagi's catalog mark the operation's scope (ADR 32).
export function useAsksForStepUp(operation: string): boolean {
  const me = useMe();
  const catalog = useQuery(consoleCatalogQuery);
  const scopes = useQuery(scopeCatalogQuery);
  if (me.mfa || !me.mfa_required) return false;
  const op = (catalog.data?.operations ?? []).find((o) => o.name === operation);
  if (!op) return false;
  if (op.step_up) return true;
  const marked = (scopes.data?.modules ?? []).flatMap((m) => m.scopes ?? []).find((s) => s.name === op.scope);
  return marked !== undefined && (marked.step_up || marked.money);
}
