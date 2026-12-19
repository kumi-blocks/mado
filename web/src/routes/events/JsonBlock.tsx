import {cn} from "cn";
import {CopyButton} from "@/components/CopyField";

interface JsonBlockProps {
  title: string;
  value: unknown;
  // copyLabel names what the copy button copies, for assistive technology.
  copyLabel: string;
  className?: string;
}

// JsonBlock shows a JSON document indented in mono, with its title and a button that copies it.
export function JsonBlock({title, value, copyLabel, className}: JsonBlockProps) {
  const text = JSON.stringify(value, null, 2);
  return (
    <div className={cn("flex min-w-0 flex-col overflow-hidden rounded-lg border bg-muted/40", className)}>
      <div className="flex items-center justify-between gap-2 border-b bg-muted/60 py-1 pr-1.5 pl-3">
        <span className="font-mono text-xs text-muted-foreground">{title}</span>
        <CopyButton value={text} label={copyLabel} />
      </div>
      <pre className="max-h-96 overflow-auto p-3 font-mono text-xs leading-5 text-foreground">{text}</pre>
    </div>
  );
}
