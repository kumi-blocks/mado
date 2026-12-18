import {useState} from "react";

// useIdempotencyKey keeps one key for one form: a retry of the same submission reaches Kura with the same key and is
// not posted twice, also after the sign-in a step-up asks for. renew starts a new key once the submission succeeded.
export function useIdempotencyKey(initial?: string): [string, () => void] {
  const [key, setKey] = useState(() => initial ?? crypto.randomUUID());
  return [key, () => setKey(crypto.randomUUID())];
}
