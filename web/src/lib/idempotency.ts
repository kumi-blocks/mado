import {useState} from "react";

// useIdempotencyKey keeps one key for one form: a retry of the same submission reaches Kura with the same key and is
// not posted twice. renew starts a new key once the submission succeeded.
export function useIdempotencyKey(): [string, () => void] {
  const [key, setKey] = useState(() => crypto.randomUUID());
  return [key, () => setKey(crypto.randomUUID())];
}
