import {useTranslation} from "react-i18next";
import {RiShieldCheckLine} from "@remixicon/react";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {useAsksForStepUp} from "@/lib/stepUp";

// StepUpNotice says before sending that the console will ask for the second factor, and that the form is kept.
export function StepUpNotice({operation}: {operation: string}) {
  const {t} = useTranslation();
  if (!useAsksForStepUp(operation)) return null;
  return (
    <Alert>
      <RiShieldCheckLine className="size-4" />
      <AlertDescription>{t("stepUp.notice")}</AlertDescription>
    </Alert>
  );
}
