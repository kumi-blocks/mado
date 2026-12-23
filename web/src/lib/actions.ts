import type {TFunction} from "i18next";

const products = new Set(["kagi", "kanri", "kura", "mamori", "nagare", "kiroku"]);

// translateAction answers the audit action in words, by its code without the product (kanri.plan.created reads as
// plan.created), and the code itself when the console has no words for it yet (ADR 24, section 13.7).
export function translateAction(t: TFunction<"audit">, action: string): string {
  const [first, ...rest] = action.split(".");
  const code = products.has(first) && rest.length > 0 ? rest.join(".") : action;
  return t(`actions.${code.replaceAll(".", "_")}`, {defaultValue: action});
}
