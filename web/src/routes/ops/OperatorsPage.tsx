import type {ReactNode} from "react";
import {useQuery, useQueryClient} from "@tanstack/react-query";
import {Link} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiCheckLine, RiShieldUserLine} from "@remixicon/react";
import {toast} from "sonner";
import {canCall, type Me, useMe} from "@/api/session";
import {DataTable} from "@/components/data/DataTable";
import {EmptyState} from "@/components/data/EmptyState";
import {StatusBadge, type Tone} from "@/components/data/StatusBadge";
import {ConfirmAction} from "@/components/ConfirmAction";
import {formatDate} from "@/components/Field";
import {PageHeader} from "@/components/layout/PageHeader";
import {OperatorsNotice} from "./OperatorsNotice";
import {confirmOperator, type Operator, operatorsQuery, type OperatorStatus} from "./queries";

const statusTones: Record<OperatorStatus, Tone> = {
  confirmed: "success",
  awaiting_confirmation: "warning",
  expired: "warning",
  unconfirmed: "neutral",
};

function readName(operator: Operator): string {
  return operator.display_name || operator.username;
}

// explainRequest says who can confirm the access, or what is missing for someone to confirm it.
function explainRequest(t: TFunction<"ops">, me: Me, operator: Operator): string | undefined {
  if (operator.status === "expired") return t("operators.askAgain");
  if (operator.status === "unconfirmed") return t("operators.notAsked");
  if (operator.status !== "awaiting_confirmation") return undefined;
  if (!operator.mfa_enrolled) return t("operators.needsSecondFactor");
  if (operator.user_id === me.user.subject) return t("operators.waitsForOther");
  if (operator.request?.requested_by?.includes(me.user.subject)) return t("operators.youAsked");
  return undefined;
}

function RequestCell({operator, onConfirm}: {operator: Operator; onConfirm: (operator: Operator) => Promise<void>}) {
  const {t} = useTranslation("ops");
  const me = useMe();
  const {request} = operator;
  const reason = explainRequest(t, me, operator);
  if (reason) return <span className="text-xs text-muted-foreground">{reason}</span>;
  if (operator.status !== "awaiting_confirmation" || !request || !canCall(me, "kagi.confirmOperator")) return null;
  const access: ReactNode = [...(request.profiles ?? []), ...(request.scopes ?? [])].join(", ");
  return (
    <ConfirmAction
      size="sm"
      variant="ghost"
      icon={<RiCheckLine />}
      label={t("operators.confirm")}
      title={t("operators.confirmTitle", {name: readName(operator)})}
      description={
        <>
          {t("operators.confirmHint", {email: operator.email || operator.username})}
          <span className="mt-2 block font-mono text-xs break-words">{access}</span>
        </>
      }
      stepUpOperation="kagi.confirmOperator"
      onConfirm={() => onConfirm(operator)}
    />
  );
}

function buildColumns(
  t: TFunction<"ops">,
  tc: TFunction,
  onConfirm: (operator: Operator) => Promise<void>,
): ColumnDef<Operator>[] {
  return [
    {
      accessorKey: "username",
      header: t("operators.person"),
      enableSorting: true,
      cell: ({row}) => (
        <span className="grid">
          <Link
            to="/org/users/$userId"
            params={{userId: row.original.user_id}}
            className="font-medium underline-offset-4 hover:underline"
          >
            {readName(row.original)}
          </Link>
          <span className="text-xs text-muted-foreground">{row.original.email || row.original.username}</span>
        </span>
      ),
    },
    {
      accessorKey: "status",
      header: t("operators.status"),
      enableSorting: true,
      cell: ({row}) => (
        <span className="flex flex-wrap gap-1">
          <StatusBadge tone={statusTones[row.original.status]}>
            {t(`operators.statuses.${row.original.status}`)}
          </StatusBadge>
          {!row.original.enabled && <StatusBadge tone="neutral">{t("operators.disabled")}</StatusBadge>}
          {row.original.confirmed_alone && <StatusBadge tone="warning">{t("operators.alone")}</StatusBadge>}
        </span>
      ),
    },
    {
      id: "since",
      header: t("operators.since"),
      meta: {align: "right", className: "text-muted-foreground"},
      cell: ({row}) => (row.original.confirmed_at ? formatDate(row.original.confirmed_at) : "—"),
    },
    {
      id: "expires",
      header: t("operators.confirmUntil"),
      meta: {align: "right", className: "text-muted-foreground"},
      cell: ({row}) => (row.original.request ? formatDate(row.original.request.expires_at) : "—"),
    },
    {
      id: "actions",
      header: tc("table.actions"),
      meta: {align: "right"},
      cell: ({row}) => <RequestCell operator={row.original} onConfirm={onConfirm} />,
    },
  ];
}

// OperatorsPage lists who operates the installation and lets another operator confirm the access one of them gave: until
// then the person has the profile and it gives nothing (ADR 42, decision 3).
export function OperatorsPage() {
  const {t} = useTranslation("ops");
  const {t: tc} = useTranslation();
  const queryClient = useQueryClient();
  const {data, error, isPending, refetch} = useQuery(operatorsQuery);
  const columns = buildColumns(t, tc, async (operator) => {
    if (!operator.request) return;
    await confirmOperator(operator.request.request_id);
    await queryClient.invalidateQueries({queryKey: operatorsQuery.queryKey});
    toast.success(t("operators.confirmed", {name: readName(operator)}));
  });
  return (
    <>
      <PageHeader title={t("operators.title")} subtitle={t("operators.subtitle")} />
      <div className="grid gap-6">
        <OperatorsNotice />
        <DataTable
          label={t("operators.title")}
          columns={columns}
          data={data?.data ?? []}
          isPending={isPending}
          error={error}
          onRetry={() => void refetch()}
          getRowId={(operator) => operator.user_id}
          empty={<EmptyState icon={RiShieldUserLine} title={t("operators.empty")} />}
        />
      </div>
    </>
  );
}
