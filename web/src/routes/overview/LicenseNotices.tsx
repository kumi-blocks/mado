import {useQuery} from "@tanstack/react-query";
import {Link} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {RiAlertLine, RiErrorWarningLine} from "@remixicon/react";
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {canCall, useMe} from "@/api/session";
import {formatDay} from "@/lib/dates";
import {licensesQuery} from "@/routes/ops/licenses";
import {
  findCurrentLicense,
  installedLicenseQuery,
  type LicenseState,
  ownLicensesQuery,
} from "@/routes/licenses/queries";

const warningDays = 60;

interface NoticeProps {
  expired: boolean;
  title: string;
  to: "/ops/licenses" | "/licenses" | "/license";
}

function LicenseNotice({expired, title, to}: NoticeProps) {
  const {t} = useTranslation();
  const Icon = expired ? RiErrorWarningLine : RiAlertLine;
  return (
    <Alert variant={expired ? "destructive" : "default"} data-testid="license-notice">
      <Icon className={expired ? undefined : "text-warning!"} />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <Link to={to}>{t("overview.licenses.open")}</Link>
      </AlertDescription>
    </Alert>
  );
}

// ExpiringLicensesNotice tells the operators how many installations need a new license soon.
export function ExpiringLicensesNotice() {
  const {t} = useTranslation();
  const {data} = useQuery(licensesQuery(warningDays));
  const licenses = data?.licenses ?? [];
  if (licenses.length === 0) return null;
  const expired = licenses.filter((license) => license.state === "expired").length;
  const expiring = licenses.length - expired;
  const title = [
    ...(expired > 0 ? [t("overview.licenses.expired", {count: expired})] : []),
    ...(expiring > 0 ? [t("overview.licenses.expiring", {count: expiring, days: warningDays})] : []),
  ].join(" ");
  return <LicenseNotice expired={expired > 0} title={title} to="/ops/licenses" />;
}

// OwnLicenseNotice tells the customer that runs its own installation that its license is about to expire, from Kumi's
// console or from its own.
export function OwnLicenseNotice() {
  const me = useMe();
  if (me.own_installation) return canCall(me, "kura.getLicense") && <InstalledNotice />;
  return me.tenant_kind === "byoc" && canCall(me, "kanri.listOwnLicenses") && <ContractedNotice />;
}

function InstalledNotice() {
  const {data} = useQuery(installedLicenseQuery);
  return data ? <ExpiryLine state={data.state} expiresAt={data.expires_at} to="/license" /> : null;
}

function ContractedNotice() {
  const {data} = useQuery(ownLicensesQuery);
  const current = findCurrentLicense(data?.licenses ?? []);
  return current ? <ExpiryLine state={current.state} expiresAt={current.expires_at} to="/licenses" /> : null;
}

function ExpiryLine({state, expiresAt, to}: {state: LicenseState; expiresAt: string; to: NoticeProps["to"]}) {
  const {t} = useTranslation();
  if (state !== "expiring" && state !== "expired") return null;
  return (
    <LicenseNotice
      expired={state === "expired"}
      title={t(`overview.licenses.own.${state}`, {date: formatDay(expiresAt)})}
      to={to}
    />
  );
}
