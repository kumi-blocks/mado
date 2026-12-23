import {useInfiniteQuery} from "@tanstack/react-query";
import {Link, useNavigate, useParams, useSearch} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiChatCheckLine} from "@remixicon/react";
import {Button} from "@/components/ui/button";
import {DataTable} from "@/components/data/DataTable";
import {DateTime} from "@/components/data/DateTime";
import {EmptyState} from "@/components/data/EmptyState";
import {BackLink, PageHeader} from "@/components/layout/PageHeader";
import {ContextFilter, readContext} from "./ContextFilter";
import {ControlAmount} from "./ControlAmount";
import {DecisionRecord} from "./DecisionPage";
import {type Decision, type ReviewFilter, reviewsQuery} from "./queries";

export function readReviewFilter(search: Record<string, unknown>): ReviewFilter {
  const context = readContext(search.context);
  return context ? {context} : {};
}

function buildReviewColumns(t: TFunction<"control">): ColumnDef<Decision>[] {
  return [
    {
      accessorKey: "created_at",
      header: t("decisions.createdAt"),
      cell: ({row}) => (
        <Link to="/control/reviews/$decisionId" params={{decisionId: row.original.id}} className="link">
          <DateTime value={row.original.created_at} />
        </Link>
      ),
    },
    {accessorKey: "context", header: t("contexts.name"), meta: {mono: true}},
    {accessorKey: "operation", header: t("decisions.operation"), meta: {mono: true}},
    {
      accessorKey: "amount",
      header: t("decisions.amount"),
      meta: {align: "right"},
      cell: ({row}) => <ControlAmount minor={row.original.amount} asset={row.original.asset} />,
    },
    {
      id: "why",
      accessorFn: (decision) => decision.findings.map((finding) => finding.code).join(", "),
      header: t("findings.title"),
      meta: {mono: true, className: "text-xs whitespace-pre-wrap break-words"},
    },
    {
      accessorKey: "expires_at",
      header: t("reviews.deadline"),
      cell: ({row}) => (
        <span className="grid justify-items-start">
          <DateTime value={row.original.expires_at} />
          <DateTime value={row.original.expires_at} format="relative" className="text-xs text-muted-foreground" />
        </span>
      ),
    },
  ];
}

// ReviewsPage is the queue of the transactions that wait for a person, the oldest first.
export function ReviewsPage() {
  const {t} = useTranslation("control");
  const navigate = useNavigate();
  const filter = readReviewFilter(useSearch({strict: false}));
  const query = useInfiniteQuery(reviewsQuery(filter));
  const choose = (context: string) =>
    void navigate({to: "/control/reviews", search: readReviewFilter({context}), replace: true});

  return (
    <>
      <PageHeader title={t("reviews.title")} subtitle={t("reviews.subtitle")} />
      <DataTable
        key={filter.context ?? ""}
        label={t("reviews.title")}
        columns={buildReviewColumns(t)}
        data={query.data?.pages.flatMap((page) => page.data) ?? []}
        isPending={query.isPending}
        error={query.error}
        onRetry={() => void query.refetch()}
        getRowId={(decision) => decision.id}
        toolbar={<ContextFilter value={filter.context ?? ""} onApply={choose} />}
        hasNextPage={query.hasNextPage}
        isFetchingNextPage={query.isFetchingNextPage}
        fetchNextPage={query.fetchNextPage}
        empty={
          filter.context ? (
            <EmptyState
              icon={RiChatCheckLine}
              title={t("reviews.emptyFiltered")}
              action={
                <Button variant="outline" onClick={() => choose("")}>
                  {t("decisions.clear")}
                </Button>
              }
            />
          ) : (
            <EmptyState icon={RiChatCheckLine} title={t("reviews.empty")} description={t("reviews.emptyHint")} />
          )
        }
      />
    </>
  );
}

// ReviewPage is the decision a person opened from the queue, and goes back to it.
export function ReviewPage() {
  const {t} = useTranslation("control");
  const {decisionId} = useParams({from: "/console/control/reviews/$decisionId"});
  return (
    <DecisionRecord
      key={decisionId}
      decisionId={decisionId}
      back={<BackLink to="/control/reviews" label={t("reviews.title")} />}
    />
  );
}
