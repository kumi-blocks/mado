import {type ReactNode, useState} from "react";
import {useTranslation} from "react-i18next";
import {cn} from "cn";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {Button} from "@/components/ui/button";
import {PendingButton} from "@/components/PendingButton";
import {ProblemAlert} from "@/components/ProblemAlert";
import {StepUpNotice} from "@/components/StepUpNotice";
import {leaveForLogin} from "@/queryClient";

interface ConfirmActionProps {
  // label names the action, on the button that opens the confirmation and on the one that confirms it.
  label: string;
  // title is the question the confirmation asks; without it, the label.
  title?: string;
  description: ReactNode;
  onConfirm: () => Promise<unknown>;
  destructive?: boolean;
  icon?: ReactNode;
  size?: "default" | "sm";
  variant?: "outline" | "ghost" | "default";
  disabled?: boolean;
  // stepUpOperation names the operation whose second factor the confirmation warns about before it is sent.
  stepUpOperation?: string;
}

// ConfirmAction asks before an action that cannot be undone, or that changes access or money. The question says
// what happens; a failure shows inside and the confirmation stays open (DESIGN.md, part 3).
export function ConfirmAction({
  label,
  title,
  description,
  onConfirm,
  destructive,
  icon,
  size = "default",
  variant = "outline",
  disabled,
  stepUpOperation,
}: ConfirmActionProps) {
  const {t} = useTranslation();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      setOpen(false);
    } catch (failure) {
      if (!leaveForLogin(failure)) setError(failure);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setError(null);
      }}
    >
      <AlertDialogTrigger asChild>
        <Button
          variant={variant}
          size={size}
          disabled={disabled}
          className={cn(destructive && variant !== "default" && "text-destructive hover:text-destructive")}
        >
          {icon}
          {label}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title ?? label}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {stepUpOperation && <StepUpNotice operation={stepUpOperation} />}
        <ProblemAlert error={error} />
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{t("actions.cancel")}</AlertDialogCancel>
          <PendingButton
            variant={destructive ? "destructive" : "default"}
            pending={busy}
            onClick={() => void confirm()}
          >
            {label}
          </PendingButton>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
