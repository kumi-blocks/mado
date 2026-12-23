import {useTranslation} from "react-i18next";
import {StatusBadge, type Tone} from "@/components/data/StatusBadge";
import type {Effect} from "./queries";

const effectTones: Record<Effect, Tone> = {allow: "success", review: "warning", deny: "danger"};

// EffectBadge shows what a rule, a limit or a decision answers.
export function EffectBadge({effect}: {effect: Effect}) {
  const {t} = useTranslation("control");
  return <StatusBadge tone={effectTones[effect]}>{t(`effects.${effect}`)}</StatusBadge>;
}
