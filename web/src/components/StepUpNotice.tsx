import {useTranslation} from "react-i18next";
import {RiArrowGoBackLine, RiShieldCheckLine} from "@remixicon/react";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {useStepUpKind} from "@/lib/stepUp";

interface StepUpNoticeProps {
  operation: string;
  // keepsForm says the form comes back filled after the sign-in; without it, the notice promises nothing.
  keepsForm?: boolean;
  // restored says the form came back from that sign-in and still waits for the person to confirm it.
  restored?: boolean;
}

// StepUpNotice says before sending that the console may ask for the second factor and, back from it, that nothing
// was sent yet.
export function StepUpNotice({operation, keepsForm, restored}: StepUpNoticeProps) {
  const {t} = useTranslation();
  const kind = useStepUpKind(operation);
  if (restored) {
    return (
      <Alert>
        <RiArrowGoBackLine className="size-4" />
        <AlertDescription>{t("stepUp.restored")}</AlertDescription>
      </Alert>
    );
  }
  if (!kind) return null;
  return (
    <Alert>
      <RiShieldCheckLine className="size-4" />
      <AlertDescription>
        {t(`stepUp.${kind}`)}
        {keepsForm && ` ${t("stepUp.kept")}`}
      </AlertDescription>
    </Alert>
  );
}
