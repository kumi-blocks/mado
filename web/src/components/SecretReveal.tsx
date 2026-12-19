import {useTranslation} from "react-i18next";
import {RiFileCopyLine} from "@remixicon/react";
import {toast} from "sonner";
import {Button} from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {Input} from "@/components/ui/input";

export function SecretReveal({
  title,
  hint,
  secret,
  onClose,
}: {
  title: string;
  hint: string;
  secret: string;
  onClose: () => void;
}) {
  const {t} = useTranslation();
  return (
    <Dialog open={secret !== ""} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{hint}</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2">
          <Input readOnly value={secret} className="font-mono text-xs" aria-label={title} />
          <Button
            variant="outline"
            aria-label={t("actions.copy")}
            onClick={() => void navigator.clipboard.writeText(secret).then(() => toast.success(t("actions.copied")))}
          >
            <RiFileCopyLine />
          </Button>
        </div>
        <DialogFooter>
          <Button onClick={onClose}>{t("actions.close")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
