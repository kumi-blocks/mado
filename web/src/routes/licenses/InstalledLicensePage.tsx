import {useQuery} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {RiErrorWarningLine, RiFileShield2Line} from "@remixicon/react";
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {Card, CardContent, CardHeader, CardTitle} from "@/components/ui/card";
import {Skeleton} from "@/components/ui/skeleton";
import {EmptyState} from "@/components/data/EmptyState";
import {Section} from "@/components/data/Section";
import {PageHeader} from "@/components/layout/PageHeader";
import {ProblemAlert} from "@/components/ProblemAlert";
import {isApiError, NOT_FOUND} from "@/api/problem";
import {LicenseFacts} from "./LicenseFacts";
import {ExpiryNotice, InstallSteps, LicenseStateBadge} from "./LicenseParts";
import {installedLicenseQuery} from "./queries";

// InstalledLicensePage is the license this installation runs with, read from its own Kura: nothing here calls Kumi
// (ADR 39).
export function InstalledLicensePage() {
  const {t} = useTranslation("licenses");
  const {data: license, error, isPending, refetch} = useQuery(installedLicenseQuery);
  return (
    <>
      <PageHeader title={t("installed.title")} subtitle={t("installed.subtitle")} />
      {isPending ? (
        <Skeleton className="h-44 w-full" />
      ) : isApiError(error, NOT_FOUND) ? (
        <EmptyState icon={RiFileShield2Line} title={t("installed.empty")} description={t("installed.emptyHint")} />
      ) : error ? (
        <ProblemAlert error={error} onRetry={() => void refetch()} />
      ) : (
        <div className="grid gap-8">
          <Card data-testid="installed-license">
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-2 text-base font-semibold">
                {t("own.current")}
                <LicenseStateBadge state={license.state} />
              </CardTitle>
            </CardHeader>
            <CardContent className="grid gap-5">
              <LicenseFacts
                expiresAt={license.expires_at}
                notBefore={license.not_before}
                products={license.products}
                id={license.license_id}
              />
              <ExpiryNotice state={license.state} />
              {!license.registry_matches && (
                <Alert variant="destructive">
                  <RiErrorWarningLine />
                  <AlertTitle>{t("installed.mismatch")}</AlertTitle>
                  <AlertDescription>{t("installed.mismatchHint")}</AlertDescription>
                </Alert>
              )}
            </CardContent>
          </Card>
          <Section title={t("installed.renew")} framed>
            <InstallSteps first={t("install.fetch")} />
          </Section>
        </div>
      )}
    </>
  );
}
