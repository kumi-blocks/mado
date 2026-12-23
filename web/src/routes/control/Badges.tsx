import {useTranslation} from "react-i18next";
import {StatusBadge, type Tone} from "@/components/data/StatusBadge";
import type {ContextMode, DecisionStatus, Effect, Resolution, SimulationStatus} from "./queries";

const effectTones: Record<Effect, Tone> = {allow: "success", review: "warning", deny: "danger"};

// EffectBadge shows what a rule, a limit or a decision answers.
export function EffectBadge({effect}: {effect: Effect}) {
  const {t} = useTranslation("control");
  return <StatusBadge tone={effectTones[effect]}>{t(`effects.${effect}`)}</StatusBadge>;
}

const modeTones: Record<ContextMode, Tone> = {off: "neutral", advisory: "info", enforce: "success"};

// ModeBadge shows what the answers of a context do.
export function ModeBadge({mode}: {mode: ContextMode}) {
  const {t} = useTranslation("control");
  return <StatusBadge tone={modeTones[mode]}>{t(`modes.${mode}`)}</StatusBadge>;
}

const resolutionTones: Record<Resolution, Tone> = {approved: "success", refused: "danger"};

// ResolutionBadge shows what a person answered to a review.
export function ResolutionBadge({resolution}: {resolution: Resolution}) {
  const {t} = useTranslation("control");
  return <StatusBadge tone={resolutionTones[resolution]}>{t(`resolutions.${resolution}`)}</StatusBadge>;
}

const statusTones: Record<DecisionStatus, Tone> = {
  reserved: "info",
  in_review: "warning",
  denied: "danger",
  confirmed: "success",
  released: "neutral",
  expired: "neutral",
};

// DecisionStatusBadge shows where a decision is, and that its confirm came after the reservation expired.
export function DecisionStatusBadge({status, late}: {status: DecisionStatus; late: boolean}) {
  const {t} = useTranslation("control");
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <StatusBadge tone={statusTones[status]}>{t(`statuses.${status}`)}</StatusBadge>
      {late && <StatusBadge tone="warning">{t("decisions.late")}</StatusBadge>}
    </span>
  );
}

const simulationTones: Record<SimulationStatus, Tone> = {
  pending: "neutral",
  running: "info",
  done: "success",
  failed: "danger",
};

export function SimulationStatusBadge({status}: {status: SimulationStatus}) {
  const {t} = useTranslation("control");
  return <StatusBadge tone={simulationTones[status]}>{t(`simulations.statuses.${status}`)}</StatusBadge>;
}
