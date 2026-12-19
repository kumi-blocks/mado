import {useState} from "react";
import {useInfiniteQuery, useMutation, useQueryClient} from "@tanstack/react-query";
import {Link} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiAddLine, RiWebhookLine} from "@remixicon/react";
import {toast} from "sonner";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {DataTable} from "@/components/data/DataTable";
import {EmptyState} from "@/components/data/EmptyState";
import {StatusBadge, type Tone} from "@/components/data/StatusBadge";
import {PageHeader} from "@/components/layout/PageHeader";
import {Field, formatDate} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {SecretReveal} from "@/components/SecretReveal";
import {nagare} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {EventTypePicker} from "./EventTypePicker";
import {type Subscription, subscriptionsQuery} from "./queries";

const statusTones: Record<Subscription["status"], Tone> = {active: "success", paused: "neutral", disabled: "danger"};
const statuses: Subscription["status"][] = ["active", "paused", "disabled"];
const shownTypes = 2;

// SubscriptionStatus shows a webhook's state as a word with a dot.
export function SubscriptionStatus({subscription}: {subscription: Subscription}) {
  const {t} = useTranslation("events");
  return <StatusBadge tone={statusTones[subscription.status]}>{t(`subscriptions.${subscription.status}`)}</StatusBadge>;
}

// EventTypeList shows the event types of a webhook in mono, the first few and how many more.
export function EventTypeList({types, limit}: {types: string[]; limit?: number}) {
  const {t} = useTranslation("events");
  const shown = limit === undefined ? types : types.slice(0, limit);
  return (
    <span className="flex flex-wrap items-center gap-1">
      {shown.map((type) => (
        <code key={type} className="rounded-sm bg-muted px-1.5 py-0.5 font-mono text-xs">
          {type}
        </code>
      ))}
      {types.length > shown.length && (
        <span className="text-xs text-muted-foreground" title={types.slice(shown.length).join(", ")}>
          {t("subscriptions.moreTypes", {count: types.length - shown.length})}
        </span>
      )}
    </span>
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
        <span className="grid max-w-md">
          <Link
            to="/events/subscriptions/$subscriptionId"
            params={{subscriptionId: row.original.id}}
            className="truncate font-medium text-primary hover:underline"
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
      cell: ({row}) => <span className="text-muted-foreground">{formatDate(row.original.created_at)}</span>,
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
                  <RiAddLine />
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

// isHttpsURL answers whether Nagare accepts the address: it delivers only over HTTPS.
export function isHttpsURL(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function CreateSubscriptionDialog({open, onOpenChange}: {open: boolean; onOpenChange: (open: boolean) => void}) {
  const {t} = useTranslation("events");
  const [url, setURL] = useState("");
  const [description, setDescription] = useState("");
  const [types, setTypes] = useState<string[]>([]);
  const [checked, setChecked] = useState(false);
  const [secret, setSecret] = useState("");
  const queryClient = useQueryClient();
  const create = useMutation({
    mutationFn: () =>
      readData(
        nagare.POST("/nagare/v1/subscriptions", {
          body: {url: url.trim(), event_types: types, description: description.trim() || undefined},
        }),
      ),
    onSuccess: async (created) => {
      onOpenChange(false);
      setURL("");
      setDescription("");
      setTypes([]);
      setChecked(false);
      setSecret(created.secret);
      toast.success(t("subscriptions.added"));
      await queryClient.invalidateQueries({queryKey: ["nagare", "subscriptions"]});
    },
  });
  const urlError = checked && !isHttpsURL(url.trim()) ? t("subscriptions.urlError") : undefined;
  const typesError = checked && types.length === 0 ? t("subscriptions.pickTypes") : undefined;

  return (
    <>
      <FormDialog
        label={t("subscriptions.new")}
        open={open}
        onOpenChange={(next) => {
          onOpenChange(next);
          if (!next) create.reset();
        }}
        pending={create.isPending}
        error={create.error}
        onSubmit={(event) => {
          event.preventDefault();
          setChecked(true);
          if (isHttpsURL(url.trim()) && types.length > 0) create.mutate();
        }}
      >
        <Field id="subscription-url" label={t("subscriptions.url")} hint={t("subscriptions.urlHelp")} error={urlError}>
          <Input
            id="subscription-url"
            type="url"
            autoComplete="off"
            className="font-mono"
            placeholder={t("subscriptions.urlPlaceholder")}
            aria-invalid={urlError !== undefined}
            value={url}
            onChange={(event) => setURL(event.target.value)}
          />
        </Field>
        <Field
          id="subscription-description"
          label={t("subscriptions.description")}
          optional={t("form.optional")}
          hint={t("subscriptions.descriptionHelp")}
        >
          <Input
            id="subscription-description"
            autoComplete="off"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Field>
        <Field
          id="subscription-types"
          label={t("subscriptions.eventTypes")}
          hint={t("subscriptions.eventTypesHelp")}
          error={typesError}
        >
          <EventTypePicker
            id="subscription-types"
            label={t("subscriptions.eventTypes")}
            value={types}
            onChange={setTypes}
            invalid={typesError !== undefined}
          />
        </Field>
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
