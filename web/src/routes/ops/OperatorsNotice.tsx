import {useQuery} from "@tanstack/react-query";
import {Link} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {RiAlertLine, RiShieldUserLine} from "@remixicon/react";
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {canCall, useMe} from "@/api/session";
import {operatorsQuery} from "./queries";

// OperatorsNotice tells the operators that nobody confirms what they do: the installation turned the second operator off,
// or has only one. With linked, it also says who waits for a confirmation.
export function OperatorsNotice({linked}: {linked?: boolean}) {
  const {t} = useTranslation("ops");
  const me = useMe();
  const {data} = useQuery({...operatorsQuery, enabled: canCall(me, "kagi.listOperators")});
  if (!data) return null;
  const operators = data.data ?? [];
  const confirmed = operators.filter((o) => o.enabled && o.status === "confirmed").length;
  const waiting = operators.filter((o) => o.status === "awaiting_confirmation").length;
  let text: "off" | "single" | undefined;
  if (data.second_operator === "off") text = "off";
  else if (confirmed < 2) text = "single";
  return (
    <>
      {text && (
        <Alert data-testid="second-operator-notice">
          <RiAlertLine className="text-warning!" />
          <AlertTitle>{t(`operators.notices.${text}Title`)}</AlertTitle>
          <AlertDescription>{t(`operators.notices.${text}`)}</AlertDescription>
        </Alert>
      )}
      {linked && waiting > 0 && (
        <Alert>
          <RiShieldUserLine />
          <AlertTitle>{t("operators.notices.waiting", {count: waiting})}</AlertTitle>
          <AlertDescription>
            <Link to="/ops/operators">{t("operators.notices.open")}</Link>
          </AlertDescription>
        </Alert>
      )}
    </>
  );
}
