export type SiteTheme = "system" | "light" | "dark";

const storageKey = "brothers-gym-theme";
const changeEvent = "brothers-gym-theme";

// Restore a saved override before the browser paints. CSS handles System mode.
export const siteThemeScript = `try {
  const theme = localStorage.getItem("${storageKey}");
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
} catch {}`;

function applyTheme(theme: SiteTheme) {
  if (theme === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

export function getSiteTheme(): SiteTheme {
  const theme = document.documentElement.dataset.theme;
  return theme === "light" || theme === "dark" ? theme : "system";
}

export function setSiteTheme(theme: SiteTheme) {
  applyTheme(theme);
  try {
    if (theme === "system") localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, theme);
  } catch {
    // The setting still works in this tab when browser storage is unavailable.
  }
  window.dispatchEvent(new Event(changeEvent));
}

export function subscribeToSiteTheme(onChange: () => void) {
  function syncStorage(event: StorageEvent) {
    if (event.key !== storageKey && event.key !== null) return;
    const theme = event.newValue;
    applyTheme(theme === "light" || theme === "dark" ? theme : "system");
    onChange();
  }

  window.addEventListener(changeEvent, onChange);
  window.addEventListener("storage", syncStorage);
  return () => {
    window.removeEventListener(changeEvent, onChange);
    window.removeEventListener("storage", syncStorage);
  };
}
