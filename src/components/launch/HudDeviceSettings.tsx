import { Check, NotepadText, X } from "lucide-react";
import { memo, useEffect, useState } from "react";
import { useAudioLevelMeter } from "../../hooks/useAudioLevelMeter";
import type { CameraDevice } from "../../hooks/useCameraDevices";
import { useCameraPreviewStream } from "../../hooks/useCameraPreviewStream";
import type { MicrophoneDevice } from "../../hooks/useMicrophoneDevices";
import { WEBCAM_QUALITY_IDS, type WebcamQualityId } from "../../hooks/webcamCaptureTarget";
import { beautyPreviewFilter } from "../../lib/cameraBeautyPreview";
import { DEFAULT_WEBCAM_BEAUTY } from "../../lib/projectDefaults";
import { WALLPAPER_PATHS } from "../../lib/wallpaper";
import { isMac } from "../../utils/platformUtils";
import {
	type CameraBackgroundMode,
	CameraBackgroundPreview,
} from "../ui/camera-background-preview";
import { Tooltip } from "../ui/tooltip";
import { OpenInEditorIcon, OrientationIcon } from "./HudIcons";
import styles from "./LaunchWindow.module.css";

const LEVEL_SEGMENTS = 12;
const LEVEL_SEGMENT_KEYS = Array.from({ length: LEVEL_SEGMENTS }, (_, i) => `segment-${i}`);

export interface HudDeviceSettingsLabels {
	title: string;
	close: string;
	microphone: string;
	camera: string;
	micLevel: string;
	micHint: string;
	noMicrophones: string;
	searching: string;
	noCameras: string;
	cameraUnavailable: string;
	preview: string;
	previewUnavailable: string;
	about: string;
	checkForUpdates: string;
	checkingForUpdates: string;
	cameraQuality: string;
	cameraQualityOptions: Record<WebcamQualityId, string>;
	cameraBeauty: string;
	centerStage: string;
	portraitEffect: string;
	voiceIsolation: string;
}

interface HudEffectPrefs {
	camBeautyEnabled: boolean;
	camBeautySmooth: number;
	camBeautyBrighten: number;
	camBeautyTone: number;
	camBeautyClarity: number;
	camCenterStageEnabled: boolean;
	camPortraitEnabled: boolean;
	micVoiceIsolation: boolean;
	camBackgroundMode: CameraBackgroundMode;
	camBackgroundBlur: number;
	camBackgroundWallpaper: string | null;
	camMirrored: boolean;
}

const DEFAULT_EFFECT_PREFS: HudEffectPrefs = {
	camBeautyEnabled: true,
	camBeautySmooth: DEFAULT_WEBCAM_BEAUTY.smooth,
	camBeautyBrighten: DEFAULT_WEBCAM_BEAUTY.brighten,
	camBeautyTone: DEFAULT_WEBCAM_BEAUTY.tone,
	camBeautyClarity: DEFAULT_WEBCAM_BEAUTY.clarity,
	camCenterStageEnabled: true,
	camPortraitEnabled: true,
	micVoiceIsolation: true,
	camBackgroundMode: "none",
	camBackgroundBlur: 0.5,
	camBackgroundWallpaper: null,
	camMirrored: true,
};

type HudEffectKey = keyof HudEffectPrefs;

/** Segmented input-level bar, driven by the live analyser. */
const LevelMeter = memo(function LevelMeter({ level }: { level: number }) {
	const lit = Math.round((Math.min(100, Math.max(0, level)) / 100) * LEVEL_SEGMENTS);
	return (
		<div className={styles.levelMeter} role="meter" aria-valuenow={Math.round(level)}>
			{LEVEL_SEGMENT_KEYS.map((key, index) => (
				<span
					key={key}
					className={`${styles.levelSegment} ${index < lit ? styles.levelSegmentOn : ""}`}
				/>
			))}
		</div>
	);
});

