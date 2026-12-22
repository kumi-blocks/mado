import {useQuery} from "@tanstack/react-query";
import {Link} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {RiAlertLine, RiErrorWarningLine} from "@remixicon/react";
import {canCall, useMe} from "@/api/session";
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";
import {formatDate} from "@/lib/dates";
import {CancelRecovery} from "./CancelRecovery";
import {recoveryQuery} from "./queries";
import {RecoveryContactDialog} from "./RecoveryContactDialog";

// RecoveryNotice stays on every page while someone is getting the organization's access, so any administrator cancels it
// in time, and from the first sign-in until the organization has a contact or a second administrator (ADR 42).
export function RecoveryNotice() {
  const {t} = useTranslation("settings");
  const me = useMe();
  const {data} = useQuery({...recoveryQuery, enabled: me.area === "tenant" && canCall(me, "kagi.getRecovery")});
  if (!data?.available) return null;
  const {recovery} = data;
  if (recovery?.status === "waiting" || recovery?.status === "usable") {
    return (
      <Alert variant="destructive" className="mb-6" data-testid="recovery-notice">
        <RiErrorWarningLine />
        <AlertTitle>{t("recovery.underWayTitle")}</AlertTitle>
        <AlertDescription className="grid gap-3">
          <p>{t("recovery.underWay", {date: formatDate(recovery.usable_at)})}</p>
          <div>
            <CancelRecovery />
          </div>
        </AlertDescription>
      </Alert>
    );
  }
  if (!data.needs_setup || !canCall(me, "kagi.saveRecoveryContact")) return null;
  return (
    <Alert className="mb-6" data-testid="recovery-setup">
      <RiAlertLine className="text-warning!" />
      <AlertTitle>{t("recovery.setupTitle")}</AlertTitle>
      <AlertDescription className="grid gap-3">
        <p>{t("recovery.setup")}</p>
        <div className="flex flex-wrap gap-2">
          <RecoveryContactDialog />
          {canCall(me, "kagi.createUser") && (
            <Button variant="ghost" nativeButton={false} render={<Link to="/org/users" />}>
              {t("recovery.addAdmin")}
            </Button>
          )}
        </div>
      </AlertDescription>
    </Alert>
  );
}
