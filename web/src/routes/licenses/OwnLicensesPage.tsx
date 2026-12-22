import {useQuery} from "@tanstack/react-query";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiAlertLine, RiFileShield2Line} from "@remixicon/react";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Card, CardAction, CardContent, CardHeader, CardTitle} from "@/components/ui/card";
import {Skeleton} from "@/components/ui/skeleton";
import {DataTable} from "@/components/data/DataTable";
import {DateTime} from "@/components/data/DateTime";
import {EmptyState} from "@/components/data/EmptyState";
import {Section} from "@/components/data/Section";
import {DownloadButton} from "@/components/DownloadButton";
import {PageHeader} from "@/components/layout/PageHeader";
import {ProblemAlert} from "@/components/ProblemAlert";
import {canCall, useMe} from "@/api/session";
import {formatPlainDay} from "@/lib/dates";
import {LicenseFacts} from "./LicenseFacts";
import {ExpiryNotice, InstallSteps, LicenseStateBadge} from "./LicenseParts";
import {findCurrentLicense, type OwnLicense, ownLicensesQuery, readOwnPackage} from "./queries";

function buildEarlierColumns(t: TFunction<"licenses">): ColumnDef<OwnLicense>[] {
  return [
    {accessorKey: "id", header: t("id"), meta: {mono: true}},
    {accessorKey: "state", header: t("state"), cell: ({row}) => <LicenseStateBadge state={row.original.state} />},
    {
      accessorKey: "not_before",
      header: t("from"),
      meta: {align: "right"},
      cell: ({row}) => <DateTime value={row.original.not_before} format="day" />,
    },
    {
      accessorKey: "expires_at",
      header: t("expires"),
      meta: {align: "right"},
      cell: ({row}) => <DateTime value={row.original.expires_at} format="day" />,
    },
  ];
}

// OwnLicensesPage is where a customer that runs its own installation gets the license of it: the current one, its
// package and how to install it, and the ones before (ADR 39).
export function OwnLicensesPage() {
  const {t} = useTranslation("licenses");
  const {data, error, isPending, refetch} = useQuery(ownLicensesQuery);
  const licenses = data?.licenses ?? [];
  const current = findCurrentLicense(licenses);
  const earlier = licenses.filter((license) => license !== current);
  return (
    <>
      <PageHeader title={t("own.title")} subtitle={t("own.subtitle")} />
      {isPending ? (
        <div className="grid gap-6" aria-busy>
          <Skeleton className="h-44 w-full" />
          <Skeleton className="h-60 w-full" />
        </div>
      ) : error ? (
        <ProblemAlert error={error} onRetry={() => void refetch()} />
      ) : (
        <div className="grid gap-8">
          {current ? (
            <>
              <CurrentLicense license={current} />
              <Section title={t("install.title")} framed>
                <InstallSteps first={t("install.unzip")} />
              </Section>
            </>
          ) : (
            <EmptyState icon={RiFileShield2Line} title={t("own.empty")} description={t("own.emptyHint")} />
          )}
          {earlier.length > 0 && (
            <Section title={t("own.earlier")}>
              <DataTable
                label={t("own.earlier")}
                columns={buildEarlierColumns(t)}
                data={earlier}
                isPending={false}
                getRowId={(license) => license.id}
                empty={null}
              />
            </Section>
          )}
        </div>
      )}
    </>
  );
}

function CurrentLicense({license}: {license: OwnLicense}) {
  const {t} = useTranslation("licenses");
  const me = useMe();
  return (
    <Card data-testid="current-license">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base font-semibold">
          {t("own.current")}
          <LicenseStateBadge state={license.state} />
        </CardTitle>
        {canCall(me, "kanri.getOwnLicensePackage") && (
          <CardAction>
            <DownloadButton label={t("downloadPackage")} variant="default" read={() => readOwnPackage(license.id)} />
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="grid gap-5">
        <LicenseFacts
          expiresAt={license.expires_at}
          notBefore={license.not_before}
          products={license.products ?? []}
          id={license.id}
          contractEnd={license.contract_ends_on ? formatPlainDay(license.contract_ends_on) : undefined}
        />
        <ExpiryNotice state={license.state} />
        {!license.matches_contract && (
          <Alert>
            <RiAlertLine className="text-warning!" />
            <AlertDescription>{t("own.contractChanged")}</AlertDescription>
          </Alert>
        )}
      </CardContent>
    </Card>
  );
}
