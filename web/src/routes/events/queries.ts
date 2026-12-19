import {infiniteQueryOptions, queryOptions} from "@tanstack/react-query";
import {nagare} from "@/api/client";
import {readData} from "@/api/problem";
import type {components} from "@/api/schema/nagare";

export type Subscription = components["schemas"]["Subscription"];
export type Delivery = components["schemas"]["Delivery"];
export type StreamEvent = components["schemas"]["StreamEvent"];
export type DeliveryStatus = Delivery["status"];

const pageSize = 50;

function readCursor(cursor: string): string | undefined {
  return cursor || undefined;
}

export const subscriptionsQuery = infiniteQueryOptions({
  queryKey: ["nagare", "subscriptions"],
  queryFn: ({pageParam}) =>
    readData(
      nagare.GET("/nagare/v1/subscriptions", {params: {query: {limit: pageSize, cursor: readCursor(pageParam)}}}),
    ),
  initialPageParam: "",
  getNextPageParam: (last) => (last.page.has_more ? last.page.next_cursor : undefined),
});

export function subscriptionQuery(subscriptionId: string) {
  return queryOptions({
    queryKey: ["nagare", "subscriptions", subscriptionId],
    queryFn: () =>
      readData(
        nagare.GET("/nagare/v1/subscriptions/{subscription_id}", {params: {path: {subscription_id: subscriptionId}}}),
      ),
  });
}

export function deliveriesQuery(subscriptionId: string, status: DeliveryStatus | "") {
  return infiniteQueryOptions({
    queryKey: ["nagare", "deliveries", subscriptionId, status],
    queryFn: ({pageParam}) =>
      readData(
        nagare.GET("/nagare/v1/subscriptions/{subscription_id}/deliveries", {
          params: {
            path: {subscription_id: subscriptionId},
            query: {status: status || undefined, limit: pageSize, cursor: readCursor(pageParam)},
          },
        }),
      ),
    initialPageParam: "",
    getNextPageParam: (last) => (last.page.has_more ? last.page.next_cursor : undefined),
  });
}

export const eventTypesQuery = queryOptions({
  queryKey: ["nagare", "event-types"],
  queryFn: () => readData(nagare.GET("/nagare/v1/event-types")),
  staleTime: 10 * 60_000,
});

export function eventsQuery(type: string) {
  return infiniteQueryOptions({
    queryKey: ["nagare", "events", type],
    queryFn: ({pageParam}) =>
      readData(
        nagare.GET("/nagare/v1/events", {
          params: {query: {types: type ? [type] : undefined, limit: pageSize, cursor: readCursor(pageParam)}},
        }),
      ),
    initialPageParam: "",
    getNextPageParam: (last) => (last.has_more ? last.next_cursor : undefined),
  });
}

export type DeliveryAttempt = components["schemas"]["DeliveryAttempt"];

export function deliveryQuery(subscriptionId: string, deliveryId: string) {
  return queryOptions({
    queryKey: ["nagare", "deliveries", subscriptionId, "detail", deliveryId],
    queryFn: () =>
      readData(
        nagare.GET("/nagare/v1/subscriptions/{subscription_id}/deliveries/{delivery_id}", {
          params: {path: {subscription_id: subscriptionId, delivery_id: deliveryId}},
        }),
      ),
  });
}

export function eventQuery(eventId: string) {
  return queryOptions({
    queryKey: ["nagare", "event", eventId],
    queryFn: () => readData(nagare.GET("/nagare/v1/events/{event_id}", {params: {path: {event_id: eventId}}})),
    staleTime: 10 * 60_000,
  });
}
