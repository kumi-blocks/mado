import type {FormEvent, ReactNode} from "react";
import {useTranslation} from "react-i18next";
import {PlusIcon} from "lucide-react";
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

interface FormDialogProps {
  label: string;
  description?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pending: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  submitLabel?: string;
  wide?: boolean;
  icon?: ReactNode;
  triggerVariant?: "default" | "outline" | "destructive";
  children: ReactNode;
}

export function FormDialog({
  label,
  description,
  open,
  onOpenChange,
  pending,
  onSubmit,
  submitLabel,
  wide,
  icon = <PlusIcon />,
  triggerVariant = "default",
  children,
}: FormDialogProps) {
  const {t} = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button variant={triggerVariant} size={triggerVariant === "default" ? "default" : "sm"}>
          {icon}
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent className={wide ? "sm:max-w-3xl" : "sm:max-w-lg"}>
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form className="grid gap-4" onSubmit={onSubmit} noValidate>
          {children}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("actions.cancel")}
            </Button>
            <PendingButton type="submit" pending={pending}>
              {submitLabel ?? t("actions.create")}
            </PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
