// SettingsHeading opens a settings section: its name and what it holds.
export function SettingsHeading({title, description}: {title: string; description?: string}) {
  return (
    <div className="mb-6 border-b pb-4">
      <h2 className="text-lg leading-7 font-semibold">{title}</h2>
      {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
    </div>
  );
}
