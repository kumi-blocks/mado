import {CopyButton} from "@/components/CopyField";

// CommandBlock is a shell command to copy; a long one breaks at its own lines.
export function CommandBlock({command, label}: {command: string; label: string}) {
  return (
    <div className="flex min-w-0 items-start gap-2 rounded-lg border bg-muted/40 py-2 pr-1.5 pl-3">
      <pre className="min-w-0 flex-1 overflow-x-auto font-mono text-xs leading-6 text-foreground">{command}</pre>
      <CopyButton value={command} label={label} />
    </div>
  );
}
