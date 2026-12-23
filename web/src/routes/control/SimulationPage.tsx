import {useQuery} from "@tanstack/react-query";
import {useParams} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {RiErrorWarningLine, RiHistoryLine} from "@remixicon/react";
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {Spinner} from "@/components/ui/spinner";
import {DateTime} from "@/components/data/DateTime";
import {DetailList} from "@/components/data/DetailList";
import {BackLink, PageHeader} from "@/components/layout/PageHeader";
import {ProblemAlert} from "@/components/ProblemAlert";
import {canCall, useMe} from "@/api/session";
import {ActorName} from "@/routes/audit/ActorName";
import {ModeBadge, SimulationStatusBadge} from "./Badges";
import {LoadingRecord} from "./PolicyPage";
import {isSimulationOpen, policyQuery, type Simulation, simulationQuery} from "./queries";
import {ReportSections} from "./SimulationReport";

function Progress({simulation}: {simulation: Simulation}) {
  const {t} = useTranslation("control");
  return (
    <Alert role={undefined} aria-live="polite">
      <Spinner role="presentation" aria-hidden />
      <AlertTitle>{t(simulation.status === "pending" ? "simulations.waiting" : "simulations.running")}</AlertTitle>
      <AlertDescription>
        {t("simulations.evaluated", {evaluated: simulation.evaluated.toLocaleString("en")})}
      </AlertDescription>
    </Alert>
  );
}

function Failure({failure = "internal"}: Pick<Simulation, "failure">) {
  const {t} = useTranslation("control");
  return (
    <Alert variant="destructive">
      <RiErrorWarningLine />
      <AlertTitle>{t(`simulations.failures.${failure}`)}</AlertTitle>
      <AlertDescription>{t(`simulations.failureHints.${failure}`)}</AlertDescription>
    </Alert>
  );
}

export function SimulationPage() {
  const {t} = useTranslation("control");
  const me = useMe();
  const {policyId, simulationId} = useParams({
    from: "/console/control/policies/$policyId/simulations/$simulationId",
  });
  const readsPolicy = canCall(me, "mamori.getPolicy");
  const {data: policy} = useQuery({...policyQuery(policyId), enabled: readsPolicy});
  const {data: simulation, error, isPending, refetch} = useQuery(simulationQuery(simulationId));
  const back = readsPolicy && (
    <BackLink to="/control/policies/$policyId" params={{policyId}} label={policy?.name ?? t("policies.one")} />
  );
  if (isPending) return <LoadingRecord />;
  if (!simulation) {
    return (
      <>
        <PageHeader back={back} title={t("simulations.one")} />
        <ProblemAlert error={error} onRetry={() => void refetch()} />
      </>
    );
  }
  return (
    <>
      <PageHeader
        back={back}
        title={t("simulations.titleOf", {context: simulation.context})}
        badges={
          <>
            <SimulationStatusBadge status={simulation.status} />
            <ModeBadge mode={simulation.mode} />
          </>
        }
      />
      <div className="grid gap-8">
        <ProblemAlert error={error} onRetry={() => void refetch()} />
        {policy && policy.revision > simulation.policy.revision && (
          <Alert>
            <RiHistoryLine />
            <AlertTitle>{t("simulations.older")}</AlertTitle>
            <AlertDescription>{t("simulations.olderHint")}</AlertDescription>
          </Alert>
        )}
        <DetailList
          items={[
            {label: t("simulations.id"), value: simulation.id, copy: simulation.id},
            {
              label: t("simulations.draft"),
              value: t("simulations.draftShown", {revision: simulation.policy.revision}),
            },
            {
              label: t("simulations.period"),
              value: (
                <>
                  <DateTime value={simulation.from} /> – <DateTime value={simulation.to} />
                </>
              ),
            },
            {
              label: t("simulations.requestedBy"),
              value: <ActorName actor={{id: simulation.requested_by, type: "user"}} />,
            },
            {label: t("simulations.createdAt"), value: <DateTime value={simulation.created_at} />},
            ...(simulation.finished_at
              ? [{label: t("simulations.finishedAt"), value: <DateTime value={simulation.finished_at} />}]
              : []),
          ]}
        />
        {isSimulationOpen(simulation) && <Progress simulation={simulation} />}
        {simulation.status === "failed" && <Failure failure={simulation.failure} />}
        {simulation.report && <ReportSections context={simulation.context} report={simulation.report} />}
      </div>
    </>
  );
}
