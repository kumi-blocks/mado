import {useQuery} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {Skeleton} from "@/components/ui/skeleton";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {PageHeader} from "@/components/layout/PageHeader";
import {formatDate} from "@/components/Field";
import {EmptyRow} from "@/components/LoadMore";
import {ProblemAlert} from "@/components/ProblemAlert";
import {plansQuery} from "./queries";

export function PlansPage() {
  const {t} = useTranslation("ops");
  const {data, error, isPending} = useQuery(plansQuery);
  const plans = data?.plans ?? [];
  return (
    <>
      <PageHeader title={t("plans.title")} subtitle={t("plans.subtitle")} />
      {error && <ProblemAlert error={error} />}
      {isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("plans.id")}</TableHead>
              <TableHead>{t("plans.name")}</TableHead>
              <TableHead>{t("plans.latestVersion")}</TableHead>
              <TableHead>{t("plans.createdAt")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {plans.map((plan) => (
              <TableRow key={plan.id}>
                <TableCell className="font-mono text-xs">{plan.id}</TableCell>
                <TableCell>{plan.name}</TableCell>
                <TableCell>{plan.latest_version}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{formatDate(plan.created_at)}</TableCell>
              </TableRow>
            ))}
            {plans.length === 0 && <EmptyRow columns={4} />}
          </TableBody>
        </Table>
      )}
    </>
  );
}
