import {useTranslation} from "react-i18next";
import {RiAlertLine, RiErrorWarningLine} from "@remixicon/react";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {CommandBlock} from "@/components/CommandBlock";
import {Steps} from "@/components/Steps";
import {StatusBadge, type Tone} from "@/components/data/StatusBadge";
import type {LicenseState} from "./queries";

const tones: Record<LicenseState, Tone> = {
  active: "success",
  expiring: "warning",
  expired: "danger",
  superseded: "neutral",
  cancelled: "neutral",
};

export function LicenseStateBadge({state}: {state: LicenseState}) {
  const {t} = useTranslation("licenses");
  return <StatusBadge tone={tones[state]}>{t(`states.${state}`)}</StatusBadge>;
}

// ExpiryNotice says what the expiry of a license does, once it is near or past: the money path never stops (ADR 39).
export function ExpiryNotice({state}: {state: LicenseState}) {
  const {t} = useTranslation("licenses");
  if (state !== "expiring" && state !== "expired") return null;
  const Icon = state === "expired" ? RiErrorWarningLine : RiAlertLine;
  return (
    <Alert variant={state === "expired" ? "destructive" : "default"}>
      <Icon className={state === "expiring" ? "text-warning!" : undefined} />
      <AlertDescription>{t(`notice.${state}`)}</AlertDescription>
    </Alert>
  );
}

const installCommand = `kubectl create secret generic kumi-license \\
  --from-file=license.jwt --from-file=tenants.json \\
  --dry-run=client -o yaml | kubectl apply -f -`;

// InstallSteps is how a customer puts the two files of a license package in its cluster, together.
export function InstallSteps({first}: {first: string}) {
  const {t} = useTranslation("licenses");
  return (
    <Steps
      steps={[
        {title: first, content: <p className="text-sm text-muted-foreground">{t("install.unzipHint")}</p>},
        {title: t("install.apply"), content: <CommandBlock command={installCommand} label={t("install.command")} />},
        {title: t("install.wait")},
      ]}
    />
  );
}
