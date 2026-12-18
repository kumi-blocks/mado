import {useTranslation} from "react-i18next";
import {translateAction} from "@/lib/actions";

// ActionName shows the audit action in words when the console has them, with its code as the tooltip, and the code
// in mono when it has none yet.
export function ActionName({action}: {action: string}) {
  const {t} = useTranslation("audit");
  const words = translateAction(t, action);
  if (words === action) return <code className="font-mono text-[13px]">{action}</code>;
  return <span title={action}>{words}</span>;
}
