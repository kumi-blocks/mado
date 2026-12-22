import {useState} from "react";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import {zodResolver} from "@hookform/resolvers/zod";
import {useForm} from "react-hook-form";
import {useTranslation} from "react-i18next";
import {RiUserAddLine} from "@remixicon/react";
import {toast} from "sonner";
import {z} from "zod";
import {Field} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {StepUpNotice} from "@/components/StepUpNotice";
import {Input} from "@/components/ui/input";
import {recoveryQuery, saveRecoveryContact} from "./queries";

// RecoveryContactDialog registers or changes who gets the organization back when it loses its administrators.
export function RecoveryContactDialog({current}: {current?: string}) {
  const {t} = useTranslation("settings");
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const form = useForm({
    resolver: zodResolver(z.object({email: z.email(t("recovery.emailFormat"))})),
    defaultValues: {email: ""},
  });
  const save = useMutation({
    mutationFn: ({email}: {email: string}) => saveRecoveryContact(email),
    onSuccess: async () => {
      setOpen(false);
      form.reset();
      toast.success(t("recovery.saved"));
      await queryClient.invalidateQueries({queryKey: recoveryQuery.queryKey});
    },
  });
  return (
    <FormDialog
      label={current ? t("recovery.change") : t("recovery.register")}
      description={current ? t("recovery.changeHint") : t("recovery.registerHint")}
      submitLabel={t("recovery.save")}
      icon={<RiUserAddLine />}
      triggerVariant="outline"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) save.reset();
      }}
      pending={save.isPending}
      error={save.error}
      onSubmit={(event) => void form.handleSubmit((body) => save.mutate(body))(event)}
    >
      <Field
        id="recovery-email"
        label={t("recovery.email")}
        hint={t("recovery.emailHint")}
        error={form.formState.errors.email?.message}
      >
        <Input id="recovery-email" type="email" autoComplete="off" {...form.register("email")} />
      </Field>
      <StepUpNotice operation="kagi.saveRecoveryContact" />
    </FormDialog>
  );
}
