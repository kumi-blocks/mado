import {useState} from "react";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {RiScales3Line} from "@remixicon/react";
import {toast} from "sonner";
import {z} from "zod";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Textarea} from "@/components/ui/textarea";
import {Field} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {StepUpNotice} from "@/components/StepUpNotice";
import type {ExtensionName} from "@/api/session";
import {matchDraft, useKeepDraft, useRestoredDraft} from "@/lib/draft";
import {useIdempotencyKey} from "@/lib/idempotency";
import {translateExtension} from "./names";
import {ownTenantQuery, switchExtension} from "./queries";

const maxReason = 500;

const isSwitchDraft = matchDraft(z.object({key: z.string(), reason: z.string()}));

const effects: Record<string, string[] | undefined> = {
  kiroku: ["stops.kiroku.new", "stops.kiroku.gap", "stops.kiroku.kumi", "stops.kiroku.old"],
  nagare: ["stops.nagare.new", "stops.nagare.gap", "stops.nagare.kept"],
};
const unknownEffects = ["stops.other"];

// SwitchExtensionDialog turns an extension on or off, with a reason that stays in the audit trail. Turning off says
// what stops and what is lost for good before anything is sent (ADR 41).
export function SwitchExtensionDialog({name, enable}: {name: ExtensionName; enable: boolean}) {
  const {t} = useTranslation("extensions");
  const queryClient = useQueryClient();
  const draftKey = `extension:${name}:${enable ? "on" : "off"}`;
  const restored = useRestoredDraft(draftKey, isSwitchDraft);
  const [open, setOpen] = useState(restored !== undefined);
  const [key, renewKey] = useIdempotencyKey(restored?.key);
  const [reason, setReason] = useState(restored?.reason ?? "");
  const [checked, setChecked] = useState(false);
  useKeepDraft(draftKey, open ? {key, reason} : undefined);
  const change = useMutation({
    mutationFn: () => switchExtension(name, enable, reason.trim(), key),
    onSuccess: async () => {
      renewKey();
      setOpen(false);
      toast.success(t(enable ? "turningOn" : "turningOff", {name: translateExtension(t, name)}));
      await queryClient.invalidateQueries({queryKey: ownTenantQuery.queryKey});
    },
  });
  const label = t(enable ? "turnOn" : "turnOff", {name: translateExtension(t, name)});

  return (
    <FormDialog
      label={label}
      description={enable ? t(`onHint.${name}`, {defaultValue: t("onHint.other")}) : undefined}
      icon={null}
      triggerVariant="outline"
      destructive={!enable}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          change.reset();
          setChecked(false);
        }
      }}
      pending={change.isPending}
      error={change.error}
      onSubmit={(event) => {
        event.preventDefault();
        setChecked(true);
        if (reason.trim()) change.mutate();
      }}
    >
      {!enable && (
        <ul className="grid list-disc gap-1.5 pl-4 text-sm text-muted-foreground marker:text-muted-foreground/60">
          {(effects[name] ?? unknownEffects).map((effect) => (
            <li key={effect}>{t(effect)}</li>
          ))}
        </ul>
      )}
      {!enable && name === "kiroku" && (
        <Alert>
          <RiScales3Line />
          <AlertDescription className="text-foreground">{t("stops.kiroku.legal")}</AlertDescription>
        </Alert>
      )}
      <Field
        id={`extension-reason-${name}`}
        label={t("reason")}
        hint={t("reasonHint")}
        error={checked && !reason.trim() ? t("required") : undefined}
      >
        <Textarea
          id={`extension-reason-${name}`}
          maxLength={maxReason}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </Field>
      <StepUpNotice
        operation="kanri.switchExtension"
        keepsForm
        restored={restored !== undefined && !change.isSuccess}
      />
    </FormDialog>
  );
}
