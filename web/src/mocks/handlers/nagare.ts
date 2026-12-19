import type {HttpHandler} from "msw";
import {
  type Delivery,
  deliveryStore,
  eventStore,
  eventTypes,
  matchesFilter,
  matchesFilters,
  type StoredDelivery,
  type Subscription,
  subscriptionStore,
  summarizeDelivery,
} from "../data/nagare";
import {nagareHttp} from "../http";
import {makeId} from "../seed";

const titles: Record<string, string> = {
  "KUMI-0005": "Not found",
  "NAGARE-0001": "Invalid webhook URL",
  "NAGARE-0002": "Unknown event type",
  "NAGARE-0003": "Subscription limit reached",
  "NAGARE-0004": "Delivery not retryable",
  "NAGARE-0005": "Cursor expired",
  "NAGARE-0006": "Subscription disabled",
  "NAGARE-0007": "Event type not subscribed",
};

const subscriptionLimit = 15;

function buildProblem<Code extends string>(status: number, code: Code, detail: string) {
  return {
    type: `https://kumi.dev/errors/${code}`,
    title: titles[code] ?? code,
    status,
    code,
    detail,
    trace_id: makeId(`trace:nagare:${code}:${detail}`).replaceAll("-", ""),
  };
}

function readLimit(value: string | number | null, fallback: number, max: number): number {
  const limit = Number(value ?? fallback);
  return Number.isInteger(limit) && limit > 0 ? Math.min(limit, max) : fallback;
}

function encodeCursor(offset: number): string {
  return btoa(`offset:${offset}`);
}

function decodeCursor(cursor: string | null): number {
  if (!cursor) return 0;
  try {
    const offset = Number(atob(cursor).replace("offset:", ""));
    return Number.isInteger(offset) && offset >= 0 ? offset : 0;
  } catch {
    return 0;
  }
}

function paginate<T>(items: T[], limit: number, cursor: string | null) {
  const offset = decodeCursor(cursor);
  const data = items.slice(offset, offset + limit);
  const hasMore = offset + limit < items.length;
  return {data, page: hasMore ? {has_more: true, next_cursor: encodeCursor(offset + limit)} : {has_more: false}};
}

function findSubscription(subscriptionId: string): Subscription | undefined {
  return subscriptionStore.find((subscription) => subscription.id === subscriptionId);
}

function readDeliveries(subscriptionId: string): StoredDelivery[] {
  const found = deliveryStore.get(subscriptionId);
  if (found) return found;
  const created: StoredDelivery[] = [];
  deliveryStore.set(subscriptionId, created);
  return created;
}

function isValidURL(value: string): boolean {
  try {
    const url = new URL(value);
    const port = url.port ? Number(url.port) : 443;
    return url.protocol === "https:" && !url.username && !url.password && (port === 443 || port >= 1024);
  } catch {
    return false;
  }
}

function findUnknownType(filters: readonly string[]): string | undefined {
  return filters.find((filter) => !eventTypes.some((type) => matchesFilter(type.type, filter)));
}

function generateSecret(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return `whsec_${btoa(String.fromCharCode(...bytes))}`;
}

function readSuccessStatus(subscription: Subscription): number {
  return subscription.url.includes("/ledger") ? 204 : subscription.url.includes("risk.") ? 202 : 200;
}

function sendLater(stored: StoredDelivery, subscription: Subscription) {
  setTimeout(() => {
    const attemptedAt = new Date();
    const failing = subscription.status === "disabled";
    const attempt = failing
      ? {
          number: stored.attempts.length + 1,
          attempted_at: attemptedAt.toISOString(),
          duration_ms: 14,
          error: "dial tcp: connect: connection refused",
        }
      : {
          number: stored.attempts.length + 1,
          attempted_at: attemptedAt.toISOString(),
          duration_ms: 118,
          response_status: readSuccessStatus(subscription),
        };
    stored.attempts.push(attempt);
    const base: Delivery = {...stored.delivery, status: failing ? "dead" : "delivered"};
    delete base.next_attempt_at;
    if (!failing) base.delivered_at = new Date(attemptedAt.getTime() + attempt.duration_ms).toISOString();
    stored.delivery = summarizeDelivery(base, stored.attempts);
  }, 2_500);
}

