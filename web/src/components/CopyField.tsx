import {useTranslation} from "react-i18next";
import {CopyIcon} from "lucide-react";
import {toast} from "sonner";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";

export function CopyField({value, label}: {value: string; label: string}) {
  const {t} = useTranslation();
  return (
    <div className="flex items-center gap-2">
      <Input readOnly value={value} className="font-mono text-xs" aria-label={label} />
      <Button
        type="button"
        variant="outline"
        aria-label={t("actions.copy")}
        onClick={() => void navigator.clipboard.writeText(value).then(() => toast.success(t("actions.copied")))}
      >
        <CopyIcon />
      </Button>
    </div>
  );
}
