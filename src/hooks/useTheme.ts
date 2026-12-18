import { useCallback, useEffect, useState } from "react";

export type Theme = "light" | "dark";
/** `system` follows the clock: light during the day, dark at night. */
export type ThemePreference = Theme | "system";

const STORAGE_KEY = "openscreen-theme";

/** Daytime window for `system`: 06:00–17:59 is light, everything else is dark. */
const DAY_START_HOUR = 6;
const NIGHT_START_HOUR = 18;

export function themeForHour(hour: number): Theme {
	return hour >= DAY_START_HOUR && hour < NIGHT_START_HOUR ? "light" : "dark";
}

function readStoredPreference(): ThemePreference {
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		return raw === "dark" || raw === "system" ? raw : "light";
	} catch {
		return "light";
	}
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
	const [, setClockTick] = useState(0);
	const theme = preference === "system" ? themeForHour(new Date().getHours()) : preference;

	// While following the clock, tick once a minute so crossing 06:00 or 18:00 flips
	// the palette even when nothing else re-renders the window.
	useEffect(() => {
		if (preference !== "system") return;
		const id = setInterval(() => setClockTick((tick) => tick + 1), 60_000);
		return () => clearInterval(id);
	}, [preference]);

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