function CameraPreview({
	stream,
	error,
	unavailableLabel,
	beautyEnabled,
	beautySmooth,
	beautyBrighten,
	beautyTone,
	beautyClarity,
	backgroundMode,
	backgroundBlur,
	backgroundWallpaper,
	mirrored,
}: {
	stream: MediaStream | null;
	error: string | null;
	unavailableLabel: string;
	beautyEnabled: boolean;
	beautySmooth: number;
	beautyBrighten: number;
	beautyTone: number;
	beautyClarity: number;
	backgroundMode: CameraBackgroundMode;
	backgroundBlur: number;
	backgroundWallpaper: string | null;
	mirrored: boolean;
}) {
	if (error || !stream) {
		return (
			<div className={styles.cameraPreview}>
				<span className={styles.cameraPreviewFallback}>{error ? unavailableLabel : ""}</span>
			</div>
		);
	}

	// No <track>: this is a live self-view with no audio and nothing to caption.
	return (
		<CameraBackgroundPreview
			stream={stream}
			mode={backgroundMode}
			blurIntensity={backgroundBlur}
			wallpaper={backgroundWallpaper ?? WALLPAPER_PATHS[0]}
			mirrored={mirrored}
			className={styles.cameraPreview}
			videoStyle={{
				filter: beautyPreviewFilter(beautyEnabled, {
					smooth: beautySmooth,
					brighten: beautyBrighten,
					tone: beautyTone,
					clarity: beautyClarity,
				}),
			}}
		/>
	);
}

/**
 * Device selection *and* verification in one place.
 *
 * Picking a device here never turns anything on: the HUD's mic and camera
 * buttons are plain on/off toggles that use whatever is selected here, which is
 * what separates "choose my hardware" from "start capturing it". While this
 * panel is open it holds its own preview stream and analyser so the user can
 * confirm the device actually works before recording — those are torn down with
 * the panel and are entirely separate from the recorder's capture streams.
 */
