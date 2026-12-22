import type {FormEvent, ReactNode} from "react";
import {useTranslation} from "react-i18next";
import {RiAddLine} from "@remixicon/react";
import {Button} from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {PendingButton} from "@/components/PendingButton";
import {ProblemAlert} from "@/components/ProblemAlert";

interface FormDialogProps {
  label: string;
  description?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pending: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  // submitLabel names what the button does; without it, the dialog's own label.
  submitLabel?: string;
  // error is the problem of the last submit, shown at the top of the form.
  error?: unknown;
  wide?: boolean;
  destructive?: boolean;
  icon?: ReactNode;
  triggerVariant?: "default" | "outline" | "ghost";
  triggerSize?: "default" | "sm";
  hideTrigger?: boolean;
  children: ReactNode;
}

// FormDialog is every create and short edit form: fields stacked, the request's problem on top, Cancel and the
// action named for what it does.
export function FormDialog({
  label,
  description,
  open,
  onOpenChange,
  pending,
  onSubmit,
  submitLabel,
  error,
  wide,
  destructive,
  icon = <RiAddLine />,
  triggerVariant = "default",
  triggerSize = "default",
  hideTrigger,
  children,
}: FormDialogProps) {
  const {t} = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {!hideTrigger && (
        <DialogTrigger render={<Button variant={triggerVariant} size={triggerSize} />}>
          {icon}
          {label}
        </DialogTrigger>
      )}
      <DialogContent className={wide ? "sm:max-w-3xl" : "sm:max-w-lg"}>
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form className="grid gap-4" onSubmit={onSubmit} noValidate>
          <ProblemAlert error={error} />
          {children}
          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("actions.cancel")}
            </Button>
            <PendingButton type="submit" variant={destructive ? "destructive" : "default"} pending={pending}>
              {submitLabel ?? label}
            </PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