function queueDelivery(stored: StoredDelivery, subscription: Subscription): Delivery {
  const base: Delivery = {...stored.delivery, status: "pending", next_attempt_at: new Date().toISOString()};
  delete base.delivered_at;
  stored.delivery = summarizeDelivery(base, stored.attempts);
  sendLater(stored, subscription);
  return stored.delivery;
}

export const nagareHandlers: HttpHandler[] = [
  nagareHttp.get("/nagare/v1/event-types", ({response}) => response(200).json({data: eventTypes})),
  nagareHttp.get("/nagare/v1/events", ({query, response}) => {
    const types = query
      .getAll("types")
      .flatMap((value) => value.split(","))
      .filter(Boolean);
    const limit = readLimit(query.get("limit"), 100, 1_000);
    const cursor = query.get("cursor");
    let after = 0;
    if (cursor) {
      try {
        after = Number(atob(cursor).replace("seq:", ""));
      } catch {
        after = Number.NaN;
      }
      if (!Number.isInteger(after)) {
        return response(410).json(
          buildProblem(410, "NAGARE-0005", "The cursor is behind the retention; read again without one"),
        );
      }
    }
    const matching = eventStore.filter(
      (event) => event.seq > after && (types.length === 0 || matchesFilters(event.type, types)),
    );
    const data = matching.slice(0, limit);
    const last = data.at(-1);
    return response(200).json({
      data,
      has_more: matching.length > limit,
      next_cursor: btoa(`seq:${last ? last.seq : after}`),
    });
  }),
  nagareHttp.get("/nagare/v1/events/{event_id}", ({params, response}) => {
    const event = eventStore.find((item) => item.id === params.event_id);
    if (!event) return response(404).json(buildProblem(404, "KUMI-0005", `Event ${params.event_id} not found`));
    return response(200).json(event);
  }),
  nagareHttp.post("/nagare/v1/events/{event_id}/redeliver", async ({params, request, response}) => {
    const event = eventStore.find((item) => item.id === params.event_id);
    if (!event) return response(404).json(buildProblem(404, "KUMI-0005", `Event ${params.event_id} not found`));
    const body = await request.json();
    const subscription = findSubscription(body.subscription_id);
    if (!subscription) {
      return response(404).json(buildProblem(404, "KUMI-0005", `Subscription ${body.subscription_id} not found`));
    }
    if (subscription.status === "disabled") {
      return response(409).json(
        buildProblem(409, "NAGARE-0006", "The subscription is disabled: set it active before redelivering"),
      );
    }
    if (!matchesFilters(event.type, subscription.event_types)) {
      return response(422).json(buildProblem(422, "NAGARE-0007", `The subscription does not receive ${event.type}`));
    }
    const now = new Date().toISOString();
    const stored: StoredDelivery = {
      delivery: {
        id: makeId(`delivery:redeliver:${event.id}:${now}`),
        subscription_id: subscription.id,
        event_id: event.id,
        event_type: event.type,
        status: "pending",
        attempts: 0,
        created_at: now,
        next_attempt_at: now,
      },
      attempts: [],
    };
    readDeliveries(subscription.id).unshift(stored);
    sendLater(stored, subscription);
    return response(202).json(stored.delivery);
  }),
  nagareHttp.get("/nagare/v1/subscriptions", ({query, response}) => {
    const limit = readLimit(query.get("limit"), 50, 100);
    const sorted = subscriptionStore.toSorted((a, b) => b.created_at.localeCompare(a.created_at));
    return response(200).json(paginate(sorted, limit, query.get("cursor")));
  }),
  nagareHttp.post("/nagare/v1/subscriptions", async ({request, response}) => {
    const body = await request.json();
    if (!isValidURL(body.url)) {
      return response(422).json(
        buildProblem(422, "NAGARE-0001", "Use an https URL on port 443 or 1024-65535, without user info"),
      );
    }
    const unknown = findUnknownType(body.event_types);
    if (body.event_types.length === 0 || unknown !== undefined) {
      return response(422).json(
        buildProblem(422, "NAGARE-0002", `No product sends ${unknown ?? "an empty list of event types"}`),
      );
    }
    if (subscriptionStore.length >= subscriptionLimit) {
      return response(422).json(
        buildProblem(422, "NAGARE-0003", `The contract allows ${subscriptionLimit} subscriptions`),
      );
    }
    const now = new Date().toISOString();
    const subscription: Subscription = {
      id: makeId(`subscription:created:${body.url}:${now}`),
      url: body.url,
      event_types: body.event_types,
      status: "active",
      created_at: now,
      updated_at: now,
      version: 1,
      ...(body.description ? {description: body.description} : {}),
    };
    subscriptionStore.push(subscription);
    deliveryStore.set(subscription.id, []);
    return response(201).json({subscription, secret: generateSecret()});
  }),
  nagareHttp.get("/nagare/v1/subscriptions/{subscription_id}", ({params, response}) => {
    const subscription = findSubscription(params.subscription_id);
    if (!subscription) {
      return response(404).json(buildProblem(404, "KUMI-0005", `Subscription ${params.subscription_id} not found`));
    }
    return response(200).json(subscription);
  }),
  nagareHttp.patch("/nagare/v1/subscriptions/{subscription_id}", async ({params, request, response}) => {
    const subscription = findSubscription(params.subscription_id);
    if (!subscription) {
      return response(404).json(buildProblem(404, "KUMI-0005", `Subscription ${params.subscription_id} not found`));
    }
    const body = await request.json();
    if (body.url !== undefined && !isValidURL(body.url)) {
      return response(422).json(
        buildProblem(422, "NAGARE-0001", "Use an https URL on port 443 or 1024-65535, without user info"),
      );
    }
    if (body.event_types !== undefined) {
      const unknown = findUnknownType(body.event_types);
      if (body.event_types.length === 0 || unknown !== undefined) {
        return response(422).json(
          buildProblem(422, "NAGARE-0002", `No product sends ${unknown ?? "an empty list of event types"}`),
        );
      }
      subscription.event_types = body.event_types;
    }
    if (body.url !== undefined) subscription.url = body.url;
    if (body.description !== undefined) subscription.description = body.description;
    if (body.status !== undefined) {
      subscription.status = body.status;
      delete subscription.disabled_at;
      delete subscription.disabled_reason;
    }
    subscription.version += 1;
    subscription.updated_at = new Date().toISOString();
    return response(200).json(subscription);
  }),
  nagareHttp.delete("/nagare/v1/subscriptions/{subscription_id}", ({params, response}) => {
    const index = subscriptionStore.findIndex((subscription) => subscription.id === params.subscription_id);
    if (index < 0) {
      return response(404).json(buildProblem(404, "KUMI-0005", `Subscription ${params.subscription_id} not found`));
    }
    subscriptionStore.splice(index, 1);
    deliveryStore.delete(params.subscription_id);
    return response(204).empty();
  }),
  nagareHttp.get("/nagare/v1/subscriptions/{subscription_id}/deliveries", ({params, query, response}) => {
    if (!findSubscription(params.subscription_id)) {
      return response(404).json(buildProblem(404, "KUMI-0005", `Subscription ${params.subscription_id} not found`));
    }
    const status = query.get("status");
    const deliveries = readDeliveries(params.subscription_id)
      .map((stored) => stored.delivery)
      .filter((delivery) => !status || delivery.status === status)
      .toSorted((a, b) => b.created_at.localeCompare(a.created_at));
    return response(200).json(paginate(deliveries, readLimit(query.get("limit"), 50, 100), query.get("cursor")));
  }),
  nagareHttp.get("/nagare/v1/subscriptions/{subscription_id}/deliveries/{delivery_id}", ({params, response}) => {
    const stored = deliveryStore.get(params.subscription_id)?.find((item) => item.delivery.id === params.delivery_id);
    if (!stored) return response(404).json(buildProblem(404, "KUMI-0005", `Delivery ${params.delivery_id} not found`));
    return response(200).json({delivery: stored.delivery, attempts: stored.attempts});
  }),
  nagareHttp.post("/nagare/v1/subscriptions/{subscription_id}/deliveries/{delivery_id}/retry", ({params, response}) => {
    const subscription = findSubscription(params.subscription_id);
    const stored = deliveryStore.get(params.subscription_id)?.find((item) => item.delivery.id === params.delivery_id);
    if (!subscription || !stored) {
      return response(404).json(buildProblem(404, "KUMI-0005", `Delivery ${params.delivery_id} not found`));
    }
    if (stored.delivery.status === "delivered") {
      return response(409).json(buildProblem(409, "NAGARE-0004", "The delivery was already delivered"));
    }
    return response(202).json(queueDelivery(stored, subscription));
  }),
  nagareHttp.post("/nagare/v1/subscriptions/{subscription_id}/recover", async ({params, request, response}) => {
    const subscription = findSubscription(params.subscription_id);
    if (!subscription) {
      return response(404).json(buildProblem(404, "KUMI-0005", `Subscription ${params.subscription_id} not found`));
    }
    if (subscription.status === "disabled") {
      return response(409).json(
        buildProblem(409, "NAGARE-0006", "The subscription is disabled: set it active before recovering"),
      );
    }
    const body = await request.json();
    const since = new Date(body.since).getTime();
    const until = body.until ? new Date(body.until).getTime() : Date.now();
    const delivered = new Set(
      readDeliveries(subscription.id)
        .filter((stored) => stored.delivery.status === "delivered")
        .map((stored) => stored.delivery.event_id),
    );
    const recovered = eventStore.filter((event) => {
      const time = new Date(event.time).getTime();
      return (
        time >= since &&
        time < until &&
        matchesFilters(event.type, subscription.event_types) &&
        !delivered.has(event.id)
      );
    });
    return response(202).json({recovered: recovered.length, has_more: false});
  }),
  nagareHttp.post("/nagare/v1/subscriptions/{subscription_id}/replays", async ({params, request, response}) => {
    const subscription = findSubscription(params.subscription_id);
    if (!subscription) {
      return response(404).json(buildProblem(404, "KUMI-0005", `Subscription ${params.subscription_id} not found`));
    }
    const body = await request.json();
    const since = new Date(body.since).getTime();
    const until = new Date(body.until).getTime();
    const dead = readDeliveries(subscription.id).filter((stored) => {
      const time = new Date(stored.delivery.created_at).getTime();
      return stored.delivery.status === "dead" && time >= since && time < until;
    });
    for (const stored of dead) queueDelivery(stored, subscription);
    return response(202).json({replayed: dead.length});
  }),
  nagareHttp.post("/nagare/v1/subscriptions/{subscription_id}/secret/rotate", async ({params, request, response}) => {
    const subscription = findSubscription(params.subscription_id);
    if (!subscription) {
      return response(404).json(buildProblem(404, "KUMI-0005", `Subscription ${params.subscription_id} not found`));
    }
    const body = await request.json();
    const overlap = body?.overlap_seconds ?? 86_400;
    subscription.version += 1;
    subscription.updated_at = new Date().toISOString();
    return response(200).json({
      secret: generateSecret(),
      ...(overlap > 0 ? {previous_secret_expires_at: new Date(Date.now() + overlap * 1_000).toISOString()} : {}),
    });
  }),
];
