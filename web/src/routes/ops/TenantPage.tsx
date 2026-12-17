import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Link, useParams} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {
  ArrowLeftIcon,
  BanIcon,
  CheckCheckIcon,
  FileSignatureIcon,
  PlayIcon,
  ShieldCheckIcon,
  XCircleIcon,
  UserPlusIcon,
} from "lucide-react";
import {toast} from "sonner";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";
import {Card, CardContent, CardHeader, CardTitle} from "@/components/ui/card";
import {Select, SelectContent, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Skeleton} from "@/components/ui/skeleton";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {Textarea} from "@/components/ui/textarea";
import {PageHeader} from "@/components/layout/Shell";
import {CopyField} from "@/components/CopyField";
import {ConfirmAction} from "@/components/ConfirmAction";
import {Field, formatDate} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {notifyProblem, ProblemAlert} from "@/components/ProblemAlert";
import {kanri} from "@/api/client";
import {buildStepUpURL, goTo, readCurrentPath} from "@/api/navigation";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {useIdempotencyKey} from "@/lib/idempotency";
import {type PlanChoice, PlanVersionFields, readPlanVersion} from "./PlanVersionFields";
import {type CloseRequest, type SuspendReason, type Tenant, tenantQuery} from "./queries";
import {TenantStatusBadge} from "./TenantsPage";

