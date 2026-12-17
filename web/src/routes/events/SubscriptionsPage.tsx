import {useState} from "react";
import {useInfiniteQuery, useMutation, useQueryClient} from "@tanstack/react-query";
import {Link, useParams} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {toast} from "sonner";
import {Badge} from "@/components/ui/badge";
import {Input} from "@/components/ui/input";
import {Skeleton} from "@/components/ui/skeleton";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {PageHeader} from "@/components/layout/Shell";
import {Field, formatDate} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {EmptyRow, LoadMore} from "@/components/LoadMore";
import {notifyProblem, ProblemAlert} from "@/components/ProblemAlert";
import {SecretReveal} from "@/components/SecretReveal";
import {nagare} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {EventTypePicker} from "./EventTypePicker";
import {type Subscription, subscriptionsQuery} from "./queries";

export function SubscriptionStatus({subscription}: {subscription: Subscription}) {
  const {t} = useTranslation("events");
  const variant = {active: "secondary", paused: "outline", disabled: "destructive"} as const;
  return <Badge variant={variant[subscription.status]}>{t(`subscriptions.${subscription.status}`)}</Badge>;
}

export function SubscriptionsPage() {
  const {t} = useTranslation("events");
  const me = useMe();
  const {tenant} = useParams({from: "/t/$tenant"});
  const {data, error, isPending, fetchNextPage, hasNextPage, isFetchingNextPage} = useInfiniteQuery(subscriptionsQuery);
  const subscriptions = data?.pages.flatMap((page) => page.data) ?? [];

  return (
    <>
      <PageHeader
        title={t("subscriptions.title")}
        subtitle={t("subscriptions.subtitle")}
        actions={canCall(me, "nagare.createSubscription") ? <CreateSubscriptionDialog /> : undefined}
      />
      {error && <ProblemAlert error={error} />}
      {isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("subscriptions.url")}</TableHead>
              <TableHead>{t("subscriptions.eventTypes")}</TableHead>
              <TableHead>{t("subscriptions.status")}</TableHead>
              <TableHead>{t("subscriptions.createdAt")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {subscriptions.map((subscription) => (
              <TableRow key={subscription.id}>
                <TableCell>
                  <Link
                    to="/t/$tenant/events/subscriptions/$subscriptionId"
                    params={{tenant, subscriptionId: subscription.id}}
                    className="font-medium hover:underline"
                  >
                    {subscription.url}
                  </Link>
                  {subscription.description && (
                    <span className="block text-xs text-muted-foreground">{subscription.description}</span>
                  )}
                </TableCell>
                <TableCell className="text-xs">{subscription.event_types.join(", ")}</TableCell>
                <TableCell>
                  <SubscriptionStatus subscription={subscription} />
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">{formatDate(subscription.created_at)}</TableCell>
              </TableRow>
            ))}
            {subscriptions.length === 0 && <EmptyRow columns={4} />}
          </TableBody>
        </Table>
      )}
      <LoadMore hasMore={hasNextPage} pending={isFetchingNextPage} onLoad={() => void fetchNextPage()} />
    </>
  );
}

function isHttpsURL(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function CreateSubscriptionDialog() {
  const {t} = useTranslation("events");
  const {t: tc} = useTranslation();
  const [open, setOpen] = useState(false);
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
      setOpen(false);
      setURL("");
      setDescription("");
      setTypes([]);
      setChecked(false);
      setSecret(created.secret);
      await queryClient.invalidateQueries({queryKey: ["nagare", "subscriptions"]});
    },
    onError: (error) => notifyProblem(error, tc),
  });
  const urlError = checked && !isHttpsURL(url.trim()) ? t("subscriptions.urlHint") : undefined;
  const typesError = checked && types.length === 0 ? t("subscriptions.pickTypes") : undefined;

  return (
    <>
      <FormDialog
        label={t("subscriptions.new")}
        open={open}
        onOpenChange={setOpen}
        pending={create.isPending}
        onSubmit={(event) => {
          event.preventDefault();
          setChecked(true);
          if (isHttpsURL(url.trim()) && types.length > 0) create.mutate();
        }}
      >
        <Field id="subscription-url" label={t("subscriptions.url")} error={urlError}>
          <Input
            id="subscription-url"
            type="url"
            placeholder="https://"
            value={url}
            onChange={(event) => setURL(event.target.value)}
          />
        </Field>
        <Field id="subscription-description" label={t("subscriptions.description")}>
          <Input
            id="subscription-description"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Field>
        <Field id="subscription-types" label={t("subscriptions.eventTypes")} error={typesError}>
          <EventTypePicker value={types} onChange={setTypes} />
        </Field>
      </FormDialog>
      <SecretReveal
        title={t("subscriptions.secretTitle")}
        hint={t("subscriptions.secretOnce")}
        secret={secret}
        onClose={() => {
          setSecret("");
          toast.success(t("subscriptions.saved"));
        }}
      />
    </>
  );
}
