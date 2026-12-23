import {useQuery} from "@tanstack/react-query";
import {useParams} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {DateTime} from "@/components/data/DateTime";
import {DetailList} from "@/components/data/DetailList";
import {BackLink, PageHeader} from "@/components/layout/PageHeader";
import {ProblemAlert} from "@/components/ProblemAlert";
import {ActorName} from "@/routes/audit/ActorName";
import {ContentTables} from "./ContentTables";
import {VersionInForce} from "./PoliciesPage";
import {LoadingRecord} from "./PolicyPage";
import {policyQuery, policyVersionQuery} from "./queries";

// PolicyVersionPage is one published version, which never changes: what decided, who published it and when.
export function PolicyVersionPage() {
  const {t} = useTranslation("control");
  const {policyId, version} = useParams({from: "/console/control/policies/$policyId/versions/$version"});
  const {data: policy} = useQuery(policyQuery(policyId));
  const {data, error, isPending, refetch} = useQuery(policyVersionQuery(policyId, Number(version)));
  const back = (
    <BackLink to="/control/policies/$policyId" params={{policyId}} label={policy?.name ?? t("policies.one")} />
  );
  const title = t("versions.number", {version});
  if (isPending) return <LoadingRecord />;
  if (error) {
    return (
      <>
        <PageHeader back={back} title={title} />
        <ProblemAlert error={error} onRetry={() => void refetch()} />
      </>
    );
  }
  return (
    <>
      <PageHeader
        back={back}
        title={title}
        badges={data.version === policy?.published_version && <VersionInForce version={data.version} />}
      />
      <div className="grid gap-8">
        <DetailList
          items={[
            {label: t("versions.publishedBy"), value: <ActorName actor={{id: data.published_by, type: "user"}} />},
            {label: t("versions.publishedAt"), value: <DateTime value={data.published_at} />},
            ...(data.reverted_from === undefined
              ? []
              : [{label: t("versions.contentOf"), value: t("versions.number", {version: data.reverted_from})}]),
          ]}
        />
        <ContentTables content={data} />
      </div>
    </>
  );
}
