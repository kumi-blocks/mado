import type {ReactNode} from "react";
import {cn} from "cn";
import {CopyButton} from "@/components/CopyField";

export interface DetailItem {
  label: string;
  value: ReactNode;
  // copy offers a copy button for a machine value, shown in mono.
  copy?: string;
  mono?: boolean;
}

// DetailList is the summary of a record: labels on the left, values on the right, IDs in mono with a copy button.
export function DetailList({items, className}: {items: DetailItem[]; className?: string}) {
  return (
    <dl
      className={cn(
        "grid grid-cols-1 gap-x-6 gap-y-1 rounded-lg border bg-card p-4 sm:grid-cols-[minmax(8rem,12rem)_1fr] sm:gap-y-3",
        className,
      )}
    >
      {items.map((item) => (
        <div key={item.label} className="contents">
          <dt className="pt-2 text-[13px] text-muted-foreground first:pt-0 sm:pt-0">{item.label}</dt>
          <dd
            className={cn(
              "flex min-w-0 items-center gap-1 text-sm",
              (item.mono || item.copy) && "font-mono text-[13px]",
            )}
          >
            <span className="min-w-0 break-all">{item.value}</span>
            {item.copy && <CopyButton value={item.copy} label={item.label} />}
          </dd>
        </div>
      ))}
    </dl>
  );
}
