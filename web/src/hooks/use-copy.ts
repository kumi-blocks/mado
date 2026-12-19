import {useCallback, useEffect, useRef, useState} from "react";

// useCopy copies text to the clipboard and answers whether the last copy happened in the past moment.
export function useCopy(resetAfterMs = 1500): {copied: boolean; copy: (text: string) => void} {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = useCallback(
    (text: string) => {
      void navigator.clipboard.writeText(text).then(() => {
        setCopied(true);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setCopied(false), resetAfterMs);
      });
    },
    [resetAfterMs],
  );

  return {copied, copy};
}
