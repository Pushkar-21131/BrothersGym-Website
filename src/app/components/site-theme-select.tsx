"use client";

import { useSyncExternalStore } from "react";
import { SunMoon } from "lucide-react";
import {
  defaultSiteTheme,
  getSiteTheme,
  setSiteTheme,
  subscribeToSiteTheme,
  type SiteTheme,
} from "@/lib/site-theme";

const getServerTheme = () => defaultSiteTheme;

export function useSiteTheme() {
  return useSyncExternalStore(subscribeToSiteTheme, getSiteTheme, getServerTheme);
}

export default function SiteThemeSelect() {
  const theme = useSiteTheme();

  return (
    <label className="site-theme-select" title="Color theme">
      <SunMoon size={18} aria-hidden="true" />
      <select
        aria-label="Color theme"
        value={theme}
        onChange={(event) => setSiteTheme(event.target.value as SiteTheme)}
      >
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </label>
  );
}
