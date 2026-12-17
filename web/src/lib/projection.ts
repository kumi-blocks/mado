import type {InfiniteData, QueryClient, QueryKey} from "@tanstack/react-query";
import {isApiError} from "@/api/problem";

const settleMs = 2_000;
const projectingRetries = 10;

interface ListPage {
  data: unknown[];
}

// showCreated puts what a POST answered in the list and in its own query at once, and reads the list again a moment
// later: Kura's queries read a projection that catches up asynchronously (ADR 24, section 13.3).
export function showCreated(client: QueryClient, listKey: QueryKey, item: unknown, itemKey?: QueryKey) {
  client.setQueryData<InfiniteData<ListPage>>(listKey, (old) => {
    if (!old || old.pages.length === 0) return old;
    const [first, ...rest] = old.pages;
    return {...old, pages: [{...first, data: [item, ...first.data]}, ...rest]};
  });
  if (itemKey) client.setQueryData(itemKey, item);
  setTimeout(() => void client.invalidateQueries({queryKey: listKey, exact: true}), settleMs);
}

// retryWhileProjecting asks again while a resource just created is not in the projection yet.
export function retryWhileProjecting(count: number, error: Error): boolean {
  if (isApiError(error)) return error.status === 404 && count < projectingRetries;
  return count < 2;
}

export const projectingRetryDelay = 500;