export const HudDeviceSettings = memo(function HudDeviceSettings({
	detached = false,
	showMicrophone,
	micDevices,
	cameraDevices,
	activeMicId,
	activeCameraId,
	cameraLoading,
	cameraError,
	labels,
	versionLabel,
	canCheckForUpdates,
	checkingForUpdates,
	cameraQuality,
	onSelectCameraQuality,
	onSelectMic,
	onSelectCamera,
	onCheckForUpdates,
	onClose,
	panelRef,
	quickActionsLabel,
	quickActionsDisabled = false,
	studioAction,
	notesAction,
	layoutAction,
}: {
	detached?: boolean;
	/** False where a take cannot record the microphone (see `canRecordMicrophone`). */
	showMicrophone: boolean;
	micDevices: MicrophoneDevice[];
	cameraDevices: CameraDevice[];
	activeMicId: string | undefined;
	activeCameraId: string | undefined;
	cameraLoading: boolean;
	cameraError: string | null;
	labels: HudDeviceSettingsLabels;
	/** Already interpolated ("Version 1.9.6"), or null while the main process has not
	 *  answered — the About block stays out rather than reading "Version undefined". */
	versionLabel: string | null;
	canCheckForUpdates: boolean;
	checkingForUpdates: boolean;
	cameraQuality: WebcamQualityId;
	onSelectCameraQuality: (quality: WebcamQualityId) => void;
	onSelectMic: (device: MicrophoneDevice) => void;
	onSelectCamera: (device: CameraDevice) => void;
	onCheckForUpdates: () => void;
	onClose: () => void;
	panelRef: (el: HTMLDivElement | null) => void;
	/** Low-frequency actions folded into the settings panel instead of a second menu. */
	quickActionsLabel?: string;
	quickActionsDisabled?: boolean;
	studioAction?: { label: string; text: string; onClick: () => void } | null;
	notesAction?: { label: string; text: string; onClick: () => void } | null;
	layoutAction?: {
		label: string;
		text: string;
		vertical: boolean;
		onClick: () => void;
	} | null;
}) {
	// Only reach for hardware that is actually there — otherwise opening the panel
	// on a machine with no webcam fires a getUserMedia that can only fail.
	const hasCamera = cameraDevices.length > 0 && !cameraError && !cameraLoading;
	const { level } = useAudioLevelMeter({
		enabled: showMicrophone && micDevices.length > 0,
		deviceId: activeMicId && activeMicId !== "default" ? activeMicId : undefined,
	});
	const { stream, error: previewError } = useCameraPreviewStream({
		enabled: hasCamera,
		deviceId: activeCameraId,
	});
	// Camera beauty and the macOS system effects (Center Stage, Portrait, Voice Isolation)
	// are on by default, so a fresh installation looks right without any manual setup.
	// The switches write through the shared recording prefs, which the main process
	// applies to the system per bundle id.
	const [effects, setEffects] = useState<HudEffectPrefs>(DEFAULT_EFFECT_PREFS);
	useEffect(() => {
		let cancelled = false;
		const apply = (prefs: Partial<HudEffectPrefs> | null | undefined) => {
			if (cancelled || !prefs) return;
			setEffects({
				camBeautyEnabled: prefs.camBeautyEnabled !== false,
				camBeautySmooth:
					typeof prefs.camBeautySmooth === "number"
						? prefs.camBeautySmooth
						: DEFAULT_EFFECT_PREFS.camBeautySmooth,
				camBeautyBrighten:
					typeof prefs.camBeautyBrighten === "number"
						? prefs.camBeautyBrighten
						: DEFAULT_EFFECT_PREFS.camBeautyBrighten,
				camBeautyTone:
					typeof prefs.camBeautyTone === "number"
						? prefs.camBeautyTone
						: DEFAULT_EFFECT_PREFS.camBeautyTone,
				camBeautyClarity:
					typeof prefs.camBeautyClarity === "number"
						? prefs.camBeautyClarity
						: DEFAULT_EFFECT_PREFS.camBeautyClarity,
				camCenterStageEnabled: prefs.camCenterStageEnabled !== false,
				camPortraitEnabled: prefs.camPortraitEnabled !== false,
				micVoiceIsolation: prefs.micVoiceIsolation !== false,
				camBackgroundMode:
					prefs.camBackgroundMode === "blur" || prefs.camBackgroundMode === "custom"
						? prefs.camBackgroundMode
						: "none",
				camBackgroundBlur:
					typeof prefs.camBackgroundBlur === "number" && Number.isFinite(prefs.camBackgroundBlur)
						? Math.min(1, Math.max(0, prefs.camBackgroundBlur))
						: DEFAULT_EFFECT_PREFS.camBackgroundBlur,
				camBackgroundWallpaper:
					typeof prefs.camBackgroundWallpaper === "string" && prefs.camBackgroundWallpaper
						? prefs.camBackgroundWallpaper
						: null,
				camMirrored: prefs.camMirrored !== false,
			});
		};
		void window.electronAPI
			?.getRecordingPrefs?.()
			.then(apply)
			.catch(() => undefined);
		const unsubscribe = window.electronAPI?.onRecordingPrefsChanged?.((prefs) => apply(prefs));
		return () => {
			cancelled = true;
			unsubscribe?.();
		};
	}, []);
	const toggleEffect = (key: HudEffectKey) => {
		const next = !effects[key];
		setEffects((prev) => ({ ...prev, [key]: next }));
		void window.electronAPI?.setRecordingPrefs?.({ [key]: next }).catch(() => undefined);
	};
	const mac = isMac();

	const controls = (
		<>
			{showMicrophone ? (
				<>
					<div className={styles.hudMenuSectionLabel}>{labels.microphone}</div>
					{micDevices.length === 0 ? (
						<div className={styles.hudModalEmpty}>{labels.noMicrophones}</div>
					) : (
						micDevices.map((device) => {
							const isActive = device.deviceId === activeMicId;
							return (
								<button
									key={device.deviceId}
									type="button"
									role="menuitemradio"
									aria-checked={isActive}
									onClick={() => onSelectMic(device)}
									className={`${styles.languageMenuItem} ${isActive ? styles.languageMenuItemActive : ""}`}
								>
									<span className="truncate">{device.label}</span>
									{isActive ? <Check size={14} className="text-white/85" /> : null}
								</button>
							);
						})
					)}
					{mac ? (
						<div className={styles.hudModalBeautyRow}>
							<span className={styles.hudModalMeterLabel}>{labels.voiceIsolation}</span>
							<button
								type="button"
								role="switch"
								aria-checked={effects.micVoiceIsolation}
								aria-label={labels.voiceIsolation}
								data-testid="hud-voice-isolation"
								className={`${styles.hudModalSwitch}${effects.micVoiceIsolation ? ` ${styles.hudModalSwitchOn}` : ""}`}
								onClick={() => toggleEffect("micVoiceIsolation")}
							>
								<span className={styles.hudModalSwitchThumb} />
							</button>
						</div>
					) : null}
					<div className={styles.hudModalMeterRow}>
						<span className={styles.hudModalMeterLabel}>{labels.micLevel}</span>
						<LevelMeter level={level} />
					</div>
					<div className={styles.hudModalHint}>{labels.micHint}</div>
				</>
			) : null}

			<div className={styles.hudMenuSectionLabel}>{labels.camera}</div>
			{cameraLoading ? (
				<div className={styles.hudModalEmpty}>{labels.searching}</div>
			) : cameraError ? (
				<div className={styles.hudModalEmpty}>{labels.cameraUnavailable}</div>
			) : cameraDevices.length === 0 ? (
				<div className={styles.hudModalEmpty}>{labels.noCameras}</div>
			) : (
				cameraDevices.map((device) => {
					const isActive = device.deviceId === activeCameraId;
					return (
						<button
							key={device.deviceId}
							type="button"
							role="menuitemradio"
							aria-checked={isActive}
							onClick={() => onSelectCamera(device)}
							className={`${styles.languageMenuItem} ${isActive ? styles.languageMenuItemActive : ""}`}
						>
							<span className="truncate">{device.label}</span>
							{isActive ? <Check size={14} className="text-white/85" /> : null}
						</button>
					);
				})
			)}
			{hasCamera ? (
				<>
					{/* Below the device list, because it qualifies the camera picked
					    above. Hidden with no camera present -- a resolution control
					    over "No camera found" cannot do anything. */}
					<div className={styles.hudModalMeterRow}>
						<span className={styles.hudModalMeterLabel}>{labels.cameraQuality}</span>
					</div>
					{WEBCAM_QUALITY_IDS.map((quality) => {
						const isActive = quality === cameraQuality;
						return (
							<button
								key={quality}
								type="button"
								role="menuitemradio"
								aria-checked={isActive}
								data-testid={`camera-quality-${quality}`}
								onClick={() => onSelectCameraQuality(quality)}
								className={`${styles.languageMenuItem} ${isActive ? styles.languageMenuItemActive : ""}`}
							>
								<span className="truncate">{labels.cameraQualityOptions[quality]}</span>
								{isActive ? <Check size={11} className="text-white/85" /> : null}
							</button>
						);
					})}
					<div className={styles.hudModalBeautyRow}>
						<span className={styles.hudModalMeterLabel}>{labels.cameraBeauty}</span>
						<button
							type="button"
							role="switch"
							aria-checked={effects.camBeautyEnabled}
							aria-label={labels.cameraBeauty}
							data-testid="hud-camera-beauty"
							className={`${styles.hudModalSwitch}${effects.camBeautyEnabled ? ` ${styles.hudModalSwitchOn}` : ""}`}
							onClick={() => toggleEffect("camBeautyEnabled")}
						>
							<span className={styles.hudModalSwitchThumb} />
						</button>
					</div>
					{mac ? (
						<>
							<div className={styles.hudModalBeautyRow}>
								<span className={styles.hudModalMeterLabel}>{labels.centerStage}</span>
								<button
									type="button"
									role="switch"
									aria-checked={effects.camCenterStageEnabled}
									aria-label={labels.centerStage}
									data-testid="hud-center-stage"
									className={`${styles.hudModalSwitch}${effects.camCenterStageEnabled ? ` ${styles.hudModalSwitchOn}` : ""}`}
									onClick={() => toggleEffect("camCenterStageEnabled")}
								>
									<span className={styles.hudModalSwitchThumb} />
								</button>
							</div>
							<div className={styles.hudModalBeautyRow}>
								<span className={styles.hudModalMeterLabel}>{labels.portraitEffect}</span>
								<button
									type="button"
									role="switch"
									aria-checked={effects.camPortraitEnabled}
									aria-label={labels.portraitEffect}
									data-testid="hud-portrait-effect"
									className={`${styles.hudModalSwitch}${effects.camPortraitEnabled ? ` ${styles.hudModalSwitchOn}` : ""}`}
									onClick={() => toggleEffect("camPortraitEnabled")}
								>
									<span className={styles.hudModalSwitchThumb} />
								</button>
							</div>
						</>
					) : null}
					<div className={styles.hudModalMeterRow}>
						<span className={styles.hudModalMeterLabel}>{labels.preview}</span>
					</div>
					<CameraPreview
						stream={stream}
						error={previewError}
						unavailableLabel={labels.previewUnavailable}
						beautyEnabled={effects.camBeautyEnabled}
						beautySmooth={effects.camBeautySmooth}
						beautyBrighten={effects.camBeautyBrighten}
						beautyTone={effects.camBeautyTone}
						beautyClarity={effects.camBeautyClarity}
						backgroundMode={effects.camBackgroundMode}
						backgroundBlur={effects.camBackgroundBlur}
						backgroundWallpaper={effects.camBackgroundWallpaper}
						mirrored={effects.camMirrored}
					/>
				</>
			) : null}

			{quickActionsLabel && (studioAction || notesAction || layoutAction) ? (
				<>
					<div className={styles.hudMenuSectionLabel}>{quickActionsLabel}</div>
					{studioAction ? (
						<button
							type="button"
							data-testid="launch-open-studio-button"
							aria-label={studioAction.label}
							disabled={quickActionsDisabled}
							className={styles.hudModalActionItem}
							onClick={studioAction.onClick}
						>
							<OpenInEditorIcon />
							<span>{studioAction.text}</span>
						</button>
					) : null}
					{notesAction ? (
						<button
							type="button"
							data-testid="launch-notes-button"
							aria-label={notesAction.label}
							disabled={quickActionsDisabled}
							className={styles.hudModalActionItem}
							onClick={notesAction.onClick}
						>
							<NotepadText size={16} />
							<span>{notesAction.text}</span>
						</button>
					) : null}
					{layoutAction ? (
						<button
							type="button"
							data-testid="launch-tray-layout-button"
							aria-label={layoutAction.label}
							disabled={quickActionsDisabled}
							className={styles.hudModalActionItem}
							onClick={layoutAction.onClick}
						>
							<OrientationIcon vertical={layoutAction.vertical} />
							<span>{layoutAction.text}</span>
						</button>
					) : null}
				</>
			) : null}

			{/* The HUD has no other settings surface, and an app the user cannot ask "which
			    version am I running?" is an app whose bug reports arrive without one. The
			    update button is absent — not disabled — where a package manager owns the
			    update; see electron/install-channel.ts. */}
			{versionLabel ? (
				<>
					<div className={styles.hudMenuSectionLabel}>{labels.about}</div>
					<div className={styles.hudModalAboutRow}>
						<span className={styles.hudModalVersion}>{versionLabel}</span>
						{canCheckForUpdates ? (
							<button
								type="button"
								data-testid="hud-check-for-updates"
								onClick={onCheckForUpdates}
								disabled={checkingForUpdates}
								className={styles.hudModalAboutAction}
							>
								{checkingForUpdates ? labels.checkingForUpdates : labels.checkForUpdates}
							</button>
						) : null}
					</div>
				</>
			) : null}
		</>
	);

	return (
		<div
			ref={panelRef}
			data-hud-interactive="true"
			data-testid="hud-device-settings"
			role="dialog"
			aria-label={labels.title}
			className={`${styles.hudModal} ${styles.electronNoDrag} ${detached ? styles.hudModalDetached : `${styles.hudScrollbar} animate-mic-panel-in`}`}
		>
			<div className={styles.hudModalHeader}>
				<span className={styles.hudModalTitle}>{labels.title}</span>
				{/* Beside the X, not above it: the inline panel may have little space over its header. */}
				<Tooltip content={labels.close} side="left">
					<button
						type="button"
						aria-label={labels.close}
						onClick={onClose}
						className={styles.hudModalClose}
					>
						<X size={16} />
					</button>
				</Tooltip>
			</div>
			{detached ? (
				<div className={`${styles.hudModalBody} ${styles.hudScrollbar}`}>{controls}</div>
			) : (
				controls
			)}
		</div>
	);
});
