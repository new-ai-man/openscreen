import { useCallback, useEffect, useState } from "react";
export type Theme = "light" | "dark";
/** `system` follows the operating system's light/dark appearance. */
export type ThemePreference = Theme | "system";
const STORAGE_KEY = "openscreen-theme";
const DARK_MEDIA_QUERY = "(prefers-color-scheme: dark)";
function readStoredPreference(): ThemePreference {
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		return raw === "dark" || raw === "system" ? raw : "light";
	} catch {
		return "light";
	}
}
function readSystemTheme(): Theme {
	if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "light";
	return window.matchMedia(DARK_MEDIA_QUERY).matches ? "dark" : "light";
}
function normalizePreference(raw: string | null): ThemePreference {
	return raw === "dark" || raw === "system" ? raw : "light";
}
function applyTheme(theme: Theme) {
	if (theme === "dark") {
		document.documentElement.setAttribute("data-theme", "dark");
	} else {
		document.documentElement.removeAttribute("data-theme");
	}
	// Keep the legacy shadcn/Tailwind `.dark` class (index.css's `--accent`/
	// `--border`/`--muted` HSL-triplet tokens) in sync with the ai-edition
	// `data-theme` attribute — these are two separate token systems that
	// happen to share property names, so leaving `.dark` stuck on regardless
	// of the real theme silently overrides design-tokens.css's light values.
	document.documentElement.classList.toggle("dark", theme === "dark");
	// Repaint the native Windows/Linux window controls in the new theme, so the
	// titlebar reads as one continuous surface with the app. Reading the tokens
	// back keeps the palette in design-tokens.css only. No-op elsewhere.
	const css = getComputedStyle(document.documentElement);
	window.electronAPI?.setTitleBarOverlay?.(
		css.getPropertyValue("--bg").trim(),
		css.getPropertyValue("--muted").trim(),
	);
}
export function useTheme(): {
	/** Effective theme currently painted (resolved from `preference`). */
	theme: Theme;
	preference: ThemePreference;
	toggle: () => void;
	setTheme: (t: ThemePreference) => void;
} {
	const [preference, setPreferenceState] = useState<ThemePreference>(readStoredPreference);
	const [systemTheme, setSystemTheme] = useState<Theme>(readSystemTheme);
	const theme = preference === "system" ? systemTheme : preference;
	// Follow live OS appearance changes while in system mode. Chromium's
	// prefers-color-scheme query mirrors Electron's nativeTheme, so no IPC round
	// trip is needed and every window updates itself.
	useEffect(() => {
		if (typeof window.matchMedia !== "function") return;
		const media = window.matchMedia(DARK_MEDIA_QUERY);
		const sync = () => setSystemTheme(media.matches ? "dark" : "light");
		sync();
		media.addEventListener("change", sync);
		return () => media.removeEventListener("change", sync);
	}, []);
	useEffect(() => {
		applyTheme(theme);
	}, [theme]);
	useEffect(() => {
		try {
			localStorage.setItem(STORAGE_KEY, preference);
		} catch {
			// ponytail: storage may be unavailable in private browsing
		}
	}, [preference]);
	// Every window has its own renderer and useTheme state. Follow the preference
	// when another window (Home, System Settings, Editor) changes it, instead of
	// keeping an already-open window on the old theme.
	useEffect(() => {
		const onStorage = (event: StorageEvent) => {
			if (event.key !== STORAGE_KEY) return;
			setPreferenceState(normalizePreference(event.newValue));
		};
		window.addEventListener("storage", onStorage);
		return () => window.removeEventListener("storage", onStorage);
	}, []);
	const toggle = useCallback(() => {
		setPreferenceState((prev) =>
			prev === "light" ? "dark" : prev === "dark" ? "system" : "light",
		);
	}, []);
	const setTheme = useCallback((t: ThemePreference) => {
		setPreferenceState(t);
	}, []);
	return { theme, preference, toggle, setTheme };
}
