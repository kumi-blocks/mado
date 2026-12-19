import {Separator} from "@/components/ui/separator";

// SettingsHeading opens a settings section: its name and what it holds.
export function SettingsHeading({title, description}: {title: string; description?: string}) {
  return (
    <div className="mb-6 flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg leading-7 font-semibold tracking-tight">{title}</h2>
        {description && <p className="max-w-[70ch] text-sm text-muted-foreground">{description}</p>}
      </div>
      <Separator />
    </div>
  );
}
