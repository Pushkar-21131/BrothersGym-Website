export type SiteTheme = "system" | "light" | "dark";

export const defaultSiteTheme: SiteTheme = "dark";
const storageKey = "brothers-gym-theme";
const changeEvent = "brothers-gym-theme";

// Restore the visitor's choice before the browser paints.
export const siteThemeScript = `try {
  const theme = localStorage.getItem("${storageKey}");
  if (theme === "light" || theme === "dark" || theme === "system") document.documentElement.dataset.theme = theme;
} catch {}`;

function resolveTheme(theme: string | null | undefined): SiteTheme {
  return theme === "light" || theme === "dark" || theme === "system" ? theme : defaultSiteTheme;
}

export function getSiteTheme(): SiteTheme {
  return resolveTheme(document.documentElement.dataset.theme);
}

export function setSiteTheme(theme: SiteTheme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(storageKey, theme);
  } catch {
    // The setting still works in this tab when browser storage is unavailable.
  }
  window.dispatchEvent(new Event(changeEvent));
}

export function subscribeToSiteTheme(onChange: () => void) {
  function syncStorage(event: StorageEvent) {
    if (event.key !== storageKey && event.key !== null) return;
    document.documentElement.dataset.theme = resolveTheme(event.newValue);
    onChange();
  }

  window.addEventListener(changeEvent, onChange);
  window.addEventListener("storage", syncStorage);
  return () => {
    window.removeEventListener(changeEvent, onChange);
    window.removeEventListener("storage", syncStorage);
  };
}
