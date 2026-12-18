import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {KeySquare, Pencil} from "lucide-react";
import {toast} from "sonner";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {Input} from "@/components/ui/input";
import {DataTable} from "@/components/data/DataTable";
import {EmptyState} from "@/components/data/EmptyState";
import {Section} from "@/components/data/Section";
import {ConfirmAction} from "@/components/ConfirmAction";
import {Field} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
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

// buildProviderColumns are the columns of the providers' table; editing and deleting need the write operation.
function buildProviderColumns(
  t: TFunction<"settings">,
  tc: TFunction,
  editable: boolean,
  remove: (provider: Provider) => Promise<void>,
): ColumnDef<Provider>[] {
  return [
    {
      id: "name",
      accessorFn: (provider) => provider.display_name || provider.name,
      header: t("sso.name"),
      enableSorting: true,
      cell: ({row}) => (
        <span className="grid">
          <span className="font-medium">{row.original.display_name || row.original.name}</span>
          <span className="font-mono text-xs text-muted-foreground">{row.original.name}</span>
        </span>
      ),
    },
    {accessorKey: "issuer", header: t("sso.issuer"), meta: {className: "max-w-64 truncate"}},
    {accessorKey: "client_id", header: t("sso.client_id"), meta: {mono: true}},
    {
      id: "actions",
      header: tc("table.actions"),
      meta: {align: "right"},
      cell: ({row}) =>
        editable && (
          <div className="flex justify-end gap-1">
            <ProviderDialog provider={row.original} />
            <ConfirmAction
              destructive
              size="sm"
              variant="ghost"
              label={tc("actions.delete")}
              title={t("sso.deleteTitle", {name: row.original.name})}
              description={t("sso.deleteConfirm")}
              onConfirm={() => remove(row.original)}
            />
          </div>
        ),
    },
  ];
}

// ProvidersPanel is the tenant's single sign-on: its OIDC identity providers, through Kagi's provider API. Signing
// in to the console with them is phase C of ADR 30; this panel keeps them (ADR 32, point 1).
export function ProvidersPanel() {
  const {t} = useTranslation("settings");
  const {t: tc} = useTranslation();
  const me = useMe();
  const queryClient = useQueryClient();
  const {data, error, isPending, refetch} = useQuery(providersQuery);
  const editable = canCall(me, "kagi.createIdentityProvider");
  const providers = data?.data ?? [];
  const remove = async (provider: Provider) => {
    await sendCommand(
      kagi.DELETE("/v1/identity-providers/{provider_name}", {params: {path: {provider_name: provider.name}}}),
    );
    await queryClient.invalidateQueries({queryKey: providersQuery.queryKey});
    toast.success(t("sso.deleted", {name: provider.name}));
  };
  const columns = buildProviderColumns(t, tc, editable, remove);
  return (
    <Section title={t("sso.title")} description={t("sso.description")} actions={editable && <ProviderDialog />}>
      {editable && <StepUpNotice operation="kagi.createIdentityProvider" />}
      <DataTable
        label={t("sso.title")}
        columns={columns}
        data={providers}
        isPending={isPending}
        error={error}
        onRetry={() => void refetch()}
        getRowId={(provider) => provider.name}
        empty={<EmptyState icon={KeySquare} title={t("sso.empty")} description={t("sso.emptyHint")} />}
      />
    </Section>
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
      label={provider ? t("sso.edit", {name: provider.display_name || provider.name}) : t("sso.new")}
      icon={provider ? <Pencil /> : undefined}
      triggerVariant={provider ? "ghost" : "default"}
      triggerSize={provider ? "sm" : "default"}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) save.reset();
      }}
      pending={save.isPending}
      error={save.error}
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
