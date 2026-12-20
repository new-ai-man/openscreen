import {
	Activity,
	CircleArrowDown,
	Cpu,
	FlaskConical,
	Info,
	Keyboard,
	Languages,
	LayoutGrid,
	LifeBuoy,
	Moon,
	RefreshCw,
	Settings2,
	ShieldCheck,
	SlidersHorizontal,
	Sparkles,
	Sun,
	SunMoon,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { AiSettingsPanel } from "@/components/ai-edition/AiSettingsPanel";
import { RecStage } from "@/components/ai-edition/v4/RecStage";
import { PermissionsPanel } from "@/components/permissions/PermissionsWindow";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import { useShortcuts } from "@/contexts/ShortcutsContext";
import {
	setExperimentalVirtualAvatar,
	useExperimentalVirtualAvatar,
} from "@/hooks/useExperimentalVirtualAvatar";
import { useTheme } from "@/hooks/useTheme";
import { useUpdateBadge } from "@/hooks/useUpdateBadge";
import { getAvailableLocales, getLocaleName } from "@/i18n/loader";
import { loadUserPreferences, saveUserPreferences } from "@/lib/userPreferences";
import { getPlatform } from "@/utils/platformUtils";
import styles from "./SystemSettingsWindow.module.css";

type Section = "general" | "recording" | "ai" | "experimental" | "about";

interface AppInfo {
	version: string;
	canCheckForUpdates: boolean;
}

/**
 * App-wide settings window: language, appearance, system permissions, AI configuration and
 * updates. Recording capture choices (source, microphone, camera, countdown, save folder)
 * stay in the separate recording-settings window so the two surfaces never overlap.
 */
export function SystemSettingsWindow() {
	const t = useScopedT("common");
	const tHome = useScopedT("home");
	const tLaunch = useScopedT("launch");
	const tSettings = useScopedT("settings");
	const tShortcuts = useScopedT("shortcuts");
	const { openConfig: openShortcutsConfig } = useShortcuts();
	const { locale, setLocale } = useI18n();
	const { preference, setTheme } = useTheme();
	const updateBadge = useUpdateBadge();
	const platform = getPlatform();
	const isMac = platform === "darwin";
	const isWindows = platform === "win32";
	const [section, setSection] = useState<Section>("general");
	const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
	const [checkingUpdates, setCheckingUpdates] = useState(false);
	const [prefs, setPrefs] = useState(() => loadUserPreferences());
	const [usagePing, setUsagePing] = useState<{ available: boolean; enabled: boolean } | null>(null);
	const [usagePingBusy, setUsagePingBusy] = useState(false);
	const experimentalAvatarFromPrefs = useExperimentalVirtualAvatar();
	const [experimentalAvatarOverride, setExperimentalAvatarOverride] = useState<boolean | null>(
		null,
	);
	const experimentalVirtualAvatar = experimentalAvatarOverride ?? experimentalAvatarFromPrefs;
	const [experimentalAvatarBusy, setExperimentalAvatarBusy] = useState(false);

	useEffect(() => {
		setExperimentalAvatarOverride(null);
	}, [experimentalAvatarFromPrefs]);
	const locales = getAvailableLocales();

	const updatePrefs = (patch: Parameters<typeof saveUserPreferences>[0]) => {
		saveUserPreferences(patch);
		setPrefs((current) => ({ ...current, ...patch }));
	};

	useEffect(() => {
		let cancelled = false;
		void window.electronAPI
			?.getAppInfo?.()
			.then((info) => {
				if (!cancelled) setAppInfo(info);
			})
			.catch(() => {
				// Version and update affordances simply stay hidden without app info.
			});
		void window.electronAPI
			?.getUsagePingSettings?.()
			.then((settings) => {
				if (!cancelled) setUsagePing(settings);
			})
			.catch(() => {
				// The privacy toggle stays hidden where the main process cannot answer.
			});
		return () => {
			cancelled = true;
		};
	}, []);

	const toggleUsagePing = useCallback(async () => {
		if (!usagePing || usagePingBusy) return;
		setUsagePingBusy(true);
		try {
			const result = await window.electronAPI?.setUsagePingEnabled?.(!usagePing.enabled);
			if (result) {
				setUsagePing((current) => (current ? { ...current, enabled: result.enabled } : current));
				if (!result.success) toast.error(t("usagePing.notSaved"));
			}
		} catch (error) {
			console.warn("[system-settings] failed to update usage count setting:", error);
		} finally {
			setUsagePingBusy(false);
		}
	}, [t, usagePing, usagePingBusy]);

	const toggleExperimentalVirtualAvatar = useCallback(async () => {
		if (experimentalAvatarBusy) return;
		setExperimentalAvatarBusy(true);
		const next = !experimentalVirtualAvatar;
		try {
			const saved = await setExperimentalVirtualAvatar(next);
			if (saved) setExperimentalAvatarOverride(next);
			else toast.error(t("systemSettings.experimentalFeaturesNotSaved"));
		} finally {
			setExperimentalAvatarBusy(false);
		}
	}, [experimentalAvatarBusy, experimentalVirtualAvatar, t]);

	const close = () => window.close();

	const startRecording = () => {
		void window.electronAPI?.startNewRecording?.().catch((error: unknown) => {
			console.warn("[system-settings] failed to start recording:", error);
		});
		close();
	};

	const checkForUpdates = useCallback(async () => {
		if (checkingUpdates) return;
		setCheckingUpdates(true);
		try {
			await window.electronAPI?.checkForUpdates?.();
		} catch (error) {
			console.warn("[system-settings] update check failed:", error);
		} finally {
			setCheckingUpdates(false);
		}
	}, [checkingUpdates]);

	const saveDiagnostics = () => {
		void window.electronAPI?.saveDiagnostics?.().catch((error: unknown) => {
			console.warn("[system-settings] failed to save diagnostics:", error);
		});
	};

	const showAbout = () => {
		void window.electronAPI?.showAbout?.().catch((error: unknown) => {
			console.warn("[system-settings] failed to show about:", error);
		});
	};

	const applyUpdate = () => {
		void window.electronAPI?.applyUpdate?.().catch(() => {
			// The main process logs and reports its own failures.
		});
	};

	const navItems: Array<{ id: Section; label: string; icon: ReactNode }> = [
		{ id: "general", label: t("systemSettings.general"), icon: <SlidersHorizontal size={15} /> },
		{ id: "recording", label: tHome("actions.recordingSetup"), icon: <Settings2 size={15} /> },
		{ id: "ai", label: t("systemSettings.ai"), icon: <Sparkles size={15} /> },
		{
			id: "experimental",
			label: t("systemSettings.experimentalFeatures"),
			icon: <FlaskConical size={15} />,
		},
		{ id: "about", label: t("systemSettings.about"), icon: <Info size={15} /> },
	];

	return (
		<div className={styles.root}>
			<header className={styles.header}>
				<span className={styles.title}>{t("actions.systemSettings")}</span>
			</header>

			<div className={styles.layout}>
				<nav className={styles.sidebar} aria-label={t("actions.systemSettings")}>
					{navItems.map((item) => (
						<button
							key={item.id}
							type="button"
							className={`${styles.navItem}${section === item.id ? ` ${styles.navItemActive}` : ""}`}
							aria-current={section === item.id ? "page" : undefined}
							data-testid={`system-settings-nav-${item.id}`}
							onClick={() => setSection(item.id)}
						>
							<span className={styles.navIcon} aria-hidden="true">
								{item.icon}
							</span>
							<span>{item.label}</span>
						</button>
					))}
					<div className={styles.sidebarFooter}>
						{appInfo ? (
							<span className={styles.version}>Bluer Screen v{appInfo.version}</span>
						) : null}
					</div>
				</nav>

				<main className={`${styles.main}${section === "recording" ? ` ${styles.mainFull}` : ""}`}>
					{section === "general" ? (
						<div className={styles.panel} data-testid="system-settings-general">
							<h2 className={styles.panelTitle}>{t("systemSettings.general")}</h2>

							<div className={styles.generalGrid}>
								<section className={styles.group}>
									<div className={styles.row}>
										<div className={styles.rowText}>
											<span className={styles.rowIcon} aria-hidden="true">
												<Languages size={15} />
											</span>
											<span className={styles.rowLabel}>{t("systemSettings.language")}</span>
										</div>
										<select
											className={styles.select}
											aria-label={t("systemSettings.language")}
											data-testid="system-language-select"
											value={locale}
											onChange={(event) => setLocale(event.target.value)}
										>
											{locales.map((code) => (
												<option key={code} value={code}>
													{getLocaleName(code)}
												</option>
											))}
										</select>
									</div>
								</section>

								<section className={styles.group}>
									<div className={styles.row}>
										<div className={styles.rowText}>
											<span className={styles.rowIcon} aria-hidden="true">
												{preference === "dark" ? (
													<Moon size={15} />
												) : preference === "system" ? (
													<SunMoon size={15} />
												) : (
													<Sun size={15} />
												)}
											</span>
											<span className={styles.rowLabel}>{t("systemSettings.appearance")}</span>
										</div>
										<div
											className={styles.segmented}
											role="group"
											aria-label={t("systemSettings.appearance")}
										>
											<button
												type="button"
												className={`${styles.segButton}${preference === "light" ? ` ${styles.segButtonActive}` : ""}`}
												aria-pressed={preference === "light"}
												data-testid="system-theme-light"
												onClick={() => setTheme("light")}
											>
												<Sun size={14} aria-hidden="true" />
												{t("systemSettings.themeLight")}
											</button>
											<button
												type="button"
												className={`${styles.segButton}${preference === "dark" ? ` ${styles.segButtonActive}` : ""}`}
												aria-pressed={preference === "dark"}
												data-testid="system-theme-dark"
												onClick={() => setTheme("dark")}
											>
												<Moon size={14} aria-hidden="true" />
												{t("systemSettings.themeDark")}
											</button>
											<button
												type="button"
												className={`${styles.segButton}${preference === "system" ? ` ${styles.segButtonActive}` : ""}`}
												aria-pressed={preference === "system"}
												data-testid="system-theme-system"
												onClick={() => setTheme("system")}
											>
												<SunMoon size={14} aria-hidden="true" />
												{t("systemSettings.themeSystem")}
											</button>
										</div>
									</div>
								</section>
								<section className={styles.group}>
									<div className={styles.row}>
										<div className={styles.rowText}>
											<span className={styles.rowIcon} aria-hidden="true">
												<LayoutGrid size={15} />
											</span>
											<span className={styles.rowLabel}>{t("systemSettings.hudLayout")}</span>
										</div>
										<div
											className={styles.segmented}
											role="group"
											aria-label={t("systemSettings.hudLayout")}
										>
											<button
												type="button"
												className={`${styles.segButton}${prefs.trayLayout === "horizontal" ? ` ${styles.segButtonActive}` : ""}`}
												aria-pressed={prefs.trayLayout === "horizontal"}
												data-testid="system-hud-horizontal"
												onClick={() => updatePrefs({ trayLayout: "horizontal" })}
											>
												{tLaunch("moreMenu.horizontalBar")}
											</button>
											<button
												type="button"
												className={`${styles.segButton}${prefs.trayLayout === "vertical" ? ` ${styles.segButtonActive}` : ""}`}
												aria-pressed={prefs.trayLayout === "vertical"}
												data-testid="system-hud-vertical"
												onClick={() => updatePrefs({ trayLayout: "vertical" })}
											>
												{tLaunch("moreMenu.verticalBar")}
											</button>
										</div>
									</div>
								</section>

								<section className={styles.group}>
									<div className={styles.row}>
										<div className={styles.rowText}>
											<span className={styles.rowIcon} aria-hidden="true">
												<Keyboard size={15} />
											</span>
											<span className={styles.rowCopy}>
												<span className={styles.rowLabel}>{tShortcuts("title")}</span>
												<span className={styles.rowHint}>{tShortcuts("helpText")}</span>
											</span>
										</div>
										<button
											type="button"
											className={styles.secondaryButton}
											data-testid="system-open-shortcuts"
											onClick={openShortcutsConfig}
										>
											{tShortcuts("customize")}
										</button>
									</div>
								</section>

								{usagePing?.available ? (
									<section className={styles.group}>
										<div className={styles.row}>
											<div className={styles.rowText}>
												<span className={styles.rowIcon} aria-hidden="true">
													<Activity size={15} />
												</span>
												<span className={styles.rowCopy}>
													<span className={styles.rowLabel}>{t("actions.usagePing")}</span>
													<span className={styles.rowHint}>
														{t("systemSettings.usagePingHint")}
													</span>
												</span>
											</div>
											<button
												type="button"
												role="switch"
												aria-checked={usagePing.enabled}
												aria-label={t("actions.usagePing")}
												disabled={usagePingBusy}
												className={`${styles.switch}${usagePing.enabled ? ` ${styles.switchOn}` : ""}`}
												data-testid="system-usage-ping"
												onClick={() => void toggleUsagePing()}
											>
												<span className={styles.switchThumb} aria-hidden="true" />
											</button>
										</div>
									</section>
								) : null}

								{isWindows ? (
									<section className={styles.group}>
										<div className={styles.row}>
											<div className={styles.rowText}>
												<span className={styles.rowIcon} aria-hidden="true">
													<Cpu size={15} />
												</span>
												<span className={styles.rowCopy}>
													<span className={styles.rowLabel}>
														{t("systemSettings.softwareEncoder")}
													</span>
													<span className={styles.rowHint}>
														{t("systemSettings.softwareEncoderHint")}
													</span>
												</span>
											</div>
											<button
												type="button"
												role="switch"
												aria-checked={prefs.preferSoftwareEncoder}
												aria-label={t("systemSettings.softwareEncoder")}
												className={`${styles.switch}${prefs.preferSoftwareEncoder ? ` ${styles.switchOn}` : ""}`}
												data-testid="system-software-encoder"
												onClick={() =>
													updatePrefs({ preferSoftwareEncoder: !prefs.preferSoftwareEncoder })
												}
											>
												<span className={styles.switchThumb} aria-hidden="true" />
											</button>
										</div>
									</section>
								) : null}

								{isMac ? (
									<section
										className={styles.permissionsBlock}
										data-testid="system-settings-permissions"
									>
										<h3 className={styles.subSectionTitle}>
											<ShieldCheck size={15} aria-hidden="true" />
											{t("systemSettings.permissions")}
										</h3>
										<PermissionsPanel embedded />
									</section>
								) : null}
							</div>
						</div>
					) : null}

					{section === "recording" ? (
						<div className={styles.recordingHost} data-testid="system-settings-recording">
							<RecStage onStartRecording={startRecording} />
						</div>
					) : null}

					{section === "ai" ? (
						<div className={styles.panel} data-testid="system-settings-ai">
							<h2 className={styles.panelTitle}>{t("systemSettings.ai")}</h2>
							<AiSettingsPanel />
						</div>
					) : null}

					{section === "experimental" ? (
						<div className={styles.panel} data-testid="system-settings-experimental">
							<h2 className={styles.panelTitle}>{t("systemSettings.experimentalFeatures")}</h2>
							<section className={styles.group}>
								<div className={styles.row}>
									<div className={styles.rowText}>
										<span className={styles.rowIcon} aria-hidden="true">
											<FlaskConical size={15} />
										</span>
										<span className={styles.rowCopy}>
											<span className={styles.rowLabel}>{tSettings("layout.webcamAvatar")}</span>
											<span className={styles.rowHint}>
												{t("systemSettings.experimentalFeaturesHint")}
											</span>
										</span>
									</div>
									<button
										type="button"
										role="switch"
										aria-checked={experimentalVirtualAvatar}
										aria-label={tSettings("layout.webcamAvatar")}
										disabled={experimentalAvatarBusy}
										className={`${styles.switch}${experimentalVirtualAvatar ? ` ${styles.switchOn}` : ""}`}
										data-testid="system-experimental-virtual-avatar"
										onClick={() => void toggleExperimentalVirtualAvatar()}
									>
										<span className={styles.switchThumb} aria-hidden="true" />
									</button>
								</div>
							</section>
						</div>
					) : null}

					{section === "about" ? (
						<div className={styles.panel} data-testid="system-settings-about">
							<h2 className={styles.panelTitle}>{t("systemSettings.about")}</h2>
							<section className={styles.group}>
								{updateBadge ? (
									<div className={styles.row}>
										<div className={styles.rowText}>
											<CircleArrowDown size={15} className={styles.rowIcon} aria-hidden="true" />
											<span className={styles.rowCopy}>
												<span className={styles.rowLabel}>
													{t("actions.updateTo", { version: updateBadge.version })}
												</span>
											</span>
										</div>
										<button type="button" className={styles.primaryButton} onClick={applyUpdate}>
											{t("actions.restartNow")}
										</button>
									</div>
								) : null}
								{appInfo?.canCheckForUpdates ? (
									<div className={styles.row}>
										<div className={styles.rowText}>
											<RefreshCw size={15} className={styles.rowIcon} aria-hidden="true" />
											<span className={styles.rowCopy}>
												<span className={styles.rowLabel}>{t("actions.checkForUpdates")}</span>
												{appInfo.version ? (
													<span className={styles.rowHint}>Bluer Screen v{appInfo.version}</span>
												) : null}
											</span>
										</div>
										<button
											type="button"
											className={styles.secondaryButton}
											disabled={checkingUpdates}
											data-testid="system-check-updates"
											onClick={() => void checkForUpdates()}
										>
											{t("actions.checkForUpdates")}
										</button>
									</div>
								) : null}
								<div className={styles.row}>
									<div className={styles.rowText}>
										<LifeBuoy size={15} className={styles.rowIcon} aria-hidden="true" />
										<span className={styles.rowCopy}>
											<span className={styles.rowLabel}>{t("actions.saveDiagnostics")}</span>
										</span>
									</div>
									<button
										type="button"
										className={styles.secondaryButton}
										data-testid="system-save-diagnostics"
										onClick={saveDiagnostics}
									>
										{t("actions.saveDiagnostics")}
									</button>
								</div>
								<div className={styles.row}>
									<div className={styles.rowText}>
										<Info size={15} className={styles.rowIcon} aria-hidden="true" />
										<span className={styles.rowCopy}>
											<span className={styles.rowLabel}>{t("actions.about")}</span>
										</span>
									</div>
									<button
										type="button"
										className={styles.secondaryButton}
										data-testid="system-show-about"
										onClick={showAbout}
									>
										{t("actions.about")}
									</button>
								</div>
							</section>
						</div>
					) : null}
				</main>
			</div>
		</div>
	);
}
