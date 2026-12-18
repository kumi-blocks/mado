import {useEffect, useRef, useState} from "react";

// A form in progress survives the sign-in MADO-0001 asks for: before the browser leaves, every mounted form writes
// its draft to sessionStorage under the page it is on, and the same form on the same page takes it back once after
// the sign-in (ADR 24, section 2; ADR 30, point 1). The tab keeps it, never the server.

const prefix = "mado.draft.";

const providers = new Map<string, () => unknown>();

function buildKey(path: string, key: string): string {
  return `${prefix}${path}|${key}`;
}

// saveDrafts keeps the drafts of the forms open on path, before the browser goes to sign in again.
export function saveDrafts(path: string) {
  for (const [key, read] of providers) {
    try {
      window.sessionStorage.setItem(buildKey(path, key), JSON.stringify(read()));
    } catch {
      // A draft that cannot be kept is lost, as it would be without this.
    }
  }
}

// takeDraft answers the draft kept for the form on path, once; the form checks its shape.
export function takeDraft(path: string, key: string): unknown {
  const stored = window.sessionStorage.getItem(buildKey(path, key));
  if (stored === null) return undefined;
  window.sessionStorage.removeItem(buildKey(path, key));
  try {
    return JSON.parse(stored) as unknown;
  } catch {
    return undefined;
  }
}

function readPath(): string {
  return window.location.pathname + window.location.search;
}

// useRestoredDraft answers, once, the draft the form left before the last sign-in, if any.
export function useRestoredDraft<T>(key: string, isDraft: (value: unknown) => value is T): T | undefined {
  const [restored] = useState(() => {
    const value = takeDraft(readPath(), key);
    return isDraft(value) ? value : undefined;
  });
  return restored;
}

// useKeepDraft offers the form's current values to saveDrafts while it is mounted.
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
