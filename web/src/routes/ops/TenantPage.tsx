import {type ReactNode, useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Link, useParams} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {
  RiBox3Line,
  RiCheckDoubleLine,
  RiCloseCircleLine,
  RiPauseLine,
  RiPlayLine,
  RiQuillPenLine,
  RiShieldCheckLine,
  RiTimeLine,
  RiUserAddLine,
} from "@remixicon/react";
import {toast} from "sonner";
import {z} from "zod";
import {cn} from "cn";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Badge} from "@/components/ui/badge";
import {Button} from "@/components/ui/button";
import {Card, CardContent} from "@/components/ui/card";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Skeleton} from "@/components/ui/skeleton";
import {Textarea} from "@/components/ui/textarea";
import {DateTime} from "@/components/data/DateTime";
import {EmptyState} from "@/components/data/EmptyState";
import {Section} from "@/components/data/Section";
import {StatusBadge} from "@/components/data/StatusBadge";
import {BackLink, PageHeader} from "@/components/layout/PageHeader";
import {ConfirmAction} from "@/components/ConfirmAction";
import {CopyButton} from "@/components/CopyField";
import {Field, formatDate} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {ProblemAlert} from "@/components/ProblemAlert";
import {StepUpNotice} from "@/components/StepUpNotice";
import {kanri} from "@/api/client";
import {readCurrentPath, signInAgain} from "@/api/navigation";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {formatPlainDay} from "@/lib/dates";
import {matchDraft, useKeepDraft, useRestoredDraft} from "@/lib/draft";
import {useIdempotencyKey} from "@/lib/idempotency";
import {ContractEndField, needsContractEnd} from "./ContractEndField";
import {LicensesSection} from "./LicensesSection";
import {type PlanChoice, planChoiceSchema, PlanVersionFields, readPlanVersion} from "./PlanVersionFields";
import {type CloseRequest, type SuspendReason, type Tenant, tenantQuery} from "./queries";
import {TenantExtensions} from "./TenantExtensions";
import {TenantStatusBadge} from "./TenantsPage";

// TenantPage is one customer tenant for Kumi's operators: its contract, its people and its lifecycle, the close
// taken by two operators.
export function TenantPage() {
  const {t} = useTranslation("ops");
  const me = useMe();
  const {tenantId} = useParams({from: "/console/ops/tenants/$tenantId"});
  const {data, error, isPending, refetch} = useQuery(tenantQuery(tenantId));
  const [closeRequest, setCloseRequest] = useState<CloseRequest | null>(null);
  const back = <BackLink to="/ops/tenants" label={t("tenants.back")} />;

  if (isPending) {
    return (
      <>
        <PageHeader back={back} title={<Skeleton className="h-7 w-48" />} />
        <div className="grid gap-6">
          <Skeleton className="h-36 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      </>
    );
  }
  if (error) {
    return (
      <>
        <PageHeader back={back} title={t("tenants.title")} />
        <ProblemAlert error={error} onRetry={() => void refetch()} />
      </>
    );
  }

  const platform = data.kind === "platform";
  const open = data.status !== "closed" && !platform;
  const canChangeContract = canCall(me, "kanri.changeTenantContract") && open;

  return (
    <>
      <PageHeader
        back={back}
        title={data.name}
        badges={
          <>
            <TenantStatusBadge status={data.status} />
            {data.kind !== "saas" && <Badge variant="outline">{t(`tenants.kinds.${data.kind}`)}</Badge>}
          </>
        }
        subtitle={
          <span className="inline-flex items-center gap-1 font-mono text-[13px]">
            {data.id}
            <CopyButton value={data.id} label={t("tenants.copyId")} />
          </span>
        }
        actions={
          <>
            {open && (
              <Button
                variant="outline"
                nativeButton={false}
                render={<Link to="/ops/people" search={{tenant: data.id}} />}
              >
                <RiUserAddLine data-icon="inline-start" />
                {t("people.invite")}
              </Button>
            )}
            {canChangeContract && <ChangeContractDialog tenant={data} />}
          </>
        }
      />
      <div className="grid gap-8">
        <TenantFacts tenant={data} />
        {platform ? null : <ContractTable tenant={data} />}
        <TenantExtensions tenant={data} />
        {data.kind !== "saas" && canCall(me, "kanri.listTenantLicenses") && <LicensesSection tenant={data} />}
        {open && data.status !== "provisioning" && (
          <Lifecycle tenant={data} closeRequest={closeRequest} onCloseRequested={setCloseRequest} />
        )}
      </div>
    </>
  );
}

