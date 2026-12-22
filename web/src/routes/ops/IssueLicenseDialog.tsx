import {useRef, useState} from "react";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {RiFileShield2Line, RiUpload2Line} from "@remixicon/react";
import {toast} from "sonner";
import {z} from "zod";
import {Button} from "@/components/ui/button";
import {Textarea} from "@/components/ui/textarea";
import {CommandBlock} from "@/components/CommandBlock";
import {DownloadButton} from "@/components/DownloadButton";
import {Field} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {Steps} from "@/components/Steps";
import {StepUpNotice} from "@/components/StepUpNotice";
import {matchDraft, useKeepDraft, useRestoredDraft} from "@/lib/draft";
import {useIdempotencyKey} from "@/lib/idempotency";
import {readDraft, registerLicense, tenantLicensesQuery} from "./licenses";
import type {Tenant} from "./queries";

const isIssueDraft = matchDraft(z.object({key: z.string(), reason: z.string()}));

const signCommand = `openssl pkcs8 -in license-signing-v1.p8 |
  kumi-license sign -key-stdin \\
    -draft draft.zip -out license.jwt`;

// IssueLicenseDialog walks the operator through a license: the draft of the contract, the signature with the key the
// console never sees, and the signed file back for Kanri to check and keep (ADR 39). The signed file is not in the
// draft that survives a sign-in, so it is chosen again.
export function IssueLicenseDialog({tenant}: {tenant: Tenant}) {
  const {t} = useTranslation("ops");
  const queryClient = useQueryClient();
  const draftKey = `issue-license:${tenant.id}`;
  const restored = useRestoredDraft(draftKey, isIssueDraft);
  const file = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(restored !== undefined);
  const [key, renewKey] = useIdempotencyKey(restored?.key);
  const [token, setToken] = useState("");
  const [reason, setReason] = useState(restored?.reason ?? "");
  const [checked, setChecked] = useState(false);
  useKeepDraft(draftKey, open ? {key, reason} : undefined);
  const register = useMutation({
    mutationFn: () => registerLicense(tenant.id, token.trim(), reason.trim(), key),
    onSuccess: async () => {
      renewKey();
      setOpen(false);
      setToken("");
      setReason("");
      setChecked(false);
      toast.success(t("licenses.registeredOk"), {description: t("licenses.registeredHint")});
      await queryClient.invalidateQueries({queryKey: tenantLicensesQuery(tenant.id).queryKey});
      await queryClient.invalidateQueries({queryKey: ["kanri", "licenses"]});
    },
  });

  return (
    <FormDialog
      label={t("licenses.issue")}
      submitLabel={t("licenses.register")}
      icon={<RiFileShield2Line />}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          register.reset();
          setChecked(false);
        }
      }}
      pending={register.isPending}
      error={register.error}
      onSubmit={(event) => {
        event.preventDefault();
        setChecked(true);
        if (token.trim() && reason.trim()) register.mutate();
      }}
    >
      <Steps
        steps={[
          {
            title: t("licenses.stepDraft"),
            content: (
              <DownloadButton
                className="w-fit"
                size="sm"
                label={t("licenses.downloadDraft")}
                read={() => readDraft(tenant.id)}
              />
            ),
          },
          {
            title: t("licenses.stepSign"),
            content: <CommandBlock command={signCommand} label={t("licenses.signCommand")} />,
          },
          {
            title: t("licenses.stepRegister"),
            content: (
              <div className="grid gap-4">
                <Field
                  id="license-token"
                  label={t("licenses.signed")}
                  hint={restored && !token ? t("licenses.chooseAgain") : undefined}
                  error={checked && !token.trim() ? t("tenants.required") : undefined}
                >
                  <Textarea
                    id="license-token"
                    autoComplete="off"
                    spellCheck={false}
                    rows={3}
                    className="field-sizing-fixed resize-none font-mono text-xs break-all"
                    placeholder={t("licenses.signedPlaceholder")}
                    value={token}
                    onChange={(event) => setToken(event.target.value)}
                  />
                  <input
                    ref={file}
                    type="file"
                    accept=".jwt"
                    className="hidden"
                    aria-label={t("licenses.chooseFile")}
                    onChange={(event) => {
                      const chosen = event.target.files?.[0];
                      event.target.value = "";
                      if (chosen) void chosen.text().then((text) => setToken(text.trim()));
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="w-fit"
                    onClick={() => file.current?.click()}
                  >
                    <RiUpload2Line data-icon="inline-start" />
                    {t("licenses.chooseFile")}
                  </Button>
                </Field>
                <Field
                  id="license-reason"
                  label={t("tenants.reason")}
                  hint={t("licenses.reasonHint")}
                  error={checked && !reason.trim() ? t("tenants.required") : undefined}
                >
                  <Textarea id="license-reason" value={reason} onChange={(event) => setReason(event.target.value)} />
                </Field>
              </div>
            ),
          },
        ]}
      />
      <StepUpNotice
        operation="kanri.registerLicense"
        keepsForm
        restored={restored !== undefined && !register.isSuccess}
      />
    </FormDialog>
  );
}
