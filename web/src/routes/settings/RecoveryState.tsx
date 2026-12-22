import {useTranslation} from "react-i18next";
import {StatusBadge, type Tone} from "@/components/data/StatusBadge";
import {formatDate} from "@/lib/dates";
import type {Recovery} from "./queries";

const tones: Record<Recovery["status"], Tone> = {
  waiting: "warning",
  usable: "warning",
  expired: "neutral",
  accepted: "success",
  cancelled: "neutral",
};

// RecoveryState is the last recovery of a tenant in one line, for the operators and for the tenant's administrators.
export function RecoveryState({recovery}: {recovery: Recovery}) {
  const {t} = useTranslation("settings");
  const dates = {
    asked: formatDate(recovery.requested_at),
    from: formatDate(recovery.usable_at),
    until: formatDate(recovery.expires_at),
  };
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm">
      <StatusBadge tone={tones[recovery.status]}>{t(`recovery.statuses.${recovery.status}`)}</StatusBadge>
      <span className="text-muted-foreground">{t(`recovery.details.${recovery.status}`, dates)}</span>
    </p>
  );
}
