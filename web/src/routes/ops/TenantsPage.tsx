import {useState} from "react";
import {useInfiniteQuery, useMutation, useQueryClient} from "@tanstack/react-query";
import {Link, useNavigate, useParams} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {toast} from "sonner";
import {Badge} from "@/components/ui/badge";
import {Input} from "@/components/ui/input";
import {Skeleton} from "@/components/ui/skeleton";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {PageHeader} from "@/components/layout/Shell";
import {Field, formatDate} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {EmptyRow, LoadMore} from "@/components/LoadMore";
import {notifyProblem, ProblemAlert} from "@/components/ProblemAlert";
import {kanri} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {useIdempotencyKey} from "@/lib/idempotency";
import {type PlanChoice, PlanVersionFields, readPlanVersion} from "./PlanVersionFields";
import {type TenantStatus, tenantsQuery} from "./queries";

const statusVariant = {
  provisioning: "outline",
  active: "secondary",
  suspended: "destructive",
  closed: "outline",
} as const;

export function TenantStatusBadge({status}: {status: TenantStatus}) {
  const {t} = useTranslation("ops");
  return <Badge variant={statusVariant[status]}>{t(`tenants.${status}`)}</Badge>;
}

export function TenantsPage() {
  const {t} = useTranslation("ops");
  const me = useMe();
  const {tenant} = useParams({from: "/t/$tenant"});
  const {data, error, isPending, fetchNextPage, hasNextPage, isFetchingNextPage} = useInfiniteQuery(tenantsQuery);
  const tenants = data?.pages.flatMap((page) => page.tenants ?? []) ?? [];

  return (
    <>
      <PageHeader
        title={t("tenants.title")}
        subtitle={t("tenants.subtitle")}
        actions={
          canCall(me, "kanri.createTenant") && canCall(me, "kanri.listPlans") ? <CreateTenantDialog /> : undefined
        }
      />
      {error && <ProblemAlert error={error} />}
      {isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("tenants.name")}</TableHead>
              <TableHead>{t("tenants.plan")}</TableHead>
              <TableHead>{t("tenants.status")}</TableHead>
              <TableHead>{t("tenants.createdAt")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {tenants.map((row) => (
              <TableRow key={row.id}>
                <TableCell>
                  <Link
                    to="/t/$tenant/ops/tenants/$tenantId"
                    params={{tenant, tenantId: row.id}}
                    className="font-medium hover:underline"
                  >
                    {row.name}
                  </Link>
                  <span className="block font-mono text-xs text-muted-foreground">{row.id}</span>
                </TableCell>
                <TableCell>{`${row.plan.id} v${row.plan.version}`}</TableCell>
                <TableCell>
                  <TenantStatusBadge status={row.status} />
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">{formatDate(row.created_at)}</TableCell>
              </TableRow>
            ))}
            {tenants.length === 0 && <EmptyRow columns={4} />}
          </TableBody>
        </Table>
      )}
      <LoadMore hasMore={hasNextPage} pending={isFetchingNextPage} onLoad={() => void fetchNextPage()} />
    </>
  );
}

function CreateTenantDialog() {
  const {t} = useTranslation("ops");
  const {t: tv} = useTranslation("org");
  const {t: tc} = useTranslation();
  const {tenant} = useParams({from: "/t/$tenant"});
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [key, renewKey] = useIdempotencyKey();
  const [name, setName] = useState("");
  const [plan, setPlan] = useState<PlanChoice>({planId: "", version: ""});
  const [checked, setChecked] = useState(false);
  const create = useMutation({
    mutationFn: () =>
      readData(
        kanri.POST("/kanri/v1/tenants", {
          params: {header: {"Idempotency-Key": key}},
          body: {name: name.trim(), plan_id: plan.planId, plan_version: readPlanVersion(plan)},
        }),
      ),
    onSuccess: async (created) => {
      renewKey();
      setOpen(false);
      toast.success(t("tenants.created", {name: created.name}));
      await queryClient.invalidateQueries({queryKey: ["kanri", "tenants"]});
      await navigate({to: "/t/$tenant/ops/tenants/$tenantId", params: {tenant, tenantId: created.id}});
    },
    onError: (error) => notifyProblem(error, tc),
  });

  return (
    <FormDialog
      label={t("tenants.new")}
      open={open}
      onOpenChange={setOpen}
      pending={create.isPending}
      onSubmit={(event) => {
        event.preventDefault();
        setChecked(true);
        if (name.trim() && readPlanVersion(plan)) create.mutate();
      }}
    >
      <Field
        id="tenant-name"
        label={t("tenants.name")}
        error={checked && !name.trim() ? tv("validation.required") : undefined}
      >
        <Input id="tenant-name" value={name} onChange={(event) => setName(event.target.value)} />
      </Field>
      <PlanVersionFields
        value={plan}
        onChange={setPlan}
        error={checked && !readPlanVersion(plan) ? tv("validation.required") : undefined}
      />
    </FormDialog>
  );
}
