import {useTranslation} from "react-i18next";

// ExtensionLimits lists how much of each resource the plan gives an extension.
export function ExtensionLimits({limits}: {limits: Record<string, number>}) {
  const {t} = useTranslation("extensions");
  return (
    <dl className="grid gap-1.5 text-sm">
      {Object.entries(limits)
        .toSorted(([a], [b]) => a.localeCompare(b))
        .map(([name, value]) => (
          <div key={name} className="flex items-baseline justify-between gap-4">
            <dt className="text-muted-foreground">{t(`limits.${name}`, {defaultValue: name.replaceAll("_", " ")})}</dt>
            <dd className="tabular-nums">{value.toLocaleString("en")}</dd>
          </div>
        ))}
    </dl>
  );
}
