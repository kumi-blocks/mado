import {useNavigate, useSearch} from "@tanstack/react-router";
import {isSettingsSection, type SettingsSectionKey} from "@/lib/nav";

// The Settings dialog lives in the URL as ?settings=<section>, on any page, so a link, a reload and the sign-in a
// step-up asks for all come back to it (DESIGN.md, shell and navigation).

export function useSettingsSection(): SettingsSectionKey | undefined {
  const search: {settings?: unknown} = useSearch({strict: false});
  return isSettingsSection(search.settings) ? search.settings : undefined;
}

export function useOpenSettings() {
  const navigate = useNavigate();
  return (section: SettingsSectionKey | undefined) =>
    void navigate({
      to: ".",
      search: (current: Record<string, unknown>) => {
        const {settings: _closed, ...rest} = current;
        return section ? {...rest, settings: section} : rest;
      },
      replace: section !== undefined && isSettingsSection(new URLSearchParams(window.location.search).get("settings")),
    });
}
