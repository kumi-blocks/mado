import {useQuery, useQueryClient} from "@tanstack/react-query";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiKey2Line, RiRefreshLine} from "@remixicon/react";
import {toast} from "sonner";
import {ConfirmAction} from "@/components/ConfirmAction";
import {DataTable} from "@/components/data/DataTable";
import {EmptyState} from "@/components/data/EmptyState";
import {StatusBadge, type Tone} from "@/components/data/StatusBadge";
import {PageHeader} from "@/components/layout/PageHeader";
import {canCall, useMe} from "@/api/session";
import {rotateSigningKey, type SigningKey, signingKeysQuery, type SigningKeyStatus} from "./queries";
import {DateTime} from "@/components/data/DateTime";

const statuses: SigningKeyStatus[] = ["signing", "pending", "previous", "retired"];

const statusTones: Record<SigningKeyStatus, Tone> = {
  signing: "success",
  pending: "info",
  previous: "neutral",
  retired: "neutral",
};

function SigningKeyStatusBadge({status}: {status: SigningKeyStatus}) {
  const {t} = useTranslation("ops");
  return <StatusBadge tone={statusTones[status]}>{t(`keys.statuses.${status}`)}</StatusBadge>;
}

function buildKeyColumns(t: TFunction<"ops">): ColumnDef<SigningKey>[] {
  const readDate = (value?: string) =>
    value ? <DateTime value={value} /> : <span className="text-muted-foreground">{t("keys.notYet")}</span>;
  return [
    {accessorKey: "kid", header: t("keys.kid"), enableSorting: true, meta: {mono: true}},
    {
      accessorKey: "status",
      header: t("keys.status"),
      enableSorting: true,
      sortingFn: (a, b) => statuses.indexOf(a.original.status) - statuses.indexOf(b.original.status),
      cell: ({row}) => <SigningKeyStatusBadge status={row.original.status} />,
    },
    {
      id: "published_at",
      accessorFn: (key) => key.published_at ?? "",
      header: t("keys.publishedAt"),
      enableSorting: true,
      meta: {align: "right"},
      cell: ({row}) => readDate(row.original.published_at),
    },
    {
      id: "activated_at",
      accessorFn: (key) => key.activated_at ?? "",
      header: t("keys.activatedAt"),
      enableSorting: true,
      meta: {align: "right"},
      cell: ({row}) => readDate(row.original.activated_at),
    },
  ];
}

// SigningKeysPage is Operations > Signing keys: the versions of the key Kagi signs every token with, as the JWKS
// publishes them, and the rotation an operator starts when a key must go (ADR 32, point 1; ADR 16).
export function SigningKeysPage() {
  const {t} = useTranslation("ops");
  const me = useMe();
  const queryClient = useQueryClient();
  const {data, error, isPending, refetch} = useQuery(signingKeysQuery);

  const rotate = async () => {
    const rotated = await rotateSigningKey();
    toast.success(t("keys.rotated", {kid: rotated.kid}));
    await queryClient.invalidateQueries({queryKey: signingKeysQuery.queryKey});
  };

  return (
    <>
      <PageHeader
        title={t("keys.title")}
        subtitle={t("keys.subtitle")}
        actions={
          canCall(me, "kagi.rotateSigningKey") && (
            <ConfirmAction
              variant="default"
              icon={<RiRefreshLine />}
              label={t("keys.rotate")}
              title={t("keys.rotateTitle")}
              description={t("keys.rotateHint")}
              stepUpOperation="kagi.rotateSigningKey"
              onConfirm={rotate}
            />
          )
        }
      />
      <DataTable
        label={t("keys.title")}
        columns={buildKeyColumns(t)}
        data={data?.data ?? []}
        isPending={isPending}
        error={error}
        onRetry={() => void refetch()}
        getRowId={(key) => key.kid}
        initialSort={[{id: "status", desc: false}]}
        filters={[
          {
            columnId: "status",
            label: t("keys.status"),
            options: statuses.map((status) => ({value: status, label: t(`keys.statuses.${status}`)})),
          },
        ]}
        empty={<EmptyState icon={RiKey2Line} title={t("keys.empty")} description={t("keys.emptyHint")} />}
      />
    </>
  );
}