// ContractTable is what the plan version gives the tenant, product by product.
function ContractTable({tenant}: {tenant: Tenant}) {
  const {t} = useTranslation("ops");
  const products = Object.entries(tenant.products ?? {})
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([name, entitlement]) => ({name, entitlement}));
  return (
    <Section title={t("tenants.contract")} description={t("tenants.contractHint")}>
      {products.length === 0 ? (
        <EmptyState icon={RiBox3Line} title={t("tenants.noProducts")} description={t("tenants.noProductsHint")} />
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <Table aria-label={t("tenants.contract")}>
            <TableHeader>
              <TableRow className="bg-muted/40 hover:bg-muted/40">
                <TableHead className="pl-4">{t("tenants.product")}</TableHead>
                <TableHead className="text-right">{t("tenants.rate")}</TableHead>
                <TableHead className="text-right">{t("tenants.burst")}</TableHead>
                <TableHead className="pr-4 text-right">{t("tenants.usage")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {products.map((row) => (
                <TableRow key={row.name}>
                  <TableCell className="pl-4 font-medium capitalize">{row.name}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">
                    {row.entitlement.rate.rps.toLocaleString("en")}
                  </TableCell>
                  <TableCell className="text-right font-mono tabular-nums">
                    {row.entitlement.rate.burst.toLocaleString("en")}
                  </TableCell>
                  <TableCell className="pr-4 text-right">
                    {row.entitlement.usage_blocked ? (
                      <StatusBadge tone="danger">{t("tenants.usageBlocked")}</StatusBadge>
                    ) : (
                      <StatusBadge tone="success">{t("tenants.usageAllowed")}</StatusBadge>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Section>
  );
}

// TenantFacts is the tenant's summary: its plan, its state in Kagi and when it started, at the top of the page.
function TenantFacts({tenant}: {tenant: Tenant}) {
  const {t} = useTranslation("ops");
  const facts: {label: string; value: ReactNode; wide?: boolean}[] = [
    ...(tenant.plan
      ? [
          {
            label: t("tenants.plan"),
            value: (
              <Link to="/ops/plans/$planId" params={{planId: tenant.plan.id}} className="link">
                <span className="font-mono text-[13px]">{tenant.plan.id}</span>
                <span className="text-muted-foreground">{` v${tenant.plan.version}`}</span>
              </Link>
            ),
          },
        ]
      : []),
    ...(tenant.contract_ends_on
      ? [{label: t("tenants.contractEnd"), value: formatPlainDay(tenant.contract_ends_on)}]
      : []),
    {label: t("tenants.createdAt"), value: <DateTime value={tenant.created_at} />},
    {label: t("tenants.identity"), value: <IdentityState tenant={tenant} />, wide: true},
    ...(tenant.status_reason ? [{label: t("tenants.statusReason"), value: tenant.status_reason, wide: true}] : []),
    ...(tenant.purge_after
      ? [{label: t("tenants.purgeAfter"), value: <DateTime value={tenant.purge_after} format="day" />}]
      : []),
  ];
  return (
    <Card size="sm">
      <CardContent>
        <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-4">
          {facts.map((fact) => (
            <div key={fact.label} className={cn("grid content-start gap-1.5", fact.wide && "lg:col-span-2")}>
              <dt className="text-xs text-muted-foreground">{fact.label}</dt>
              <dd className="min-w-0 text-sm">{fact.value}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

function IdentityState({tenant}: {tenant: Tenant}) {
  const {t} = useTranslation("ops");
  const identity = tenant.identity;
  if (identity.applied_version >= identity.desired_version) {
    return (
      <span className="flex flex-wrap items-center gap-2 break-normal">
        <StatusBadge tone="success">{t("tenants.identitySynced")}</StatusBadge>
        <span className="text-muted-foreground">
          {t("tenants.identitySyncedHint", {version: identity.applied_version})}
        </span>
      </span>
    );
  }
  return (
    <span className="grid gap-1 break-normal">
      <span className="flex flex-wrap items-center gap-2">
        <StatusBadge tone="warning">{t("tenants.identityPending")}</StatusBadge>
        <span className="text-muted-foreground">
          {t("tenants.identityPendingHint", {
            applied: identity.applied_version,
            desired: identity.desired_version,
            attempts: identity.attempts,
          })}
        </span>
      </span>
      {identity.pending_since && (
        <span className="text-muted-foreground">
          {t("tenants.identitySince", {date: formatDate(identity.pending_since)})}
        </span>
      )}
      {identity.last_error && (
        <span className="text-destructive">{`${t("tenants.lastError")}: ${identity.last_error}`}</span>
      )}
    </span>
  );
}

function useStoreTenant(tenantId: string) {
  const queryClient = useQueryClient();
  return async (tenant: Tenant) => {
    queryClient.setQueryData(tenantQuery(tenantId).queryKey, tenant);
    await queryClient.invalidateQueries({queryKey: ["kanri", "tenants"], exact: true});
  };
}

// LifecycleAction is one change of the tenant's state: what it is, what it does, and the buttons that do it.
function LifecycleAction({
  title,
  description,
  children,
  notice,
}: {
  title: string;
  description: string;
  children: ReactNode;
  notice?: ReactNode;
}) {
  return (
    <div className="grid gap-3 p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="grid max-w-xl gap-1">
          <h3 className="text-sm font-medium">{title}</h3>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">{children}</div>
      </div>
      {notice}
    </div>
  );
}

function Lifecycle({
  tenant,
  closeRequest,
  onCloseRequested,
}: {
  tenant: Tenant;
  closeRequest: CloseRequest | null;
  onCloseRequested: (request: CloseRequest) => void;
}) {
  const {t} = useTranslation("ops");
  const me = useMe();
  const store = useStoreTenant(tenant.id);
  const [approveKey, renewApproveKey] = useIdempotencyKey();
  const canSuspend = canCall(me, "kanri.suspendTenant") && tenant.status === "active";
  const canReactivate = canCall(me, "kanri.reactivateTenant") && tenant.status === "suspended";
  const canRequestClose = canCall(me, "kanri.requestTenantClose");
  const canApproveClose = canCall(me, "kanri.approveTenantClose");
  if (!canSuspend && !canReactivate && !canRequestClose && !canApproveClose) return null;

  const approve = async () => {
    const closed = await readData(
      kanri.POST("/kanri/v1/tenants/{tenant_id}/close/approve", {
        params: {path: {tenant_id: tenant.id}, header: {"Idempotency-Key": approveKey}},
      }),
    );
    renewApproveKey();
    await store(closed);
    toast.success(t("tenants.closedOk"));
  };

  return (
    <Section title={t("tenants.lifecycle")} description={t("tenants.lifecycleHint")}>
      {!me.mfa && (
        <Alert>
          <RiShieldCheckLine />
          <AlertDescription className="flex flex-wrap items-center gap-3">
            {t("tenants.lifecycleMfa")}
            <Button size="sm" variant="outline" onClick={() => signInAgain(readCurrentPath())}>
              {t("tenants.stepUp")}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      <div className="divide-y rounded-lg border bg-card">
        {canSuspend && (
          <LifecycleAction title={t("tenants.suspendTitle")} description={t("tenants.suspendHint")}>
            <SuspendDialog tenant={tenant} onDone={store} />
          </LifecycleAction>
        )}
        {canReactivate && (
          <LifecycleAction title={t("tenants.reactivateTitle")} description={t("tenants.reactivateHint")}>
            <ReactivateDialog tenant={tenant} onDone={store} />
          </LifecycleAction>
        )}
        {(canRequestClose || canApproveClose) && (
          <LifecycleAction
            title={t("tenants.closeTitle")}
            description={t("tenants.closeRule")}
            notice={
              closeRequest && (
                <Alert>
                  <RiTimeLine />
                  <AlertDescription>
                    {t("tenants.closeRequested", {expires: formatDate(closeRequest.expires_at)})}
                  </AlertDescription>
                </Alert>
              )
            }
          >
            {canRequestClose && <RequestCloseDialog tenant={tenant} onRequested={onCloseRequested} />}
            {canApproveClose && (
              <ConfirmAction
                destructive
                icon={<RiCheckDoubleLine />}
                label={t("tenants.approveClose")}
                title={t("tenants.approveCloseTitle", {name: tenant.name})}
                description={t("tenants.approveCloseHint")}
                onConfirm={approve}
                stepUpOperation="kanri.approveTenantClose"
              />
            )}
          </LifecycleAction>
        )}
      </div>
    </Section>
  );
}

const suspendReasons = ["payment", "fraud", "request"] as const satisfies SuspendReason[];

const isSuspendDraft = matchDraft(z.object({key: z.string(), reason: z.enum(suspendReasons), note: z.string()}));
const isReactivateDraft = matchDraft(z.object({key: z.string(), note: z.string()}));
const isCloseDraft = matchDraft(z.object({key: z.string(), reason: z.string()}));
const isContractDraft = matchDraft(z.object({key: z.string(), plan: planChoiceSchema, contractEnd: z.string()}));

function SuspendDialog({tenant, onDone}: {tenant: Tenant; onDone: (tenant: Tenant) => Promise<void>}) {
  const {t} = useTranslation("ops");
  const draftKey = `suspend:${tenant.id}`;
  const restored = useRestoredDraft(draftKey, isSuspendDraft);
  const [open, setOpen] = useState(restored !== undefined);
  const [key, renewKey] = useIdempotencyKey(restored?.key);
  const [reason, setReason] = useState<SuspendReason>(restored?.reason ?? "request");
  const [note, setNote] = useState(restored?.note ?? "");
  useKeepDraft(draftKey, open ? {key, reason, note} : undefined);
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
  });
  return (
    <FormDialog
      label={t("tenants.suspend")}
      description={t("tenants.suspendHint")}
      icon={<RiPauseLine />}
      triggerVariant="outline"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) suspend.reset();
      }}
      pending={suspend.isPending}
      error={suspend.error}
      onSubmit={(event) => {
        event.preventDefault();
        suspend.mutate();
      }}
    >
      <Field id="suspend-reason" label={t("tenants.reason")}>
        <Select
          items={suspendReasons.map((r) => ({value: r, label: t(`tenants.${r}`)}))}
          value={reason}
          onValueChange={(value) => setReason(suspendReasons.find((r) => r === value) ?? "request")}
        >
          <SelectTrigger id="suspend-reason" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {suspendReasons.map((r) => (
                <SelectItem key={r} value={r}>
                  {t(`tenants.${r}`)}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>
      <Field id="suspend-note" label={t("tenants.note")} optional={t("tenants.optional")} hint={t("tenants.noteHint")}>
        <Textarea id="suspend-note" value={note} onChange={(event) => setNote(event.target.value)} />
      </Field>
      <StepUpNotice operation="kanri.suspendTenant" keepsForm restored={restored !== undefined && !suspend.isSuccess} />
    </FormDialog>
  );
}

function ReactivateDialog({tenant, onDone}: {tenant: Tenant; onDone: (tenant: Tenant) => Promise<void>}) {
  const {t} = useTranslation("ops");
  const draftKey = `reactivate:${tenant.id}`;
  const restored = useRestoredDraft(draftKey, isReactivateDraft);
  const [open, setOpen] = useState(restored !== undefined);
  const [key, renewKey] = useIdempotencyKey(restored?.key);
  const [note, setNote] = useState(restored?.note ?? "");
  useKeepDraft(draftKey, open ? {key, note} : undefined);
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
  });
  return (
    <FormDialog
      label={t("tenants.reactivate")}
      description={t("tenants.reactivateHint")}
      icon={<RiPlayLine />}
      triggerVariant="outline"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reactivate.reset();
      }}
      pending={reactivate.isPending}
      error={reactivate.error}
      onSubmit={(event) => {
        event.preventDefault();
        reactivate.mutate();
      }}
    >
      <Field
        id="reactivate-note"
        label={t("tenants.note")}
        optional={t("tenants.optional")}
        hint={t("tenants.noteHint")}
      >
        <Textarea id="reactivate-note" value={note} onChange={(event) => setNote(event.target.value)} />
      </Field>
      <StepUpNotice
        operation="kanri.reactivateTenant"
        keepsForm
        restored={restored !== undefined && !reactivate.isSuccess}
      />
    </FormDialog>
  );
}

function RequestCloseDialog({tenant, onRequested}: {tenant: Tenant; onRequested: (request: CloseRequest) => void}) {
  const {t} = useTranslation("ops");
  const draftKey = `close:${tenant.id}`;
  const restored = useRestoredDraft(draftKey, isCloseDraft);
  const [open, setOpen] = useState(restored !== undefined);
  const [key, renewKey] = useIdempotencyKey(restored?.key);
  const [reason, setReason] = useState(restored?.reason ?? "");
  const [checked, setChecked] = useState(false);
  useKeepDraft(draftKey, open ? {key, reason} : undefined);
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
      toast.success(t("tenants.closeRequestedOk"));
    },
  });
  return (
    <FormDialog
      label={t("tenants.requestClose")}
      description={t("tenants.requestCloseHint")}
      icon={<RiCloseCircleLine />}
      triggerVariant="outline"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          request.reset();
          setChecked(false);
        }
      }}
      pending={request.isPending}
      error={request.error}
      onSubmit={(event) => {
        event.preventDefault();
        setChecked(true);
        if (reason.trim()) request.mutate();
      }}
    >
      <Field
        id="close-reason"
        label={t("tenants.reason")}
        hint={t("tenants.closeReasonHint")}
        error={checked && !reason.trim() ? t("tenants.required") : undefined}
      >
        <Textarea id="close-reason" value={reason} onChange={(event) => setReason(event.target.value)} />
      </Field>
      <StepUpNotice
        operation="kanri.requestTenantClose"
        keepsForm
        restored={restored !== undefined && !request.isSuccess}
      />
    </FormDialog>
  );
}

function ChangeContractDialog({tenant}: {tenant: Tenant}) {
  const {t} = useTranslation("ops");
  const store = useStoreTenant(tenant.id);
  const draftKey = `contract:${tenant.id}`;
  const restored = useRestoredDraft(draftKey, isContractDraft);
  const [open, setOpen] = useState(restored !== undefined);
  const [key, renewKey] = useIdempotencyKey(restored?.key);
  const [plan, setPlan] = useState<PlanChoice>(
    restored?.plan ?? {planId: tenant.plan?.id ?? "", version: String(tenant.plan?.version ?? "")},
  );
  const [contractEnd, setContractEnd] = useState(restored?.contractEnd ?? tenant.contract_ends_on ?? "");
  const [checked, setChecked] = useState(false);
  useKeepDraft(draftKey, open ? {key, plan, contractEnd} : undefined);
  const change = useMutation({
    mutationFn: () =>
      readData(
        kanri.PUT("/kanri/v1/tenants/{tenant_id}/contract", {
          params: {path: {tenant_id: tenant.id}, header: {"Idempotency-Key": key}},
          body: {
            plan_id: plan.planId,
            plan_version: readPlanVersion(plan),
            contract_ends_on: contractEnd || undefined,
            overrides: tenant.overrides,
          },
        }),
      ),
    onSuccess: async (updated) => {
      renewKey();
      setOpen(false);
      await store(updated);
      toast.success(t("tenants.contractChanged"));
    },
  });
  return (
    <FormDialog
      label={t("tenants.changeContract")}
      description={t(tenant.kind === "byoc" ? "tenants.changeContractOwnHint" : "tenants.changeContractHint")}
      icon={<RiQuillPenLine />}
      triggerVariant="outline"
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
        if (readPlanVersion(plan) && (contractEnd || !needsContractEnd(tenant.kind))) change.mutate();
      }}
    >
      <PlanVersionFields
        value={plan}
        onChange={setPlan}
        error={checked && !readPlanVersion(plan) ? t("tenants.required") : undefined}
      />
      <ContractEndField
        id="contract-end"
        kind={tenant.kind}
        value={contractEnd}
        onChange={setContractEnd}
        checked={checked}
      />
      <StepUpNotice
        operation="kanri.changeTenantContract"
        keepsForm
        restored={restored !== undefined && !change.isSuccess}
      />
    </FormDialog>
  );
}
