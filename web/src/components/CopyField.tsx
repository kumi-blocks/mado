import {useState} from "react";
import {useTranslation} from "react-i18next";
import {CheckIcon, CopyIcon} from "lucide-react";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Tooltip, TooltipContent, TooltipTrigger} from "@/components/ui/tooltip";

// CopyButton copies a value and says so in place for a moment, without a toast.
export function CopyButton({value, label}: {value: string; label: string}) {
  const {t} = useTranslation();
  const [copied, setCopied] = useState(false);
  const copy = () =>
    void navigator.clipboard.writeText(value).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={`${t("actions.copy")} ${label}`}
          onClick={copy}
          className="text-muted-foreground"
        >
          {copied ? <CheckIcon className="text-success" /> : <CopyIcon />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{copied ? t("actions.copied") : t("actions.copy")}</TooltipContent>
    </Tooltip>
  );
}

export function CopyField({value, label, id}: {value: string; label: string; id?: string}) {
  const {t} = useTranslation();
  const [copied, setCopied] = useState(false);
  const copy = () =>
    void navigator.clipboard.writeText(value).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  return (
    <div className="flex items-center gap-2">
      <Input id={id} readOnly value={value} className="font-mono text-[13px]" aria-label={label} />
      <Button type="button" variant="outline" aria-label={t("actions.copy")} onClick={copy}>
        {copied ? <CheckIcon className="text-success" /> : <CopyIcon />}
        <span className="sr-only sm:not-sr-only">{copied ? t("actions.copied") : t("actions.copy")}</span>
      </Button>
    </div>
  );
}
