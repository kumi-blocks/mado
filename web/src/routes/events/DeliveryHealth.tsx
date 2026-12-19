import type {ReactNode} from "react";
import {useInfiniteQuery} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {Card, CardDescription, CardFooter, CardHeader, CardTitle} from "@/components/ui/card";
import {Progress} from "@/components/ui/progress";
import {Skeleton} from "@/components/ui/skeleton";
import {DateTime} from "@/components/data/DateTime";
import {type Delivery, deliveriesQuery} from "./queries";

const recentWindow = 10;

export interface Health {
  total: number;
  delivered: number;
  pending: number;
  dead: number;
  // rate is the share of finished deliveries that reached the endpoint, from 0 to 100, or undefined before any finished.
  rate: number | undefined;
  lastDelivered: string | undefined;
  failing: boolean;
}

function hasFailedAttempt(delivery: Delivery): boolean {
  return (
    delivery.status !== "delivered" &&
    (delivery.last_error !== undefined || (delivery.last_response_status ?? 0) >= 300)
  );
}

// measureHealth answers how a webhook is doing from its loaded deliveries: it is failing when one of the most
// recent ones did not reach the endpoint.
export function measureHealth(deliveries: Delivery[]): Health {
  const count = (status: Delivery["status"]) => deliveries.filter((delivery) => delivery.status === status).length;
  const delivered = count("delivered");
  const dead = count("dead");
  const finished = delivered + dead;
  const recent = deliveries.toSorted((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, recentWindow);
  const lastDelivered = deliveries
    .map((delivery) => delivery.delivered_at)
    .filter((at): at is string => at !== undefined)
    .toSorted()
    .at(-1);
  return {
    total: deliveries.length,
    delivered,
    pending: count("pending"),
    dead,
    rate: finished === 0 ? undefined : Math.round((delivered / finished) * 1000) / 10,
    lastDelivered,
    failing: recent.some((delivery) => delivery.status === "dead" || hasFailedAttempt(delivery)),
  };
}

// useDeliveryHealth reads the health of a webhook from the first page of its deliveries, the one its table loads.
export function useDeliveryHealth(subscriptionId: string, enabled: boolean) {
  const query = useInfiniteQuery({...deliveriesQuery(subscriptionId, ""), enabled});
  const deliveries = query.data?.pages.flatMap((page) => page.data) ?? [];
  return {isPending: query.isPending, health: query.data ? measureHealth(deliveries) : undefined};
}

function Stat({label, children, footer}: {label: string; children: ReactNode; footer?: ReactNode}) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-2xl font-semibold tabular-nums">{children}</CardTitle>
      </CardHeader>
      {footer && <CardFooter className="text-xs text-muted-foreground">{footer}</CardFooter>}
    </Card>
  );
}

// DeliveryHealth shows a webhook's delivery figures in a row of cards: success rate, last delivery, pending and dead.
export function DeliveryHealth({health, isPending}: {health: Health | undefined; isPending: boolean}) {
  const {t} = useTranslation("events");
  if (isPending || !health) {
    return (
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({length: 4}, (_card, i) => (
          <Skeleton key={i} className="h-28 rounded-xl" />
        ))}
      </div>
    );
  }
  return (
    <section aria-label={t("health.title")} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Stat
        label={t("health.rate")}
        footer={
          <div className="flex w-full flex-col gap-2">
            <Progress value={health.rate ?? 0} aria-label={t("health.rate")} />
            {t("health.window", {count: health.total})}
          </div>
        }
      >
        {health.rate === undefined ? "—" : `${health.rate}%`}
      </Stat>
      <Stat label={t("health.lastDelivered")} footer={t("health.lastDeliveredHint")}>
        {health.lastDelivered ? <DateTime value={health.lastDelivered} format="relative" /> : "—"}
      </Stat>
      <Stat label={t("health.pending")} footer={t("health.pendingHint")}>
        {health.pending}
      </Stat>
      <Stat label={t("health.dead")} footer={t("health.deadHint")}>
        <span className={health.dead > 0 ? "text-destructive" : undefined}>{health.dead}</span>
      </Stat>
    </section>
  );
}
