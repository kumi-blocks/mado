import {useState} from "react";
import {useInfiniteQuery, useMutation, useQueryClient} from "@tanstack/react-query";
import {Link, useNavigate} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiAddLine, RiArrowRightUpLine, RiFileCopyLine, RiMore2Line, RiWebhookLine} from "@remixicon/react";
import {toast} from "sonner";
import {Badge} from "@/components/ui/badge";
import {Button} from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {Tooltip, TooltipContent, TooltipTrigger} from "@/components/ui/tooltip";
import {DataTable} from "@/components/data/DataTable";
import {DateTime} from "@/components/data/DateTime";
import {EmptyState} from "@/components/data/EmptyState";
import {StatusBadge, type Tone} from "@/components/data/StatusBadge";
import {PageHeader} from "@/components/layout/PageHeader";
import {FormDialog} from "@/components/FormDialog";
import {SecretReveal} from "@/components/SecretReveal";
import {nagare} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {type Subscription, subscriptionsQuery} from "./queries";
import {SubscriptionFields, type SubscriptionValues, useSubscriptionForm} from "./SubscriptionForm";

export {isHttpsURL} from "./SubscriptionForm";

const statusTones: Record<Subscription["status"], Tone> = {active: "success", paused: "neutral", disabled: "danger"};
const statuses: Subscription["status"][] = ["active", "paused", "disabled"];
const shownTypes = 2;

// SubscriptionStatus shows a webhook's state as a word with a dot.
export function SubscriptionStatus({subscription}: {subscription: Subscription}) {
  const {t} = useTranslation("events");
  return <StatusBadge tone={statusTones[subscription.status]}>{t(`subscriptions.${subscription.status}`)}</StatusBadge>;
}

// EventTypeList shows the event types of a webhook in mono, the first few and how many more on hover.
export function EventTypeList({types, limit}: {types: string[]; limit?: number}) {
  const {t} = useTranslation("events");
  const shown = limit === undefined ? types : types.slice(0, limit);
  const hidden = types.slice(shown.length);
  return (
    <span className="flex flex-wrap items-center gap-1">
      {shown.map((type) => (
        <Badge key={type} variant="secondary" className="font-mono font-normal">
          {type}
        </Badge>
      ))}
      {hidden.length > 0 && (
        <Tooltip>
          <TooltipTrigger render={<Badge variant="outline" className="cursor-default font-normal" />}>
            {t("subscriptions.moreTypes", {count: hidden.length})}
          </TooltipTrigger>
          <TooltipContent className="flex flex-col gap-0.5 font-mono">
            {hidden.map((type) => (
              <span key={type}>{type}</span>
            ))}
          </TooltipContent>
        </Tooltip>
      )}
    </span>
  );
}

function SubscriptionActions({subscription}: {subscription: Subscription}) {
  const {t} = useTranslation("events");
  const navigate = useNavigate();
  const copy = (value: string) =>
    void navigator.clipboard.writeText(value).then(() => toast.success(t("subscriptions.copied")));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("subscriptions.actionsFor", {url: subscription.url})}
            className="text-muted-foreground"
          />
        }
      >
        <RiMore2Line />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuGroup>
          <DropdownMenuItem
            onClick={() =>
              void navigate({to: "/events/subscriptions/$subscriptionId", params: {subscriptionId: subscription.id}})
            }
          >
            <RiArrowRightUpLine />
            {t("subscriptions.open")}
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem onClick={() => copy(subscription.url)}>
            <RiFileCopyLine />
            {t("subscriptions.copyURL")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => copy(subscription.id)}>
            <RiFileCopyLine />
            {t("subscriptions.copyID")}
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// buildSubscriptionColumns are the columns of the webhooks' table; the URL opens the webhook.
function buildSubscriptionColumns(t: TFunction<"events">): ColumnDef<Subscription>[] {
  return [
    {
      accessorKey: "url",
      header: t("subscriptions.url"),
      enableSorting: true,
      cell: ({row}) => (
        <span className="flex max-w-md min-w-0 flex-col">
          <Link
            to="/events/subscriptions/$subscriptionId"
            params={{subscriptionId: row.original.id}}
            className="truncate font-mono text-[13px] link"
          >
            {row.original.url}
          </Link>
          {row.original.description && (
            <span className="truncate text-xs text-muted-foreground">{row.original.description}</span>
          )}
        </span>
      ),
    },
    {
      id: "event_types",
      accessorFn: (subscription) => subscription.event_types.join(" "),
      header: t("subscriptions.eventTypes"),
      cell: ({row}) => <EventTypeList types={row.original.event_types} limit={shownTypes} />,
    },
    {
      accessorKey: "status",
      header: t("subscriptions.status"),
      enableSorting: true,
      cell: ({row}) => <SubscriptionStatus subscription={row.original} />,
    },
    {
      accessorKey: "created_at",
      header: t("subscriptions.createdAt"),
      enableSorting: true,
      meta: {align: "right"},
      cell: ({row}) => <DateTime value={row.original.created_at} format="day" className="text-muted-foreground" />,
    },
    {
      id: "actions",
      header: () => <span className="sr-only">{t("subscriptions.actions")}</span>,
      meta: {align: "right", className: "w-12"},
      cell: ({row}) => <SubscriptionActions subscription={row.original} />,
    },
  ];
}

