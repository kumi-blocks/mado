import {useEffect, useRef, useState} from "react";
import type {ZodType} from "zod";

// A form in progress survives the sign-in MADO-0001 asks for: before the browser leaves, every mounted form writes
// its draft to sessionStorage under the page it is on, and the same form on the same page takes it back once after
// the sign-in (ADR 24, section 2; ADR 30, point 1). The tab keeps it, never the server. A draft belongs to the person
// and the organization of the session that typed it, lives a few minutes, never holds a secret and is never sent by
// itself: the person confirms the form again (ADR 40).

const prefix = "mado.draft.";
const lifetime = 15 * 60_000;
const secretField = /password|passcode|secret|token|credential|private_?key|api_?key/i;

interface StoredDraft {
  owner: string;
  expiresAt: number;
  value: unknown;
}

const providers = new Map<string, () => unknown>();

let owner = "";

function buildKey(path: string, key: string): string {
  return `${prefix}${path}|${key}`;
}

function isStoredDraft(value: unknown): value is StoredDraft {
  return (
    typeof value === "object" &&
    value !== null &&
    "owner" in value &&
    typeof value.owner === "string" &&
    "expiresAt" in value &&
    typeof value.expiresAt === "number" &&
    "value" in value
  );
}

// readStored answers a draft still within its lifetime, whoever it belongs to.
function readStored(storageKey: string): StoredDraft | undefined {
  try {
    const stored: unknown = JSON.parse(window.sessionStorage.getItem(storageKey) ?? "null");
    return isStoredDraft(stored) && stored.expiresAt > Date.now() ? stored : undefined;
  } catch {
    return undefined;
  }
}

function dropDrafts(isDropped: (draft: StoredDraft | undefined) => boolean) {
  for (const storageKey of Object.keys(window.sessionStorage)) {
    if (storageKey.startsWith(prefix) && isDropped(readStored(storageKey))) {
      window.sessionStorage.removeItem(storageKey);
    }
  }
}

export function clearDrafts() {
  dropDrafts(() => true);
}

export function dropExpiredDrafts() {
  dropDrafts((draft) => draft === undefined);
}

// setDraftOwner says who is signed in, from /bff/me, and drops at once what anyone else left in the tab.
export function setDraftOwner(tenantId: string, subject: string) {
  owner = `${tenantId}|${subject}`;
  dropDrafts((draft) => draft?.owner !== owner);
}

function dropSecrets(name: string, value: unknown): unknown {
  return secretField.test(name) ? undefined : value;
}

// saveDrafts keeps the drafts of the forms open on path, before the browser goes to sign in again.
export function saveDrafts(path: string) {
  if (owner === "") return;
  for (const [key, read] of providers) {
    const value = read();
    if (value === undefined) continue;
    const draft: StoredDraft = {owner, expiresAt: Date.now() + lifetime, value};
    try {
      window.sessionStorage.setItem(buildKey(path, key), JSON.stringify(draft, dropSecrets));
    } catch {
      // A draft that cannot be kept is lost, as it would be without this.
    }
  }
}

// takeDraft answers the draft the person signed in now kept for the form on path, once; the form checks its shape.
export function takeDraft(path: string, key: string): unknown {
  const storageKey = buildKey(path, key);
  const draft = readStored(storageKey);
  window.sessionStorage.removeItem(storageKey);
  return draft?.owner === owner ? draft.value : undefined;
}

function readPath(): string {
  return window.location.pathname + window.location.search;
}

// matchDraft builds the check of a draft from the shape its form has today.
export function matchDraft<T>(schema: ZodType<T>) {
  return (value: unknown): value is T => schema.safeParse(value).success;
}

// useRestoredDraft answers, once, the draft the form left before the last sign-in, if any.
export function useRestoredDraft<T>(key: string, isDraft: (value: unknown) => value is T): T | undefined {
  const [restored] = useState(() => {
    const value = takeDraft(readPath(), key);
    return isDraft(value) ? value : undefined;
  });
  return restored;
}

// useKeepDraft offers the form's current values to saveDrafts while it is mounted; undefined, as of a closed dialog,
// keeps nothing.
export function useKeepDraft(key: string, value: unknown) {
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  }, [value]);
  useEffect(() => {
    providers.set(key, () => latest.current);
    return () => {
      providers.delete(key);
    };
  }, [key]);
}
