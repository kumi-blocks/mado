import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {Pencil} from "lucide-react";
import {toast} from "sonner";
import {Card, CardContent, CardDescription, CardHeader, CardTitle} from "@/components/ui/card";
import {Input} from "@/components/ui/input";
import {Skeleton} from "@/components/ui/skeleton";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {ConfirmAction} from "@/components/ConfirmAction";
import {Field} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {notifyProblem, ProblemAlert} from "@/components/ProblemAlert";
import {StepUpNotice} from "@/components/StepUpNotice";
import {kagi} from "@/api/client";
import {readData, sendCommand} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {type Provider, type ProviderRequest, providersQuery} from "./queries";

const fields = ["display_name", "issuer", "client_id", "authorization_url", "token_url", "userinfo_url"] as const;

function buildEmpty(): ProviderRequest {
  return {
    name: "",
    display_name: "",
    issuer: "",
    client_id: "",
    client_secret: "",
    authorization_url: "",
    token_url: "",
    userinfo_url: "",
  };
}

// ProvidersCard is the tenant's single sign-on: its OIDC identity providers, through Kagi's provider API. Signing
// in to the console with them is phase C of ADR 30; this card keeps them (ADR 32, point 1).
export function ProvidersCard() {
  const {t} = useTranslation("settings");
  const {t: tc} = useTranslation();
  const me = useMe();
  const queryClient = useQueryClient();
  const {data, error, isPending} = useQuery(providersQuery);
  const editable = canCall(me, "kagi.createIdentityProvider");
  const providers = data?.data ?? [];
  const remove = (provider: Provider) =>
    sendCommand(
      kagi.DELETE("/v1/identity-providers/{provider_name}", {params: {path: {provider_name: provider.name}}}),
    ).then(
      async () => {
        await queryClient.invalidateQueries({queryKey: providersQuery.queryKey});
        toast.success(t("sso.deleted", {name: provider.name}));
      },
      (failure: unknown) => {
        notifyProblem(failure, tc);
        throw failure;
      },
    );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("sso.title")}</CardTitle>
        <CardDescription>{t("sso.description")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {error && <ProblemAlert error={error} />}
        {isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("sso.name")}</TableHead>
                <TableHead>{t("sso.issuer")}</TableHead>
                <TableHead>{t("sso.client_id")}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {providers.map((provider) => (
                <TableRow key={provider.name}>
                  <TableCell className="font-medium">{provider.display_name || provider.name}</TableCell>
                  <TableCell className="text-xs">{provider.issuer}</TableCell>
                  <TableCell className="font-mono text-xs">{provider.client_id}</TableCell>
                  <TableCell className="flex justify-end gap-2">
                    {editable && <ProviderDialog provider={provider} />}
                    {editable && (
                      <ConfirmAction
                        destructive
                        label={tc("actions.delete")}
                        description={t("sso.deleteConfirm", {name: provider.name})}
                        onConfirm={() => remove(provider)}
                      />
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {providers.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="text-center text-sm text-muted-foreground">
                    {t("sso.empty")}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        )}
        {editable && (
          <div className="flex flex-col items-start gap-3">
            <StepUpNotice operation="kagi.createIdentityProvider" />
            <ProviderDialog />
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function ProviderDialog({provider}: {provider?: Provider}) {
  const {t} = useTranslation("settings");
  const {t: tc} = useTranslation();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<ProviderRequest>(() => (provider ? {...provider, client_secret: ""} : buildEmpty()));
  const [checked, setChecked] = useState(false);
  const missing = (field: keyof ProviderRequest) => checked && field !== "display_name" && !(form[field] ?? "").trim();
  const save = useMutation({
    mutationFn: (body: ProviderRequest) => {
      const sent = {...body, client_secret: body.client_secret || undefined};
      return provider
        ? readData(
            kagi.PUT("/v1/identity-providers/{provider_name}", {
              params: {path: {provider_name: provider.name}},
              body: sent,
            }),
          )
        : readData(kagi.POST("/v1/identity-providers", {body: sent}));
    },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({queryKey: providersQuery.queryKey});
      toast.success(t("sso.saved", {name: saved.name}));
      setOpen(false);
      if (!provider) setForm(buildEmpty());
    },
    onError: (failure) => notifyProblem(failure, tc),
  });
  const required: (keyof ProviderRequest)[] = [
    "name",
    "issuer",
    "client_id",
    "authorization_url",
    "token_url",
    "userinfo_url",
  ];

  return (
    <FormDialog
      wide
      label={provider ? tc("actions.edit") : t("sso.new")}
      icon={provider ? <Pencil /> : undefined}
      triggerVariant={provider ? "outline" : "default"}
      open={open}
      onOpenChange={setOpen}
      pending={save.isPending}
      submitLabel={tc("actions.save")}
      onSubmit={(event) => {
        event.preventDefault();
        setChecked(true);
        if (required.some((field) => !(form[field] ?? "").trim())) return;
        save.mutate(form);
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="sso-name" label={t("sso.name")} error={missing("name") ? t("sso.required") : undefined}>
          <Input
            id="sso-name"
            value={form.name}
            disabled={provider !== undefined}
            onChange={(e) => setForm({...form, name: e.target.value})}
          />
        </Field>
        {fields.map((field) => (
          <Field
            key={field}
            id={`sso-${field}`}
            label={t(`sso.${field}`)}
            error={missing(field) ? t("sso.required") : undefined}
          >
            <Input
              id={`sso-${field}`}
              value={form[field] ?? ""}
              onChange={(e) => setForm({...form, [field]: e.target.value})}
            />
          </Field>
        ))}
        <Field id="sso-secret" label={t("sso.client_secret")} hint={provider ? t("sso.secretKept") : undefined}>
          <Input
            id="sso-secret"
            type="password"
            autoComplete="off"
            value={form.client_secret ?? ""}
            onChange={(e) => setForm({...form, client_secret: e.target.value})}
          />
        </Field>
      </div>
    </FormDialog>
  );
}