export function TenantPage() {
  const {t} = useTranslation("ops");
  const {t: tc} = useTranslation();
  const me = useMe();
  const {tenant, tenantId} = useParams({from: "/t/$tenant/ops/tenants/$tenantId"});
  const {data, error, isPending} = useQuery(tenantQuery(tenantId));
  const [closeRequest, setCloseRequest] = useState<CloseRequest | null>(null);

  if (isPending) return <Skeleton className="h-64 w-full" />;
  if (error) return <ProblemAlert error={error} />;
  const products = Object.entries(data.products ?? {}).toSorted(([a], [b]) => a.localeCompare(b));

  return (
    <>
      <Button variant="ghost" size="sm" asChild className="mb-2">
        <Link to="/t/$tenant/ops/tenants" params={{tenant}}>
          <ArrowLeftIcon />
          {tc("actions.back")}
        </Link>
      </Button>
      <PageHeader
        title={data.name}
        subtitle={data.id}
        actions={
          data.status !== "closed" && (
            <Button variant="outline" asChild>
              <Link to="/t/$tenant/ops/people" params={{tenant}} search={{tenant: data.id}}>
                <UserPlusIcon />
                {t("people.add")}
              </Link>
            </Button>
          )
        }
      />
      <div className="mb-6 max-w-xl">
        <Field id="tenant-link" label={t("people.link")}>
          <CopyField value={`${window.location.origin}/t/${data.id}`} label={t("people.link")} />
        </Field>
      </div>
      <div className="mb-6 flex flex-wrap items-center gap-3 text-sm">
        <TenantStatusBadge status={data.status} />
        {data.status_reason && (
          <span className="text-muted-foreground">{`${t("tenants.statusReason")}: ${data.status_reason}`}</span>
        )}
        {data.purge_after && (
          <span className="text-muted-foreground">{t("tenants.purgeAfter", {date: formatDate(data.purge_after)})}</span>
        )}
      </div>
      {closeRequest && (
        <Alert className="mb-6">
          <AlertDescription>
            {t("tenants.closeRequested", {expires: formatDate(closeRequest.expires_at)})}
          </AlertDescription>
        </Alert>
      )}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("tenants.contract")}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4">
            <p className="text-sm">{`${data.plan.id} v${data.plan.version}`}</p>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("tenants.product")}</TableHead>
                  <TableHead className="text-right">{t("tenants.rate")}</TableHead>
                  <TableHead>{t("tenants.usageBlocked")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {products.map(([name, entitlement]) => (
                  <TableRow key={name}>
                    <TableCell>{name}</TableCell>
                    <TableCell className="text-right tabular-nums">{entitlement.rate.rps}</TableCell>
                    <TableCell>{entitlement.usage_blocked ? t("tenants.yes") : t("tenants.no")}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {canCall(me, "kanri.changeTenantContract") && data.status !== "closed" && (
              <ChangeContractDialog tenant={data} />
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("tenants.identity")}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2 text-sm">
            <IdentityState tenant={data} />
          </CardContent>
        </Card>
        {data.status !== "closed" && data.status !== "provisioning" && (
          <LifecycleCard tenant={data} onCloseRequested={setCloseRequest} />
        )}
      </div>
    </>
  );
}

function IdentityState({tenant}: {tenant: Tenant}) {
  const {t} = useTranslation("ops");
  const identity = tenant.identity;
  if (identity.applied_version >= identity.desired_version) {
    return <p>{t("tenants.identitySynced", {version: identity.applied_version})}</p>;
  }
  return (
    <>
      <p>
        {t("tenants.identityPending", {
          since: identity.pending_since ? formatDate(identity.pending_since) : "",
          applied: identity.applied_version,
          desired: identity.desired_version,
          attempts: identity.attempts,
        })}
      </p>
      {identity.last_error && <p className="text-destructive">{`${t("tenants.lastError")}: ${identity.last_error}`}</p>}
    </>
  );
}

function useStoreTenant(tenantId: string) {
  const queryClient = useQueryClient();
  return async (tenant: Tenant) => {
    queryClient.setQueryData(tenantQuery(tenantId).queryKey, tenant);
    await queryClient.invalidateQueries({queryKey: ["kanri", "tenants"], exact: true});
  };
}

function LifecycleCard({
  tenant,
  onCloseRequested,
}: {
  tenant: Tenant;
  onCloseRequested: (request: CloseRequest) => void;
}) {
  const {t} = useTranslation("ops");
  const {t: tc} = useTranslation();
  const me = useMe();
  const store = useStoreTenant(tenant.id);
  const [approveKey, renewApproveKey] = useIdempotencyKey();
  const canSuspend = canCall(me, "kanri.suspendTenant") && tenant.status === "active";
  const canReactivate = canCall(me, "kanri.reactivateTenant") && tenant.status === "suspended";
  const canRequestClose = canCall(me, "kanri.requestTenantClose");
  const canApproveClose = canCall(me, "kanri.approveTenantClose");
  if (!canSuspend && !canReactivate && !canRequestClose && !canApproveClose) return null;

  const approve = async () => {
    try {
      const closed = await readData(
        kanri.POST("/kanri/v1/tenants/{tenant_id}/close/approve", {
          params: {path: {tenant_id: tenant.id}, header: {"Idempotency-Key": approveKey}},
        }),
      );
      renewApproveKey();
      await store(closed);
      toast.success(t("tenants.closedOk"));
    } catch (failure) {
      notifyProblem(failure, tc);
      throw failure;
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("tenants.lifecycle")}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        {!me.mfa && (
          <Alert>
            <ShieldCheckIcon />
            <AlertDescription className="flex flex-wrap items-center gap-3">
              {t("tenants.lifecycleMfa")}
              <Button size="sm" variant="outline" onClick={() => goTo(buildStepUpURL(readCurrentPath()))}>
                {t("transactions.stepUp", {ns: "ledger"})}
              </Button>
            </AlertDescription>
          </Alert>
        )}
        <div className="flex flex-wrap gap-2">
          {canSuspend && <SuspendDialog tenant={tenant} onDone={store} />}
          {canReactivate && <ReactivateDialog tenant={tenant} onDone={store} />}
          {canRequestClose && <RequestCloseDialog tenant={tenant} onRequested={onCloseRequested} />}
          {canApproveClose && (
            <ConfirmAction
              destructive
              icon={<CheckCheckIcon />}
              label={t("tenants.approveClose")}
              description={t("tenants.approveCloseHint")}
              onConfirm={approve}
            />
          )}
        </div>
      </CardContent>
    </Card>
  );
}

const suspendReasons: SuspendReason[] = ["payment", "fraud", "request"];

function SuspendDialog({tenant, onDone}: {tenant: Tenant; onDone: (tenant: Tenant) => Promise<void>}) {
  const {t} = useTranslation("ops");
  const {t: tc} = useTranslation();
  const [open, setOpen] = useState(false);
  const [key, renewKey] = useIdempotencyKey();
  const [reason, setReason] = useState<SuspendReason>("request");
  const [note, setNote] = useState("");
  const suspend = useMutation({
    mutationFn: () =>
      readData(
        kanri.POST("/kanri/v1/tenants/{tenant_id}/suspend", {
          params: {path: {tenant_id: tenant.id}, header: {"Idempotency-Key": key}},
          body: {reason, note: note.trim() || undefined},
        }),
      ),
    onSuccess: async (updated) => {
      renewKey();
      setOpen(false);
      await onDone(updated);
      toast.success(t("tenants.suspendedOk"));
    },
    onError: (error) => notifyProblem(error, tc),
  });
  return (
    <FormDialog
      label={t("tenants.suspend")}
      description={t("tenants.suspendHint")}
      submitLabel={t("tenants.suspend")}
      icon={<BanIcon />}
      triggerVariant="outline"
      open={open}
      onOpenChange={setOpen}
      pending={suspend.isPending}
      onSubmit={(event) => {
        event.preventDefault();
        suspend.mutate();
      }}
    >
      <Field id="suspend-reason" label={t("tenants.reason")}>
        <Select
          value={reason}
          onValueChange={(value) => setReason(suspendReasons.find((r) => r === value) ?? "request")}
        >
          <SelectTrigger id="suspend-reason" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {suspendReasons.map((r) => (
              <SelectItem key={r} value={r}>
                {t(`tenants.${r}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id="suspend-note" label={t("tenants.note")}>
        <Textarea id="suspend-note" value={note} onChange={(event) => setNote(event.target.value)} />
      </Field>
    </FormDialog>
  );
}

function ReactivateDialog({tenant, onDone}: {tenant: Tenant; onDone: (tenant: Tenant) => Promise<void>}) {
  const {t} = useTranslation("ops");
  const {t: tc} = useTranslation();
  const [open, setOpen] = useState(false);
  const [key, renewKey] = useIdempotencyKey();
  const [note, setNote] = useState("");
  const reactivate = useMutation({
    mutationFn: () =>
      readData(
        kanri.POST("/kanri/v1/tenants/{tenant_id}/reactivate", {
          params: {path: {tenant_id: tenant.id}, header: {"Idempotency-Key": key}},
          body: {note: note.trim() || undefined},
        }),
      ),
    onSuccess: async (updated) => {
      renewKey();
      setOpen(false);
      await onDone(updated);
      toast.success(t("tenants.reactivated"));
    },
    onError: (error) => notifyProblem(error, tc),
  });
  return (
    <FormDialog
      label={t("tenants.reactivate")}
      description={t("tenants.reactivateHint")}
      submitLabel={t("tenants.reactivate")}
      icon={<PlayIcon />}
      triggerVariant="outline"
      open={open}
      onOpenChange={setOpen}
      pending={reactivate.isPending}
      onSubmit={(event) => {
        event.preventDefault();
        reactivate.mutate();
      }}
    >
      <Field id="reactivate-note" label={t("tenants.note")}>
        <Textarea id="reactivate-note" value={note} onChange={(event) => setNote(event.target.value)} />
      </Field>
    </FormDialog>
  );
}

function RequestCloseDialog({tenant, onRequested}: {tenant: Tenant; onRequested: (request: CloseRequest) => void}) {
  const {t} = useTranslation("ops");
  const {t: tv} = useTranslation("org");
  const {t: tc} = useTranslation();
  const [open, setOpen] = useState(false);
  const [key, renewKey] = useIdempotencyKey();
  const [reason, setReason] = useState("");
  const [checked, setChecked] = useState(false);
  const request = useMutation({
    mutationFn: () =>
      readData(
        kanri.POST("/kanri/v1/tenants/{tenant_id}/close", {
          params: {path: {tenant_id: tenant.id}, header: {"Idempotency-Key": key}},
          body: {reason: reason.trim()},
        }),
      ),
    onSuccess: (created) => {
      renewKey();
      setOpen(false);
      setReason("");
      setChecked(false);
      onRequested(created);
    },
    onError: (error) => notifyProblem(error, tc),
  });
  return (
    <FormDialog
      label={t("tenants.requestClose")}
      description={t("tenants.requestCloseHint")}
      submitLabel={t("tenants.requestClose")}
      icon={<XCircleIcon />}
      triggerVariant="destructive"
      open={open}
      onOpenChange={setOpen}
      pending={request.isPending}
      onSubmit={(event) => {
        event.preventDefault();
        setChecked(true);
        if (reason.trim()) request.mutate();
      }}
    >
      <Field
        id="close-reason"
        label={t("tenants.reason")}
        error={checked && !reason.trim() ? tv("validation.required") : undefined}
      >
        <Textarea id="close-reason" value={reason} onChange={(event) => setReason(event.target.value)} />
      </Field>
    </FormDialog>
  );
}

function ChangeContractDialog({tenant}: {tenant: Tenant}) {
  const {t} = useTranslation("ops");
  const {t: tc} = useTranslation();
  const store = useStoreTenant(tenant.id);
  const [open, setOpen] = useState(false);
  const [key, renewKey] = useIdempotencyKey();
  const [plan, setPlan] = useState<PlanChoice>({planId: tenant.plan.id, version: String(tenant.plan.version)});
  const change = useMutation({
    mutationFn: () =>
      readData(
        kanri.PUT("/kanri/v1/tenants/{tenant_id}/contract", {
          params: {path: {tenant_id: tenant.id}, header: {"Idempotency-Key": key}},
          body: {plan_id: plan.planId, plan_version: readPlanVersion(plan), overrides: tenant.overrides},
        }),
      ),
    onSuccess: async (updated) => {
      renewKey();
      setOpen(false);
      await store(updated);
      toast.success(t("tenants.contractChanged"));
    },
    onError: (error) => notifyProblem(error, tc),
  });
  return (
    <div>
      <FormDialog
        label={t("tenants.changeContract")}
        submitLabel={tc("actions.save")}
        icon={<FileSignatureIcon />}
        triggerVariant="outline"
        open={open}
        onOpenChange={setOpen}
        pending={change.isPending}
        onSubmit={(event) => {
          event.preventDefault();
          if (readPlanVersion(plan)) change.mutate();
        }}
      >
        <PlanVersionFields value={plan} onChange={setPlan} />
      </FormDialog>
    </div>
  );
}