// SubscriptionsPage lists the organization's webhooks, Nagare's subscriptions, and adds new ones.
export function SubscriptionsPage() {
  const {t} = useTranslation("events");
  const me = useMe();
  const [adding, setAdding] = useState(false);
  const {data, error, isPending, refetch, fetchNextPage, hasNextPage, isFetchingNextPage} =
    useInfiniteQuery(subscriptionsQuery);
  const subscriptions = data?.pages.flatMap((page) => page.data) ?? [];
  const creatable = canCall(me, "nagare.createSubscription");

  return (
    <>
      <PageHeader
        title={t("subscriptions.title")}
        subtitle={t("subscriptions.subtitle")}
        actions={creatable && <CreateSubscriptionDialog open={adding} onOpenChange={setAdding} />}
      />
      <DataTable
        label={t("subscriptions.title")}
        columns={buildSubscriptionColumns(t)}
        data={subscriptions}
        isPending={isPending}
        error={error}
        onRetry={() => void refetch()}
        getRowId={(subscription) => subscription.id}
        search={{
          placeholder: t("subscriptions.search"),
          searchText: (subscription) =>
            `${subscription.url} ${subscription.description ?? ""} ${subscription.event_types.join(" ")}`,
        }}
        filters={[
          {
            columnId: "status",
            label: t("subscriptions.status"),
            options: statuses.map((status) => ({value: status, label: t(`subscriptions.${status}`)})),
          },
        ]}
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        fetchNextPage={fetchNextPage}
        empty={
          <EmptyState
            icon={RiWebhookLine}
            title={t("subscriptions.empty")}
            description={t("subscriptions.emptyHint")}
            action={
              creatable && (
                <Button variant="outline" onClick={() => setAdding(true)}>
                  <RiAddLine data-icon="inline-start" />
                  {t("subscriptions.new")}
                </Button>
              )
            }
          />
        }
      />
    </>
  );
}

function CreateSubscriptionDialog({open, onOpenChange}: {open: boolean; onOpenChange: (open: boolean) => void}) {
  const {t} = useTranslation("events");
  const [secret, setSecret] = useState("");
  const form = useSubscriptionForm();
  const queryClient = useQueryClient();
  const create = useMutation({
    mutationFn: (values: SubscriptionValues) =>
      readData(
        nagare.POST("/nagare/v1/subscriptions", {
          body: {url: values.url, event_types: values.event_types, description: values.description || undefined},
        }),
      ),
    onSuccess: async (created) => {
      onOpenChange(false);
      form.reset();
      setSecret(created.secret);
      toast.success(t("subscriptions.added"));
      await queryClient.invalidateQueries({queryKey: ["nagare", "subscriptions"]});
    },
  });

  return (
    <>
      <FormDialog
        label={t("subscriptions.new")}
        description={t("subscriptions.newHint")}
        icon={<RiAddLine data-icon="inline-start" />}
        wide
        open={open}
        onOpenChange={(next) => {
          onOpenChange(next);
          if (!next) create.reset();
        }}
        pending={create.isPending}
        error={create.error}
        onSubmit={(event) => void form.handleSubmit((values) => create.mutate(values))(event)}
      >
        <SubscriptionFields form={form} idPrefix="subscription" />
      </FormDialog>
      <SecretReveal
        title={t("subscriptions.secretTitle")}
        hint={t("subscriptions.secretOnce")}
        secret={secret}
        onClose={() => setSecret("")}
      />
    </>
  );
}
