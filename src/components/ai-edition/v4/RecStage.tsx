import {
	AudioLines,
	Camera,
	CameraOff,
	Captions,
	ChevronDown,
	Circle,
	FolderOpen,
	LayoutGrid,
	Loader2,
	MicOff,
	Mic as MicOn,
	MonitorSmartphone,
	MousePointer2,
	Palette,
	Play,
	Plus,
	ScanFace,
	Sparkles,
	Square,
	Timer,
	UserRound,
	Volume2,
	VolumeX,
	ZoomIn,
} from "lucide-react";
import {
	type ChangeEvent,
	type ComponentProps,
	type CSSProperties,
	forwardRef,
	useCallback,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";
import { SourcePickerModal } from "@/components/launch/SourcePickerModal";
import { AudioLevelMeter } from "@/components/ui/audio-level-meter";
import { AvatarPreview } from "@/components/ui/avatar-preview";
import {
	type CameraBackgroundMode,
	CameraBackgroundPreview,
} from "@/components/ui/camera-background-preview";
import { Tooltip } from "@/components/ui/tooltip";
import { useScopedT } from "@/contexts/I18nContext";
import { useAudioLevelMeter } from "@/hooks/useAudioLevelMeter";
import { useCameraDevices } from "@/hooks/useCameraDevices";
import { useCameraPreviewStream } from "@/hooks/useCameraPreviewStream";
import { useEditableCursorAvailable } from "@/hooks/useEditableCursorAvailable";
import { useMicrophoneDevices } from "@/hooks/useMicrophoneDevices";
import { usePortalOwnsSource } from "@/hooks/usePortalOwnsSource";
import { getEditorSettings } from "@/lib/ai-edition/store/editorSettings";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import { applySettingsPatch } from "@/lib/ai-edition/store/settingsPatch";
import { useTranscriptionStore } from "@/lib/ai-edition/store/transcriptionStore";
import { getAssetPath } from "@/lib/assetPath";
import { DEFAULT_AVATAR_PACK, normalizeAvatarPackId } from "@/lib/avatarPacks";
import { canTurnCameraOn } from "@/lib/cameraAvailability";
import { beautyPreviewFilter } from "@/lib/cameraBeautyPreview";
import {
	cameraLookFromRecordingPrefs,
	editorCameraLookPatchFromRecordingPatch,
} from "@/lib/cameraLook";
import { cameraPreviewBorderRadius } from "@/lib/cameraPreview";
import { splitFolderPath } from "@/lib/folderPath";
import { canTurnMicrophoneOn } from "@/lib/microphoneAvailability";
import { DEFAULT_WEBCAM_BEAUTY } from "@/lib/projectDefaults";
import {
	classifyWallpaper,
	WALLPAPER_PATHS,
	WALLPAPER_THUMB_PATHS,
	wallpaperStyle,
} from "@/lib/wallpaper";
import { useCanSegmentCamera } from "@/native/hooks/useSegmentationSupport";
import { canRecordMicrophone, getPlatform, isMac } from "@/utils/platformUtils";
import { AvatarPackPicker } from "./AvatarPackPicker";
import styles from "./EditorShellV4.module.css";
import { RecHelp } from "./RecHelp";

interface RecordingPrefsState {
	experimentalVirtualAvatarEnabled: boolean;
	micEnabled: boolean;
	micDeviceId: string | null;
	micDeviceName: string | null;
	camEnabled: boolean;
	camDeviceId: string | null;
	camDeviceName: string | null;
	camBeautyEnabled: boolean;
	camBeautySmooth: number;
	camBeautyBrighten: number;
	camBeautyTone: number;
	camBeautySlim: number;
	camBeautyClarity: number;
	camShape: "square" | "circle";
	camRoundness: number;
	camMirrored: boolean;
	camBackgroundMode: CameraBackgroundMode;
	camBackgroundBlur: number;
	camBackgroundWallpaper: string | null;
	camAvatarEnabled: boolean;
	camAvatarPackId: string;
	camAvatarSize: number;
	camCenterStageEnabled: boolean;
	camPortraitEnabled: boolean;
	micVoiceIsolation: boolean;
	systemAudioEnabled: boolean;
	cursorCaptureMode: "editable-overlay" | "system";
	hideDesktopIcons: boolean;
	autoZoomEnabled: boolean;
	autoStartRecording: boolean;
	countdownSeconds: number;
	countdownSoundEnabled: boolean;
	countdownSoundVolume: number;
}

type ConfigSection = "source" | "systemAudio" | "microphone" | "camera";

const DEFAULT_PREFS: RecordingPrefsState = {
	experimentalVirtualAvatarEnabled: false,
	micEnabled: false,
	micDeviceId: null,
	micDeviceName: null,
	camEnabled: false,
	camDeviceId: null,
	camDeviceName: null,
	camBeautyEnabled: true,
	camBeautySmooth: DEFAULT_WEBCAM_BEAUTY.smooth,
	camBeautyBrighten: DEFAULT_WEBCAM_BEAUTY.brighten,
	camBeautyTone: DEFAULT_WEBCAM_BEAUTY.tone,
	camBeautySlim: DEFAULT_WEBCAM_BEAUTY.slim,
	camBeautyClarity: DEFAULT_WEBCAM_BEAUTY.clarity,
	camShape: "square",
	camRoundness: 0.7,
	camMirrored: true,
	camBackgroundMode: "none",
	camBackgroundBlur: 0.5,
	camBackgroundWallpaper: null,
	camAvatarEnabled: false,
	camAvatarPackId: DEFAULT_AVATAR_PACK,
	camAvatarSize: 1,
	camCenterStageEnabled: true,
	camPortraitEnabled: true,
	micVoiceIsolation: true,
	systemAudioEnabled: false,
	cursorCaptureMode: "editable-overlay",
	hideDesktopIcons: false,
	autoZoomEnabled: true,
	autoStartRecording: false,
	countdownSeconds: 3,
	countdownSoundEnabled: true,
	countdownSoundVolume: 0.65,
};

/** Solid paints offered for a custom camera background. */
const RECORDING_BG_COLORS = [
	"rgb(17, 24, 39)",
	"rgb(243, 244, 246)",
	"rgb(29, 78, 216)",
	"rgb(4, 120, 87)",
	"rgb(124, 58, 237)",
	"rgb(219, 39, 119)",
	"rgb(217, 119, 6)",
	"rgb(15, 118, 110)",
];

/** Linear gradients offered for a custom camera background. */
const RECORDING_BG_GRADIENTS = [
	"linear-gradient(135deg, rgb(59, 130, 246), rgb(139, 92, 246))",
	"linear-gradient(135deg, rgb(139, 92, 246), rgb(236, 72, 153))",
	"linear-gradient(135deg, rgb(249, 115, 22), rgb(236, 72, 153))",
	"linear-gradient(135deg, rgb(16, 185, 129), rgb(59, 130, 246))",
	"linear-gradient(135deg, rgb(234, 235, 237), rgb(188, 192, 198))",
	"linear-gradient(135deg, rgb(107, 114, 128), rgb(22, 23, 29))",
	"linear-gradient(135deg, rgb(245, 158, 11), rgb(249, 115, 22))",
	"linear-gradient(135deg, rgb(34, 197, 94), rgb(16, 185, 129))",
	"linear-gradient(135deg, rgb(236, 72, 153), rgb(239, 68, 68))",
	"linear-gradient(135deg, rgb(22, 23, 29), rgb(30, 41, 59))",
];

type BackgroundTab = "color" | "gradient" | "image";

const MAX_UPLOADED_BACKGROUNDS = 12;

const BACKGROUND_IMAGE_ACCEPT = "image/png,image/jpeg,image/webp,image/gif,image/bmp";
const BACKGROUND_IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"];

/** Uploaded backgrounds go into the prefs JSON (and later the project document), so
 *  shrink huge photos to a sensible JPEG before storing them as a data URL. */
function optimizeBackgroundImage(dataUrl: string): Promise<string> {
	return new Promise((resolve, reject) => {
		const image = new Image();
		image.onload = () => {
			const maxSide = 1600;
			const longest = Math.max(image.naturalWidth, image.naturalHeight);
			const scale = longest > 0 ? Math.min(1, maxSide / longest) : 1;
			const width = Math.max(1, Math.round(image.naturalWidth * scale));
			const height = Math.max(1, Math.round(image.naturalHeight * scale));
			const canvas = document.createElement("canvas");
			canvas.width = width;
			canvas.height = height;
			const context = canvas.getContext("2d");
			if (!context) {
				resolve(dataUrl);
				return;
			}
			context.drawImage(image, 0, 0, width, height);
			resolve(canvas.toDataURL("image/jpeg", 0.85));
		};
		image.onerror = () => reject(new Error("background image could not be decoded"));
		image.src = dataUrl;
	});
}

/**
 * Standard on/off switch. `forwardRef` + prop spreading keep it usable as a Radix
 * Tooltip `asChild` trigger (the tooltip hands over its ref and event handlers).
 */
const RecSwitch = forwardRef<
	HTMLButtonElement,
	Omit<
		ComponentProps<"button">,
		"type" | "role" | "aria-checked" | "aria-labelledby" | "onClick"
	> & {
		checked: boolean;
		onToggle: () => void;
		labelledBy: string;
		testId?: string;
	}
>(function RecSwitch({ checked, onToggle, labelledBy, testId, ...rest }, ref) {
	return (
		<button
			{...rest}
			ref={ref}
			type="button"
			role="switch"
			data-testid={testId}
			className={`${styles.recSwitch}${checked ? ` ${styles.on}` : ""}`}
			aria-labelledby={labelledBy}
			aria-checked={checked}
			onClick={onToggle}
		>
			<span className={styles.recSwitchThumb} aria-hidden />
		</button>
	);
});

function normalizedRecordingPrefs(prefs: Partial<RecordingPrefsState>): RecordingPrefsState {
	const next = { ...DEFAULT_PREFS, ...prefs };
	// A saved microphone is not applied where a take cannot record it (#700): no
	// meter holding the microphone open for a take that will not have it.
	return {
		...next,
		experimentalVirtualAvatarEnabled: next.experimentalVirtualAvatarEnabled === true,
		micEnabled: next.micEnabled && canRecordMicrophone(),
		camBeautySmooth: Number.isFinite(next.camBeautySmooth)
			? Math.min(1, Math.max(0, next.camBeautySmooth))
			: DEFAULT_PREFS.camBeautySmooth,
		camBeautyBrighten: Number.isFinite(next.camBeautyBrighten)
			? Math.min(1, Math.max(0, next.camBeautyBrighten))
			: DEFAULT_PREFS.camBeautyBrighten,
		camBeautyTone: Number.isFinite(next.camBeautyTone)
			? Math.min(1, Math.max(0, next.camBeautyTone))
			: DEFAULT_PREFS.camBeautyTone,
		camBeautySlim: Number.isFinite(next.camBeautySlim)
			? Math.min(1, Math.max(0, next.camBeautySlim))
			: DEFAULT_PREFS.camBeautySlim,
		camBeautyClarity: Number.isFinite(next.camBeautyClarity)
			? Math.min(1, Math.max(0, next.camBeautyClarity))
			: DEFAULT_PREFS.camBeautyClarity,
		camShape: next.camShape === "circle" ? "circle" : "square",
		camRoundness: Number.isFinite(next.camRoundness)
			? Math.min(1, Math.max(0, next.camRoundness))
			: DEFAULT_PREFS.camRoundness,
		camMirrored: next.camMirrored !== false,
		camBackgroundMode:
			next.camBackgroundMode === "blur" || next.camBackgroundMode === "custom"
				? next.camBackgroundMode
				: "none",
		camBackgroundBlur: Number.isFinite(next.camBackgroundBlur)
			? Math.min(1, Math.max(0, next.camBackgroundBlur))
			: DEFAULT_PREFS.camBackgroundBlur,
		camBackgroundWallpaper:
			typeof next.camBackgroundWallpaper === "string" && next.camBackgroundWallpaper.trim()
				? next.camBackgroundWallpaper
				: null,
		camAvatarEnabled: next.camAvatarEnabled === true,
		camAvatarPackId: normalizeAvatarPackId(next.camAvatarPackId, DEFAULT_PREFS.camAvatarPackId),
		camAvatarSize: Number.isFinite(next.camAvatarSize)
			? Math.min(1.8, Math.max(0.6, next.camAvatarSize))
			: DEFAULT_PREFS.camAvatarSize,
		countdownSeconds: Number.isFinite(next.countdownSeconds)
			? Math.min(10, Math.max(0, Math.round(next.countdownSeconds)))
			: DEFAULT_PREFS.countdownSeconds,
		countdownSoundEnabled: next.countdownSoundEnabled !== false,
		countdownSoundVolume: Number.isFinite(next.countdownSoundVolume)
			? Math.min(1, Math.max(0, next.countdownSoundVolume))
			: DEFAULT_PREFS.countdownSoundVolume,
	};
}

/**
 * Rec-mode stage. The real capture pipeline lives in the standalone recorder
 * HUD window (`electronAPI.startNewRecording`); this stage is a pre-flight
 * config panel — source/mic/camera/cursor — that hands off to the HUD when
 * the user hits record. It shares state with the HUD through the same
 * cross-window bridges the rest of the app uses (main-process recording
 * prefs + selected-source IPC, useMicrophoneDevices/useCameraDevices for
 * enumeration) rather than owning an invented copy — and, unlike the HUD's
 * own floating pill toolbar, it lays that state out as a normal settings
 * panel sized for the editor's real estate, with a live camera/mic preview
 * so device selection is verifiably wired to real hardware instead of just
 * flipping a boolean.
 */
export function RecStage({
	onStartRecording,
	onClose,
	onOpenStudio,
}: {
	onStartRecording: () => void;
	onClose?: () => void;
	/** Optional secondary action shown beside Start recording (the HUD settings dialog). */
	onOpenStudio?: () => void;
}) {
	const t = useScopedT("editor");
	const settingsT = useScopedT("settings");
	const [prefs, setPrefsState] = useState<RecordingPrefsState>(DEFAULT_PREFS);
	const autoTranscribe = useTranscriptionStore((state) => state.autoTranscribe);
	const setAutoTranscribe = useTranscriptionStore((state) => state.setAutoTranscribe);
	const [uploadedBackgrounds, setUploadedBackgrounds] = useState<string[]>([]);
	const backgroundFileInput = useRef<HTMLInputElement | null>(null);
	// The style tab follows what is in use, the way the editor's wallpaper picker does;
	// browsing a tab changes no background.
	const backgroundKind: BackgroundTab = prefs.camBackgroundWallpaper
		? classifyWallpaper(prefs.camBackgroundWallpaper).kind
		: "image";
	const [backgroundTab, setBackgroundTab] = useState<BackgroundTab>(backgroundKind);
	const [shownBackgroundKind, setShownBackgroundKind] = useState<BackgroundTab>(backgroundKind);
	if (backgroundKind !== shownBackgroundKind) {
		setShownBackgroundKind(backgroundKind);
		setBackgroundTab(backgroundKind);
	}
	// Bumped by every local change and every pushed snapshot, so the re-read after a
	// failed write can tell that something newer has landed since.
	const prefsRevision = useRef(0);
	// The preview block touched by a local edit breathes with an accent ring so the
	// user can see which part of the "will record" preview the setting belongs to.
	const [pulsingPreview, setPulsingPreview] = useState<ConfigSection | null>(null);
	const previewPulseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const pulsePreview = useCallback((target: ConfigSection) => {
		setPulsingPreview(target);
		if (previewPulseTimer.current) clearTimeout(previewPulseTimer.current);
		previewPulseTimer.current = setTimeout(() => setPulsingPreview(null), 900);
	}, []);
	const previewTargetForPatch = (patch: Partial<RecordingPrefsState>): ConfigSection | null => {
		if (
			"camEnabled" in patch ||
			"camDeviceId" in patch ||
			"camDeviceName" in patch ||
			"camBeautyEnabled" in patch ||
			"camBeautySmooth" in patch ||
			"camBeautyBrighten" in patch ||
			"camBeautyTone" in patch ||
			"camBeautySlim" in patch ||
			"camBeautyClarity" in patch ||
			"camShape" in patch ||
			"camRoundness" in patch ||
			"camMirrored" in patch ||
			"camBackgroundMode" in patch ||
			"camBackgroundBlur" in patch ||
			"camBackgroundWallpaper" in patch ||
			"camAvatarEnabled" in patch ||
			"camAvatarPackId" in patch ||
			"camAvatarSize" in patch ||
			"camCenterStageEnabled" in patch ||
			"camPortraitEnabled" in patch
		) {
			return "camera";
		}
		if (
			"micEnabled" in patch ||
			"micDeviceId" in patch ||
			"micDeviceName" in patch ||
			"micVoiceIsolation" in patch
		) {
			return "microphone";
		}
		if ("systemAudioEnabled" in patch) return "systemAudio";
		return null;
	};
	useEffect(() => {
		let cancelled = false;
		let receivedNewerSnapshot = false;
		const unsubscribe = window.electronAPI?.onRecordingPrefsChanged?.((next) => {
			receivedNewerSnapshot = true;
			prefsRevision.current += 1;
			if (!cancelled) setPrefsState(normalizedRecordingPrefs(next));
		});
		void window.electronAPI
			?.getRecordingPrefs?.()
			.then((p) => {
				if (!cancelled && !receivedNewerSnapshot && p) {
					setPrefsState(normalizedRecordingPrefs(p));
				}
			})
			.catch((err) => {
				// Bare ipcRenderer.invoke — rejects if the main handler throws. Keeping
				// DEFAULT_PREFS is a fine outcome; an unhandled rejection is not.
				console.warn("[rec-stage] failed to read the recording prefs:", err);
			});
		return () => {
			cancelled = true;
			unsubscribe?.();
		};
	}, []);
	useEffect(() => {
		const current = prefs.camBackgroundWallpaper;
		if (current && current.startsWith("data:")) {
			setUploadedBackgrounds((prev) => (prev.includes(current) ? prev : [current, ...prev]));
		}
	}, [prefs.camBackgroundWallpaper]);

	const handleBackgroundFile = (event: ChangeEvent<HTMLInputElement>) => {
		const file = event.target.files?.[0];
		event.target.value = "";
		if (!file) return;
		const supportedType = file.type.startsWith("image/");
		const supportedName = BACKGROUND_IMAGE_EXTENSIONS.some((extension) =>
			file.name.toLowerCase().endsWith(extension),
		);
		if (!supportedType && !supportedName) {
			toast.error(settingsT("background.unsupportedImage"));
			return;
		}
		const reader = new FileReader();
		reader.onload = () => {
			const dataUrl = typeof reader.result === "string" ? reader.result : "";
			if (!dataUrl) {
				toast.error(settingsT("background.imageReadFailed"));
				return;
			}
			void optimizeBackgroundImage(dataUrl)
				.then((optimized) => {
					setUploadedBackgrounds((prev) =>
						[optimized, ...prev.filter((item) => item !== optimized)].slice(
							0,
							MAX_UPLOADED_BACKGROUNDS,
						),
					);
					updatePrefs({ camBackgroundMode: "custom", camBackgroundWallpaper: optimized });
				})
				.catch(() => toast.error(settingsT("background.imageReadFailed")));
		};
		reader.onerror = () => toast.error(settingsT("background.imageReadFailed"));
		reader.readAsDataURL(file);
	};

	const updatePrefs = (patch: Partial<RecordingPrefsState>) => {
		const revision = ++prefsRevision.current;
		// The write is fired beside the optimistic patch rather than inside the updater:
		// an updater is expected to be pure, and React re-invokes it under StrictMode,
		// which sent every preference change twice.
		setPrefsState((prev) => ({ ...prev, ...patch }));
		// One camera look: when the recorder's settings are edited inside an open project
		// (editor Record mode), the project's camera look follows at once.
		const projectState = useProjectStore.getState();
		const openDoc = projectState.document;
		if (openDoc) {
			const editorPatch = editorCameraLookPatchFromRecordingPatch(
				patch,
				getEditorSettings(openDoc),
			);
			if (editorPatch) {
				const nextDoc = applySettingsPatch(openDoc, editorPatch);
				projectState.setDocument(nextDoc, { history: false });
				void projectState.saveDocument(nextDoc, { history: true, historyBase: openDoc });
			}
		}
		const previewTarget = previewTargetForPatch(patch);
		if (previewTarget) pulsePreview(previewTarget);
		void window.electronAPI?.setRecordingPrefs?.(patch).catch(async (err) => {
			console.warn("[rec-stage] failed to persist the recording prefs:", err);
			// Optimistic, then reconciled. The durable value is what the fresh-recording
			// import reads back when it decides whether to place zooms, so a rejected
			// write that left the patch on screen would have the user looking at Off
			// while the next take still gets decorated. Re-read rather than invert the
			// patch, and drop the answer if a pushed snapshot or a later change landed
			// meanwhile: either is newer than what this re-read can say.
			try {
				const current = await window.electronAPI?.getRecordingPrefs?.();
				if (current && revision === prefsRevision.current) {
					setPrefsState(normalizedRecordingPrefs(current));
				}
			} catch (readErr) {
				console.warn("[rec-stage] failed to re-read the recording prefs:", readErr);
			}
		});
	};

	// Through the HUD toggle's own check: a camera that cannot be opened is never stored as on.
	const toggleCamera = () => {
		if (prefs.camEnabled) {
			updatePrefs({ camEnabled: false });
			return;
		}
		void canTurnCameraOn(t)
			.then((ok) => {
				if (ok) updatePrefs({ camEnabled: true });
			})
			.catch((err) => {
				console.warn("[rec-stage] camera check failed:", err);
			});
	};

	// The same check as the HUD toggle: no input listed, never stored as on (#995).
	// A second click while the check runs takes the first one back: the last click wins.
	const micTurningOn = useRef(false);
	const toggleMicrophone = () => {
		if (prefs.micEnabled) {
			updatePrefs({ micEnabled: false });
			return;
		}
		if (micTurningOn.current) {
			micTurningOn.current = false;
			return;
		}
		micTurningOn.current = true;
		void canTurnMicrophoneOn(t)
			.then((ok) => {
				const wanted = micTurningOn.current;
				micTurningOn.current = false;
				if (ok && wanted) updatePrefs({ micEnabled: true });
			})
			.catch((err) => {
				micTurningOn.current = false;
				console.warn("[rec-stage] microphone check failed:", err);
			});
	};

	const micDevices = useMicrophoneDevices(
		prefs.micEnabled,
		prefs.micDeviceId ?? undefined,
		prefs.micDeviceName ?? undefined,
	);
	const camDevices = useCameraDevices(
		true,
		prefs.camDeviceId ?? undefined,
		prefs.camDeviceName ?? undefined,
	);

	// Seed the device hooks' local "selected" state from the persisted prefs
	// once devices are enumerated, so the dropdown reflects the last real
	// choice instead of the hook's own "first device" default.
	useEffect(() => {
		if (prefs.micDeviceId && micDevices.devices.some((d) => d.deviceId === prefs.micDeviceId)) {
			micDevices.setSelectedDeviceId(prefs.micDeviceId);
		}
	}, [prefs.micDeviceId, micDevices.devices, micDevices.setSelectedDeviceId]);
	useEffect(() => {
		if (prefs.camDeviceId && camDevices.devices.some((d) => d.deviceId === prefs.camDeviceId)) {
			camDevices.setSelectedDeviceId(prefs.camDeviceId);
		}
	}, [prefs.camDeviceId, camDevices.devices, camDevices.setSelectedDeviceId]);

	// Live proof the selected devices actually work — a level meter for mic,
	// a real <video> feed for camera — instead of just toggling a pref flag.
	const { level: micLevel } = useAudioLevelMeter({
		enabled: prefs.micEnabled && micDevices.isReady && micDevices.devices.length > 0,
		deviceId:
			micDevices.selectedDeviceId && micDevices.selectedDeviceId !== "default"
				? micDevices.selectedDeviceId
				: undefined,
	});
	const { stream: cameraStream, error: cameraError } = useCameraPreviewStream({
		enabled: prefs.camEnabled,
		deviceId: camDevices.selectedDeviceId || undefined,
	});
	const canSegmentCamera = useCanSegmentCamera();
	const effectiveBackgroundMode: CameraBackgroundMode =
		prefs.camEnabled && canSegmentCamera ? prefs.camBackgroundMode : "none";
	// macOS exposes system Background Replacement only through its own Video Effects UI;
	// show its state and open that panel rather than pretending to toggle it in-app.
	const [systemBackground, setSystemBackground] = useState<{ enabled: boolean } | null>(null);
	useEffect(() => {
		if (!prefs.camEnabled || !isMac()) {
			setSystemBackground(null);
			return;
		}
		let cancelled = false;
		const read = () => {
			void window.electronAPI
				?.getSystemVideoEffectsState?.()
				.then((state) => {
					if (cancelled) return;
					const value = state?.backgroundReplacementEnabled;
					setSystemBackground(typeof value === "boolean" ? { enabled: value } : null);
				})
				.catch(() => {
					if (!cancelled) setSystemBackground(null);
				});
		};
		read();
		window.addEventListener("focus", read);
		return () => {
			cancelled = true;
			window.removeEventListener("focus", read);
		};
	}, [prefs.camEnabled]);

	// ── capture source (screen/window) ──────────────────────────────
	const [source, setSource] = useState<ProcessedDesktopSource | null>(null);
	useEffect(() => {
		let cancelled = false;
		let receivedNewerSource = false;
		const unsubscribe = window.electronAPI?.onSelectedSourceChanged?.((next) => {
			receivedNewerSource = true;
			if (!cancelled) {
				setSource(next);
				pulsePreview("source");
			}
		});
		void window.electronAPI
			?.getSelectedSource?.()
			.then((next) => {
				if (!cancelled && !receivedNewerSource) setSource(next ?? null);
			})
			.catch((err) => {
				console.warn("[rec-stage] failed to read the selected source:", err);
			});
		return () => {
			cancelled = true;
			unsubscribe?.();
		};
	}, [pulsePreview]);
	// The "will record" preview shows the chosen screen/window, with the camera as a
	// picture-in-picture layer. The main process answers the source metadata without a
	// thumbnail, so ask the source list for a still of the same id whenever it changes.
	const [sourcePreview, setSourcePreview] = useState<string | null>(null);
	useEffect(() => {
		let cancelled = false;
		if (!source?.id || !window.electronAPI?.getSources) {
			setSourcePreview(null);
			return;
		}
		void window.electronAPI
			.getSources({
				types: ["screen", "window"],
				thumbnailSize: { width: 640, height: 360 },
				fetchWindowIcons: false,
			})
			.then((list) => {
				if (!cancelled) {
					setSourcePreview(list.find((item) => item.id === source.id)?.thumbnail ?? null);
				}
			})
			.catch((err) => {
				console.warn("[rec-stage] failed to load the source preview:", err);
				if (!cancelled) setSourcePreview(null);
			});
		return () => {
			cancelled = true;
		};
	}, [source?.id]);
	const sourceRowRef = useRef<HTMLDivElement | null>(null);
	const systemAudioRowRef = useRef<HTMLDivElement | null>(null);
	const microphoneRowRef = useRef<HTMLDivElement | null>(null);
	const cameraRowRef = useRef<HTMLDivElement | null>(null);
	// The section the user picked from the preview stays selected in the settings list;
	// a burst of flashes on selection draws the eye before the persistent accent remains.
	const [selectedSection, setSelectedSection] = useState<ConfigSection | null>(null);
	const [flashingSection, setFlashingSection] = useState<ConfigSection | null>(null);
	const flashStartTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	useEffect(
		() => () => {
			if (flashStartTimer.current) clearTimeout(flashStartTimer.current);
			if (flashTimer.current) clearTimeout(flashTimer.current);
			if (previewPulseTimer.current) clearTimeout(previewPulseTimer.current);
		},
		[],
	);
	// Clicking a part of the preview is a shortcut to its settings: scroll the left panel
	// to the matching row, select it, flash it a few times, and move focus into its control.
	const focusConfig = (section: ConfigSection) => {
		const ref =
			section === "source"
				? sourceRowRef
				: section === "systemAudio"
					? systemAudioRowRef
					: section === "microphone"
						? microphoneRowRef
						: cameraRowRef;
		const row = ref.current;
		if (!row) return;
		row.scrollIntoView?.({ behavior: "smooth", block: "center" });
		row.querySelector<HTMLElement>("button, select")?.focus({ preventScroll: true });
		setSelectedSection(section);
		if (flashStartTimer.current) clearTimeout(flashStartTimer.current);
		if (flashTimer.current) clearTimeout(flashTimer.current);
		setFlashingSection(null);
		flashStartTimer.current = setTimeout(() => {
			setFlashingSection(section);
			flashTimer.current = setTimeout(() => setFlashingSection(null), 1200);
		}, 0);
	};
	const rowClass = (base: string, section: ConfigSection, extra?: string) =>
		[
			styles[base],
			extra ? styles[extra] : "",
			selectedSection === section ? styles.recRowSelected : "",
			flashingSection === section ? styles.recRowHighlight : "",
		]
			.filter(Boolean)
			.join(" ");
	const [sourceModalOpen, setSourceModalOpen] = useState(false);
	const [sources, setSources] = useState<ProcessedDesktopSource[]>([]);
	const [loadingSources, setLoadingSources] = useState(false);
	const openSourceModal = async () => {
		// Prefer the app's own picker on every platform: first card is the whole screen
		// (selected by default), then the window thumbnails below. Fall back to the system
		// selector only when this process cannot list sources (e.g. screen permission not
		// granted yet), since the system picker owns that permission path.
		setLoadingSources(true);
		setSourceModalOpen(true);
		try {
			const list = await window.electronAPI?.getSources?.({
				types: ["screen", "window"],
				thumbnailSize: { width: 320, height: 180 },
				fetchWindowIcons: true,
			});
			if (!list || list.length === 0) {
				setSourceModalOpen(false);
				await window.electronAPI?.openSourceSelector?.();
				return;
			}
			setSources(list);
		} catch (err) {
			console.warn("[rec-stage] failed to list recording sources; using system picker:", err);
			setSourceModalOpen(false);
			await window.electronAPI?.openSourceSelector?.();
		} finally {
			setLoadingSources(false);
		}
	};
	const chooseSource = async (candidate: ProcessedDesktopSource) => {
		const result = await window.electronAPI?.selectSource?.(candidate);
		setSource(result ?? null);
		setSourceModalOpen(false);
		pulsePreview("source");
	};
	// ── recordings folder ───────────────────────────────────────────
	// Unknown without a main process to ask (browser mode): the row is then left out.
	const [recordingsDir, setRecordingsDir] = useState<{ path: string; isDefault: boolean } | null>(
		null,
	);
	useEffect(() => {
		let cancelled = false;
		void window.electronAPI
			?.getRecordingsDir?.()
			.then((info) => {
				if (!cancelled && info) setRecordingsDir(info);
			})
			.catch((err) => {
				console.warn("[rec-stage] failed to read the recordings folder:", err);
			});
		return () => {
			cancelled = true;
		};
	}, []);
	const [changingRecordingsDir, setChangingRecordingsDir] = useState(false);
	const changeRecordingsDir = async (
		change: () => Promise<{ success: boolean; canceled?: boolean }>,
	) => {
		setChangingRecordingsDir(true);
		try {
			const result = await change();
			if (result.success) {
				setRecordingsDir(await window.electronAPI.getRecordingsDir());
			} else if (!result.canceled) {
				toast.error(t("rec.recordingsFolderFailed"));
			}
		} catch (err) {
			console.warn("[rec-stage] failed to change the recordings folder:", err);
			toast.error(t("rec.recordingsFolderFailed"));
		} finally {
			setChangingRecordingsDir(false);
		}
	};
	const openRecordingsDir = async () => {
		try {
			const result = await window.electronAPI?.openRecordingsDir?.();
			if (!result?.success) {
				toast.error(t("rec.recordingsFolderOpenFailed"));
			}
		} catch (err) {
			console.warn("[rec-stage] failed to open the recordings folder:", err);
			toast.error(t("rec.recordingsFolderOpenFailed"));
		}
	};

	const recordingsFolderParts = recordingsDir ? splitFolderPath(recordingsDir.path) : null;

	const screenSources = sources.filter((s) => s.id.startsWith("screen:"));
	const windowSources = sources.filter((s) => s.id.startsWith("window:"));

	const editableCursor = prefs.cursorCaptureMode === "editable-overlay";
	const editableCursorAvailable = useEditableCursorAvailable();
	// Names for the switches: the row label is the accessible name, and `aria-checked` says
	// which state it is in. A switch named "On" or "Off" says which control it is nowhere.
	const rowLabels = useId();
	const rowLabelId = (row: string) => `${rowLabels}-${row}`;
	// macOS leaves the icons out of the capture; Windows covers them for the take. Linux
	// records through the portal, which offers neither, so the row would do nothing there.
	const platform = getPlatform();
	const desktopIconsHint =
		platform === "darwin"
			? t("rec.hideDesktopIconsHintMac")
			: platform === "win32"
				? t("rec.hideDesktopIconsHintWindows")
				: null;
	// Same answer as the HUD, from the same place. This stage used to decide for
	// itself and always showed a picker, so the same build hid the choice on the
	// HUD and demanded it here.
	const portalOwnsSource = usePortalOwnsSource();
	const camRoundnessPercent = Math.round(
		(prefs.camShape === "circle" ? 1 : prefs.camRoundness) * 100,
	);
	const camAvatarSizePercent = Math.round(prefs.camAvatarSize * 100);
	const sourceLabel = portalOwnsSource
		? t("rec.systemPicker")
		: (source?.name ?? t("rec.selectSource"));

	return (
		<div className={styles.recStage}>
			<div className={styles.recCols}>
				<div className={styles.recPanel}>
					<div className={styles.recGroupLabel}>{t("rec.groups.screen")}</div>
					{/* No source row on Linux: `SelectSources` has no parameter naming
					    a source, so this picker could not steer the capture — it only
					    raised a second portal dialog, via `desktopCapturer.getSources()`,
					    whose grant was discarded. The compositor's own picker decides,
					    and it appears when recording starts. */}
					{portalOwnsSource ? (
						<div
							ref={sourceRowRef}
							className={rowClass("recRow", "source")}
							data-testid="rec-row-source"
						>
							<div className={styles.recRowLabel}>
								<MonitorSmartphone size={15} />
								{t("rec.source")}
								<RecHelp title={t("rec.source")} helpKey="source" />
							</div>
							{/* Muted TEXT, not a styled-down button. Keeping the button's
							    class on a span left it looking pressable — border, pill,
							    hover state — which promises an interaction that cannot
							    exist here. This row states what will happen; it is not a
							    control. */}
							<span className={styles.recRowMuted}>{sourceLabel}</span>
						</div>
					) : (
						<div
							ref={sourceRowRef}
							className={rowClass("recRow", "source")}
							data-testid="rec-row-source"
						>
							<div className={styles.recRowLabel}>
								<MonitorSmartphone size={15} />
								{t("rec.source")}
								<RecHelp title={t("rec.source")} helpKey="source" />
							</div>
							<button
								type="button"
								className={styles.recRowSourceBtn}
								onClick={() => void openSourceModal()}
							>
								{sourceLabel}
								<ChevronDown size={13} style={{ opacity: 0.6 }} />
							</button>
						</div>
					)}

					<div className={styles.recGroupLabel}>{t("rec.groups.audio")}</div>
					<div
						ref={systemAudioRowRef}
						className={rowClass("recRow", "systemAudio")}
						data-testid="rec-row-system-audio"
					>
						<div id={rowLabelId("systemAudio")} className={styles.recRowLabel}>
							{prefs.systemAudioEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
							{t("rec.systemAudio")}
							<RecHelp title={t("rec.systemAudio")} helpKey="systemAudio" />
						</div>
						{/* "System audio" is jargon for what the computer plays: the one row whose label
						    alone does not say what it records. The row tooltips open above their pill: to
						    the left they would sit on the label being read, and below the last row they
						    would cover Start recording. */}
						<Tooltip content={t("rec.systemAudioTip")} side="top">
							<RecSwitch
								checked={prefs.systemAudioEnabled}
								labelledBy={rowLabelId("systemAudio")}
								onToggle={() => updatePrefs({ systemAudioEnabled: !prefs.systemAudioEnabled })}
							/>
						</Tooltip>
					</div>

					{canRecordMicrophone() ? (
						<div
							ref={microphoneRowRef}
							className={rowClass("recRow", "microphone")}
							data-testid="rec-row-microphone"
						>
							<div id={rowLabelId("microphone")} className={styles.recRowLabel}>
								{prefs.micEnabled ? <MicOn size={15} /> : <MicOff size={15} />}
								{t("rec.microphone")}
								<RecHelp title={t("rec.microphone")} helpKey="microphone" />
							</div>
							<div className={styles.recRowControl}>
								{prefs.micEnabled ? (
									micDevices.isLoading || !micDevices.isReady ? (
										<span className={styles.recRowMuted}>
											<Loader2 size={13} className="animate-spin" />
											{t("rec.loading")}
										</span>
									) : micDevices.error ? (
										<span className={styles.recRowMuted} title={micDevices.error}>
											{t("rec.microphoneUnavailable")}
										</span>
									) : micDevices.devices.length === 0 ? (
										<span className={styles.recRowMuted}>{t("rec.noMicrophoneFound")}</span>
									) : (
										<select
											className={styles.recSelect}
											value={micDevices.selectedDeviceId}
											onChange={(e) => {
												const deviceId = e.target.value;
												micDevices.setSelectedDeviceId(deviceId);
												// The label travels with the id: the native Windows
												// helper selects a microphone by NAME, and records the
												// Windows default endpoint when it is missing.
												updatePrefs({
													micDeviceId: deviceId,
													micDeviceName:
														micDevices.devices.find((d) => d.deviceId === deviceId)?.label ?? null,
												});
											}}
										>
											{micDevices.devices.map((d) => (
												<option key={d.deviceId} value={d.deviceId}>
													{d.label}
												</option>
											))}
										</select>
									)
								) : null}
								<RecSwitch
									checked={prefs.micEnabled}
									labelledBy={rowLabelId("microphone")}
									onToggle={toggleMicrophone}
								/>
							</div>
						</div>
					) : null}

					{prefs.micEnabled && isMac() ? (
						<div className={`${styles.recRow} ${styles.recSubRow}`}>
							<div id={rowLabelId("voiceIsolation")} className={styles.recRowLabel}>
								<AudioLines size={15} />
								{t("rec.voiceIsolation")}
								<RecHelp title={t("rec.voiceIsolation")} helpKey="voiceIsolation" />
							</div>
							<RecSwitch
								checked={prefs.micVoiceIsolation}
								testId="rec-voice-isolation-button"
								labelledBy={rowLabelId("voiceIsolation")}
								onToggle={() => updatePrefs({ micVoiceIsolation: !prefs.micVoiceIsolation })}
							/>
						</div>
					) : null}

					<div className={styles.recGroupLabel}>{t("rec.groups.camera")}</div>
					<div
						ref={cameraRowRef}
						className={rowClass("recRow", "camera")}
						data-testid="rec-row-camera"
					>
						<div id={rowLabelId("camera")} className={styles.recRowLabel}>
							{prefs.camEnabled ? <Camera size={15} /> : <CameraOff size={15} />}
							{t("rec.camera")}
							<RecHelp title={t("rec.camera")} helpKey="camera" />
						</div>
						<div className={styles.recRowControl}>
							{prefs.camEnabled ? (
								camDevices.isLoading ? (
									<span className={styles.recRowMuted}>
										<Loader2 size={13} className="animate-spin" />
										{t("rec.loading")}
									</span>
								) : camDevices.devices.length === 0 ? (
									<span className={styles.recRowMuted}>{t("rec.noCameraFound")}</span>
								) : (
									<select
										className={styles.recSelect}
										value={camDevices.selectedDeviceId}
										onChange={(e) => {
											const deviceId = e.target.value;
											camDevices.setSelectedDeviceId(deviceId);
											updatePrefs({
												camDeviceId: deviceId,
												camDeviceName:
													camDevices.devices.find((d) => d.deviceId === deviceId)?.label ?? null,
											});
										}}
									>
										{camDevices.devices.map((d) => (
											<option key={d.deviceId} value={d.deviceId}>
												{d.label}
											</option>
										))}
									</select>
								)
							) : null}
							<RecSwitch
								checked={prefs.camEnabled}
								labelledBy={rowLabelId("camera")}
								onToggle={toggleCamera}
							/>
						</div>
					</div>

					{prefs.camEnabled ? (
						<div className={`${styles.recRow} ${styles.recSubRow}`}>
							<div id={rowLabelId("beauty")} className={styles.recRowLabel}>
								<Sparkles size={15} />
								{t("rec.beauty")}
								<RecHelp title={t("rec.beauty")} helpKey="beauty" />
							</div>
							<RecSwitch
								checked={prefs.camBeautyEnabled}
								testId="rec-beauty-button"
								labelledBy={rowLabelId("beauty")}
								onToggle={() => updatePrefs({ camBeautyEnabled: !prefs.camBeautyEnabled })}
							/>
						</div>
					) : null}

					{prefs.camEnabled && prefs.camBeautyEnabled ? (
						<>
							{(
								[
									["camBeautySmooth", "webcamBeautySmooth"],
									["camBeautyBrighten", "webcamBeautyBrighten"],
									["camBeautyTone", "webcamBeautyTone"],
									["camBeautySlim", "webcamBeautySlim"],
									["camBeautyClarity", "webcamBeautyClarity"],
								] as const
							).map(([prefKey, labelKey]) => {
								const value = Math.round(prefs[prefKey] * 100);
								return (
									<div key={prefKey} className={`${styles.recRow} ${styles.recSubRow}`}>
										<div className={styles.recRowLabel}>
											<Circle size={15} />
											{settingsT(`layout.${labelKey}`)}
											<RecHelp
												title={settingsT(`layout.${labelKey}`)}
												helpKey="beauty"
												testId={`rec-help-${labelKey}`}
											/>
										</div>
										<div className={styles.recRowControl}>
											<input
												type="range"
												min={0}
												max={100}
												step={1}
												data-testid={`rec-${prefKey}`}
												className={styles.recRange}
												style={{ "--range-progress": `${value}%` } as CSSProperties}
												aria-label={settingsT(`layout.${labelKey}`)}
												value={value}
												onChange={(event) =>
													updatePrefs({ [prefKey]: Number(event.target.value) / 100 })
												}
											/>
											<span className={styles.recRangeValue}>{value}%</span>
										</div>
									</div>
								);
							})}
						</>
					) : null}

					{prefs.camEnabled ? (
						<>
							<div className={`${styles.recRow} ${styles.recSubRow}`}>
								<div id={rowLabelId("camShape")} className={styles.recRowLabel}>
									<Square size={15} />
									{t("rec.cameraShape")}
									<RecHelp title={t("rec.cameraShape")} helpKey="cameraShape" />
								</div>
								<div
									className={styles.recShapeGroup}
									role="group"
									aria-labelledby={rowLabelId("camShape")}
								>
									<button
										type="button"
										data-testid="rec-cam-shape-square"
										className={`${styles.recToggleBtn}${prefs.camShape === "square" ? ` ${styles.on}` : ""}`}
										aria-pressed={prefs.camShape === "square"}
										onClick={() => updatePrefs({ camShape: "square" })}
									>
										{t("rec.square")}
									</button>
									<button
										type="button"
										data-testid="rec-cam-shape-circle"
										className={`${styles.recToggleBtn}${prefs.camShape === "circle" ? ` ${styles.on}` : ""}`}
										aria-pressed={prefs.camShape === "circle"}
										onClick={() => updatePrefs({ camShape: "circle" })}
									>
										{t("rec.circle")}
									</button>
								</div>
							</div>
							<div className={`${styles.recRow} ${styles.recSubRow}`}>
								<div id={rowLabelId("camRoundness")} className={styles.recRowLabel}>
									<Circle size={15} />
									{t("rec.cameraRoundness")}
									<RecHelp title={t("rec.cameraRoundness")} helpKey="cameraRoundness" />
								</div>
								<div className={styles.recRowControl}>
									<input
										type="range"
										min={0}
										max={100}
										step={1}
										data-testid="rec-cam-roundness"
										className={styles.recRange}
										style={{ "--range-progress": `${camRoundnessPercent}%` } as CSSProperties}
										aria-labelledby={rowLabelId("camRoundness")}
										disabled={prefs.camShape === "circle"}
										value={camRoundnessPercent}
										onChange={(event) =>
											updatePrefs({ camRoundness: Number(event.target.value) / 100 })
										}
									/>
									<span className={styles.recRangeValue}>{camRoundnessPercent}%</span>
								</div>
							</div>
							{isMac() && prefs.experimentalVirtualAvatarEnabled ? (
								<>
									<div className={`${styles.recRow} ${styles.recSubRow}`}>
										<div id={rowLabelId("cameraAvatar")} className={styles.recRowLabel}>
											<UserRound size={15} />
											{settingsT("layout.webcamAvatar")}
											<RecHelp title={settingsT("layout.webcamAvatar")} helpKey="cameraAvatar" />
										</div>
										<RecSwitch
											checked={prefs.camAvatarEnabled}
											testId="rec-camera-avatar-button"
											labelledBy={rowLabelId("cameraAvatar")}
											onToggle={() => updatePrefs({ camAvatarEnabled: !prefs.camAvatarEnabled })}
										/>
									</div>
									{prefs.camAvatarEnabled ? (
										<>
											<div className={`${styles.recRow} ${styles.recSubRow}`}>
												<div id={rowLabelId("cameraAvatarSize")} className={styles.recRowLabel}>
													<Circle size={15} />
													{settingsT("layout.webcamAvatarSize")}
													<RecHelp
														title={settingsT("layout.webcamAvatarSize")}
														helpKey="cameraAvatarSize"
													/>
												</div>
												<div className={styles.recRowControl}>
													<input
														type="range"
														min={60}
														max={180}
														step={1}
														data-testid="rec-camera-avatar-size"
														className={styles.recRange}
														style={
															{
																"--range-progress": `${((camAvatarSizePercent - 60) / 120) * 100}%`,
															} as CSSProperties
														}
														aria-labelledby={rowLabelId("cameraAvatarSize")}
														value={camAvatarSizePercent}
														onChange={(event) =>
															updatePrefs({ camAvatarSize: Number(event.target.value) / 100 })
														}
													/>
													<span className={styles.recRangeValue}>{camAvatarSizePercent}%</span>
												</div>
											</div>
											<div
												className={`${styles.recRow} ${styles.recSubRow} ${styles.recFolderRow}`}
											>
												<div className={styles.recRowLabel}>
													<Sparkles size={15} />
													{settingsT("layout.webcamAvatarPack")}
													<RecHelp
														title={settingsT("layout.webcamAvatarPack")}
														helpKey="cameraAvatarPack"
													/>
												</div>
												<AvatarPackPicker
													value={prefs.camAvatarPackId}
													className={styles.recAvatarPackPicker}
													onChange={(packId) => updatePrefs({ camAvatarPackId: packId })}
												/>
											</div>
										</>
									) : null}
								</>
							) : null}
							{canSegmentCamera ? (
								<>
									<div className={`${styles.recRow} ${styles.recSubRow}`}>
										<div id={rowLabelId("camBackground")} className={styles.recRowLabel}>
											<Palette size={15} />
											{t("rec.cameraBackground")}
											<RecHelp title={t("rec.cameraBackground")} helpKey="cameraBackground" />
										</div>
										<div
											className={styles.recShapeGroup}
											role="group"
											aria-labelledby={rowLabelId("camBackground")}
										>
											{(["none", "blur", "custom"] as const).map((mode) => (
												<button
													key={mode}
													type="button"
													data-testid={`rec-cam-bg-${mode}`}
													className={`${styles.recToggleBtn}${prefs.camBackgroundMode === mode ? ` ${styles.on}` : ""}`}
													aria-pressed={prefs.camBackgroundMode === mode}
													onClick={() => updatePrefs({ camBackgroundMode: mode })}
												>
													{t(`rec.cameraBackgroundModes.${mode}`)}
												</button>
											))}
										</div>
									</div>
									{prefs.camBackgroundMode === "blur" ? (
										<div className={`${styles.recRow} ${styles.recSubRow}`}>
											<div id={rowLabelId("camBgBlur")} className={styles.recRowLabel}>
												<Circle size={15} />
												{t("rec.cameraBackgroundBlur")}
												<RecHelp
													title={t("rec.cameraBackgroundBlur")}
													helpKey="cameraBackgroundBlur"
												/>
											</div>
											<div className={styles.recRowControl}>
												<input
													type="range"
													min={0}
													max={100}
													step={1}
													data-testid="rec-cam-bg-blur"
													className={styles.recRange}
													style={
														{
															"--range-progress": `${Math.round(prefs.camBackgroundBlur * 100)}%`,
														} as CSSProperties
													}
													aria-labelledby={rowLabelId("camBgBlur")}
													value={Math.round(prefs.camBackgroundBlur * 100)}
													onChange={(event) =>
														updatePrefs({ camBackgroundBlur: Number(event.target.value) / 100 })
													}
												/>
												<span className={styles.recRangeValue}>
													{Math.round(prefs.camBackgroundBlur * 100)}%
												</span>
											</div>
										</div>
									) : null}
									{prefs.camBackgroundMode === "custom" ? (
										<div
											className={`${styles.recRow} ${styles.recSubRow} ${styles.recBackgroundRow}`}
										>
											<div className={styles.recRowLabel}>
												<Palette size={15} />
												{t("rec.cameraBackgroundWallpaper")}
												<RecHelp
													title={t("rec.cameraBackgroundWallpaper")}
													helpKey="cameraBackgroundWallpaper"
												/>
											</div>
											<div className={styles.recBackgroundControls}>
												<div
													className={styles.recShapeGroup}
													role="tablist"
													aria-label={t("rec.cameraBackgroundWallpaper")}
												>
													{(["color", "gradient", "image"] as const).map((tab) => (
														<button
															key={tab}
															type="button"
															role="tab"
															data-testid={`rec-cam-bg-tab-${tab}`}
															aria-selected={backgroundTab === tab}
															className={`${styles.recToggleBtn}${backgroundTab === tab ? ` ${styles.on}` : ""}`}
															onClick={() => setBackgroundTab(tab)}
														>
															{t(`rec.cameraBackgroundTabs.${tab}`)}
														</button>
													))}
												</div>
												<div
													className={styles.recSwatches}
													role="group"
													aria-label={t("rec.cameraBackgroundWallpaper")}
												>
													{backgroundTab === "color" ? (
														RECORDING_BG_COLORS.map((color, index) => {
															const selected = prefs.camBackgroundWallpaper === color;
															return (
																<button
																	key={color}
																	type="button"
																	data-testid={`rec-cam-bg-color-${index}`}
																	className={`${styles.recSwatch}${selected ? ` ${styles.recSwatchActive}` : ""}`}
																	style={{ backgroundColor: color }}
																	aria-label={color}
																	aria-pressed={selected}
																	onClick={() => updatePrefs({ camBackgroundWallpaper: color })}
																/>
															);
														})
													) : backgroundTab === "gradient" ? (
														RECORDING_BG_GRADIENTS.map((gradient, index) => {
															const selected = prefs.camBackgroundWallpaper === gradient;
															return (
																<button
																	key={gradient}
																	type="button"
																	data-testid={`rec-cam-bg-gradient-${index}`}
																	className={`${styles.recSwatch}${selected ? ` ${styles.recSwatchActive}` : ""}`}
																	style={{ background: gradient }}
																	aria-label={t("rec.cameraBackgroundGradientOption", {
																		index: index + 1,
																	})}
																	aria-pressed={selected}
																	onClick={() =>
																		updatePrefs({
																			camBackgroundWallpaper: gradient,
																		})
																	}
																/>
															);
														})
													) : (
														<>
															<button
																type="button"
																data-testid="rec-cam-bg-upload"
																className={`${styles.recSwatch} ${styles.recSwatchUpload}`}
																aria-label={t("rec.cameraBackgroundCustomImage")}
																title={t("rec.cameraBackgroundCustomImage")}
																onClick={() => backgroundFileInput.current?.click()}
															>
																<Plus size={14} />
															</button>
															{uploadedBackgrounds.map((url, index) => {
																const selected = prefs.camBackgroundWallpaper === url;
																return (
																	<button
																		key={`uploaded-${index}`}
																		type="button"
																		data-testid={`rec-cam-bg-uploaded-${index}`}
																		className={`${styles.recSwatch}${selected ? ` ${styles.recSwatchActive}` : ""}`}
																		style={{
																			backgroundImage: `url(${url})`,
																		}}
																		aria-label={t("rec.cameraBackgroundUploadedOption", {
																			index: index + 1,
																		})}
																		aria-pressed={selected}
																		onClick={() =>
																			updatePrefs({
																				camBackgroundMode: "custom",
																				camBackgroundWallpaper: url,
																			})
																		}
																	/>
																);
															})}
															{WALLPAPER_PATHS.map((path, index) => {
																const selected = prefs.camBackgroundWallpaper === path;
																return (
																	<button
																		key={path}
																		type="button"
																		data-testid={`rec-cam-bg-wallpaper-${index}`}
																		className={`${styles.recSwatch}${selected ? ` ${styles.recSwatchActive}` : ""}`}
																		style={{
																			backgroundImage: `url(${getAssetPath(WALLPAPER_THUMB_PATHS[index])})`,
																		}}
																		aria-label={t("rec.cameraBackgroundWallpaperOption", {
																			index: index + 1,
																		})}
																		aria-pressed={selected}
																		onClick={() =>
																			updatePrefs({
																				camBackgroundWallpaper: path,
																			})
																		}
																	/>
																);
															})}
														</>
													)}
												</div>
											</div>
											<input
												ref={backgroundFileInput}
												type="file"
												accept={BACKGROUND_IMAGE_ACCEPT}
												data-testid="rec-cam-bg-file"
												style={{ display: "none" }}
												onChange={handleBackgroundFile}
											/>
										</div>
									) : null}
								</>
							) : null}
						</>
					) : null}

					{prefs.camEnabled && isMac() ? (
						<>
							<div className={`${styles.recRow} ${styles.recSubRow}`}>
								<div id={rowLabelId("centerStage")} className={styles.recRowLabel}>
									<ScanFace size={15} />
									{t("rec.centerStage")}
									<RecHelp title={t("rec.centerStage")} helpKey="centerStage" />
								</div>
								<RecSwitch
									checked={prefs.camCenterStageEnabled}
									testId="rec-center-stage-button"
									labelledBy={rowLabelId("centerStage")}
									onToggle={() =>
										updatePrefs({ camCenterStageEnabled: !prefs.camCenterStageEnabled })
									}
								/>
							</div>
							<div className={`${styles.recRow} ${styles.recSubRow}`}>
								<div id={rowLabelId("portrait")} className={styles.recRowLabel}>
									<UserRound size={15} />
									{t("rec.portraitEffect")}
									<RecHelp title={t("rec.portraitEffect")} helpKey="portraitEffect" />
								</div>
								<RecSwitch
									checked={prefs.camPortraitEnabled}
									testId="rec-portrait-button"
									labelledBy={rowLabelId("portrait")}
									onToggle={() => updatePrefs({ camPortraitEnabled: !prefs.camPortraitEnabled })}
								/>
							</div>
							{systemBackground ? (
								<div className={`${styles.recRow} ${styles.recSubRow}`}>
									<div className={styles.recRowLabel}>
										<Sparkles size={15} />
										{t("rec.systemBackground")}
										<RecHelp title={t("rec.systemBackground")} helpKey="systemBackground" />
									</div>
									<div className={styles.recRowControl}>
										<span className={styles.recRowMuted}>
											{systemBackground.enabled
												? t("rec.systemBackgroundOn")
												: t("rec.systemBackgroundOff")}
										</span>
										<button
											type="button"
											data-testid="rec-system-background-button"
											className={styles.recToggleBtn}
											onClick={() => {
												void window.electronAPI?.showSystemVideoEffects?.();
											}}
										>
											{t("rec.openSystemVideoEffects")}
										</button>
									</div>
								</div>
							) : null}
						</>
					) : null}

					<div className={styles.recGroupLabel}>{t("rec.groups.other")}</div>
					<div className={styles.recRow}>
						<div id={rowLabelId("autoStartRecording")} className={styles.recRowLabel}>
							<Play size={15} />
							{t("rec.autoStartRecording")}
							<RecHelp title={t("rec.autoStartRecording")} helpKey="autoStartRecording" />
						</div>
						<Tooltip content={t("rec.autoStartRecordingTip")} side="top">
							<RecSwitch
								checked={prefs.autoStartRecording}
								testId="rec-auto-start-button"
								labelledBy={rowLabelId("autoStartRecording")}
								onToggle={() => updatePrefs({ autoStartRecording: !prefs.autoStartRecording })}
							/>
						</Tooltip>
					</div>
					<div className={styles.recRow}>
						<div id={rowLabelId("countdown")} className={styles.recRowLabel}>
							<Timer size={15} />
							{t("rec.countdown")}
							<RecHelp title={t("rec.countdown")} helpKey="countdown" />
						</div>
						<Tooltip content={t("rec.countdownTip")} side="top">
							<div className={styles.recRowControl}>
								<input
									type="range"
									min={0}
									max={10}
									step={1}
									data-testid="rec-countdown-seconds"
									className={styles.recRange}
									style={
										{
											"--range-progress": `${(prefs.countdownSeconds / 10) * 100}%`,
										} as CSSProperties
									}
									aria-labelledby={rowLabelId("countdown")}
									value={prefs.countdownSeconds}
									onChange={(event) =>
										updatePrefs({ countdownSeconds: Number(event.target.value) })
									}
								/>
								<span className={styles.recRangeValue}>
									{t("rec.countdownValue", { count: prefs.countdownSeconds })}
								</span>
							</div>
						</Tooltip>
					</div>
					<div className={styles.recRow}>
						<div id={rowLabelId("countdownSound")} className={styles.recRowLabel}>
							<Volume2 size={15} />
							{t("rec.countdownSound")}
							<RecHelp title={t("rec.countdownSound")} helpKey="countdownSound" />
						</div>
						<Tooltip content={t("rec.countdownSoundTip")} side="top">
							<RecSwitch
								checked={prefs.countdownSoundEnabled}
								testId="rec-countdown-sound-button"
								labelledBy={rowLabelId("countdownSound")}
								onToggle={() =>
									updatePrefs({ countdownSoundEnabled: !prefs.countdownSoundEnabled })
								}
							/>
						</Tooltip>
					</div>
					{prefs.countdownSoundEnabled ? (
						<div className={`${styles.recRow} ${styles.recSubRow}`}>
							<div id={rowLabelId("countdownSoundVolume")} className={styles.recRowLabel}>
								{t("rec.countdownSoundVolume")}
							</div>
							<Tooltip content={t("rec.countdownSoundVolumeTip")} side="top">
								<div className={styles.recRowControl}>
									<input
										type="range"
										min={0}
										max={100}
										step={5}
										data-testid="rec-countdown-sound-volume"
										className={styles.recRange}
										style={
											{
												"--range-progress": `${Math.round(prefs.countdownSoundVolume * 100)}%`,
											} as CSSProperties
										}
										aria-labelledby={rowLabelId("countdownSoundVolume")}
										value={Math.round(prefs.countdownSoundVolume * 100)}
										onChange={(event) =>
											updatePrefs({
												countdownSoundVolume: Number(event.target.value) / 100,
											})
										}
									/>
									<span className={styles.recRangeValue}>
										{Math.round(prefs.countdownSoundVolume * 100)}%
									</span>
								</div>
							</Tooltip>
						</div>
					) : null}
					{/* Without its native helper the browser records, and it always draws the system cursor
					    into the video: there is nothing to switch, so neither this row nor Auto-zoom, which
					    reads what the editable cursor records, is shown. Same rule as the HUD's button. */}
					{editableCursorAvailable ? (
						<div className={styles.recRow}>
							<div id={rowLabelId("cursor")} className={styles.recRowLabel}>
								<MousePointer2 size={15} />
								{t("rec.editableCursor")}
								<RecHelp title={t("rec.editableCursor")} helpKey="editableCursor" />
							</div>
							<Tooltip content={t("rec.editableCursorTip")} side="top">
								<RecSwitch
									checked={editableCursor}
									labelledBy={rowLabelId("cursor")}
									onToggle={() =>
										updatePrefs({
											cursorCaptureMode: editableCursor ? "system" : "editable-overlay",
										})
									}
								/>
							</Tooltip>
						</div>
					) : null}

					{/* Auto-zoom places zooms from the cursor telemetry the editable-overlay mode
					    writes. The system cursor writes none, so the row is not offered there. */}
					{editableCursorAvailable && editableCursor ? (
						<div className={styles.recRow}>
							<div id={rowLabelId("autoZoom")} className={styles.recRowLabel}>
								<ZoomIn size={15} />
								{t("rec.autoZoom")}
								<RecHelp title={t("rec.autoZoom")} helpKey="autoZoom" />
							</div>
							<RecSwitch
								checked={prefs.autoZoomEnabled}
								testId="rec-auto-zoom-button"
								labelledBy={rowLabelId("autoZoom")}
								onToggle={() => updatePrefs({ autoZoomEnabled: !prefs.autoZoomEnabled })}
							/>
						</div>
					) : null}

					<div className={styles.recRow}>
						<div id={rowLabelId("autoTranscribe")} className={styles.recRowLabel}>
							<Captions size={15} />
							{t("rec.autoTranscribe")}
							<RecHelp title={t("rec.autoTranscribe")} helpKey="autoTranscribe" />
						</div>
						<Tooltip content={t("rec.autoTranscribeTip")} side="top">
							<RecSwitch
								checked={autoTranscribe}
								testId="rec-auto-transcribe-button"
								labelledBy={rowLabelId("autoTranscribe")}
								onToggle={() => setAutoTranscribe(!autoTranscribe)}
							/>
						</Tooltip>
					</div>

					{desktopIconsHint ? (
						<div className={styles.recRow}>
							<div id={rowLabelId("hideDesktopIcons")} className={styles.recRowLabel}>
								<LayoutGrid size={15} />
								{t("rec.hideDesktopIcons")}
								<RecHelp title={t("rec.hideDesktopIcons")} helpKey="hideDesktopIcons" />
							</div>
							<Tooltip content={desktopIconsHint} side="top">
								<RecSwitch
									checked={prefs.hideDesktopIcons}
									labelledBy={rowLabelId("hideDesktopIcons")}
									onToggle={() => updatePrefs({ hideDesktopIcons: !prefs.hideDesktopIcons })}
								/>
							</Tooltip>
						</div>
					) : null}

					{recordingsDir && recordingsFolderParts ? (
						<div className={`${styles.recRow} ${styles.recFolderRow}`}>
							<div className={styles.recFolderTop}>
								<div className={styles.recRowLabel}>
									<FolderOpen size={15} />
									{t("rec.recordingsFolder")}
									<RecHelp title={t("rec.recordingsFolder")} helpKey="recordingsFolder" />
								</div>
								<div className={styles.recFolderActions}>
									{recordingsDir.isDefault ? null : (
										<button
											type="button"
											className={styles.recFolderResetBtn}
											disabled={changingRecordingsDir}
											onClick={() =>
												void changeRecordingsDir(() => window.electronAPI.resetRecordingsDir())
											}
										>
											{t("rec.resetRecordingsFolder")}
										</button>
									)}
									<button
										type="button"
										className={styles.recFolderActionBtn}
										onClick={() => void openRecordingsDir()}
									>
										{t("rec.openRecordingsFolder")}
									</button>
									<button
										type="button"
										className={`${styles.recFolderActionBtn} ${styles.recFolderChooseBtn}`}
										disabled={changingRecordingsDir}
										onClick={() =>
											void changeRecordingsDir(() => window.electronAPI.chooseRecordingsDir())
										}
									>
										{t("rec.chooseRecordingsFolder")}
									</button>
								</div>
							</div>
							{/* The path itself is the picker trigger: head truncates with an ellipsis,
							    while the separator and final folder name stay pinned and emphasised. */}
							<button
								type="button"
								data-testid="rec-recordings-folder-path"
								className={styles.recFolderPath}
								title={recordingsDir.path}
								aria-label={recordingsDir.path}
								disabled={changingRecordingsDir}
								onClick={() =>
									void changeRecordingsDir(() => window.electronAPI.chooseRecordingsDir())
								}
							>
								<span className={styles.recFolderPathHead}>{recordingsFolderParts.head}</span>
								<span className={styles.recFolderPathSep}>{recordingsFolderParts.separator}</span>
								<span data-testid="rec-recordings-folder-name" className={styles.recFolderPathTail}>
									{recordingsFolderParts.tail}
								</span>
							</button>
						</div>
					) : null}
				</div>
				<div className={styles.recPreviewCol}>
					<div className={styles.recPreviewTitle}>{t("rec.preview")}</div>
					<div
						className={`${styles.recPreviewFrame}${pulsingPreview === "source" ? ` ${styles.recPreviewPulse}` : ""}`}
						data-testid="rec-preview-frame"
						data-preview-active={pulsingPreview === "source" ? "true" : undefined}
					>
						<button
							type="button"
							className={styles.recSourcePreviewButton}
							data-testid="rec-preview-source"
							aria-label={`${t("rec.preview")} · ${t("rec.source")}`}
							onClick={() => focusConfig("source")}
						>
							{sourcePreview ? (
								<img src={sourcePreview} alt="" className={styles.recSourcePreviewImage} />
							) : (
								<div className={styles.recPreviewPlaceholder}>
									<MonitorSmartphone size={28} />
									<span>{sourceLabel}</span>
								</div>
							)}
						</button>
						<button
							type="button"
							className={styles.recBadge}
							data-testid="rec-preview-source-badge"
							aria-label={`${t("rec.preview")} · ${t("rec.source")}`}
							onClick={() => focusConfig("source")}
						>
							<span className={styles.recDot} aria-hidden />
							<span>{sourceLabel}</span>
						</button>
						{prefs.camEnabled ? (
							<button
								type="button"
								className={`${styles.recCameraPip}${pulsingPreview === "camera" ? ` ${styles.recPreviewPulse}` : ""}`}
								data-testid="rec-preview-camera"
								data-preview-active={pulsingPreview === "camera" ? "true" : undefined}
								aria-label={`${t("rec.preview")} · ${t("rec.camera")}`}
								style={{
									borderRadius: cameraPreviewBorderRadius(prefs.camShape, prefs.camRoundness),
									...(isMac() &&
									prefs.experimentalVirtualAvatarEnabled &&
									prefs.camAvatarEnabled &&
									prefs.camBackgroundMode === "custom"
										? wallpaperStyle(prefs.camBackgroundWallpaper ?? "")
										: {}),
								}}
								onClick={() => focusConfig("camera")}
							>
								{cameraStream ? (
									<CameraBackgroundPreview
										stream={cameraStream}
										mode={effectiveBackgroundMode}
										blurIntensity={prefs.camBackgroundBlur}
										wallpaper={prefs.camBackgroundWallpaper ?? WALLPAPER_PATHS[0]}
										mirrored={prefs.camMirrored}
										style={{ position: "absolute", inset: 0 }}
										videoStyle={{
											filter: beautyPreviewFilter(cameraLookFromRecordingPrefs(prefs)),
										}}
									/>
								) : isMac() && prefs.experimentalVirtualAvatarEnabled && prefs.camAvatarEnabled ? (
									<AvatarPreview
										packId={prefs.camAvatarPackId}
										size={prefs.camAvatarSize}
										backdrop={prefs.camBackgroundMode !== "custom"}
										style={{
											position: "absolute",
											inset: 0,
											width: "100%",
											height: "100%",
											transform: prefs.camMirrored ? "scaleX(-1)" : undefined,
										}}
									/>
								) : cameraError ? (
									<div className={styles.recCameraPipFallback} title={t("rec.cameraAccessError")}>
										<CameraOff size={18} />
									</div>
								) : (
									<div className={styles.recCameraPipFallback}>
										<Loader2 size={18} className="animate-spin" />
									</div>
								)}
							</button>
						) : null}
						<div className={styles.recPreviewStatus}>
							{prefs.systemAudioEnabled ? (
								<button
									type="button"
									className={`${styles.recStatusChip}${pulsingPreview === "systemAudio" ? ` ${styles.recPreviewPulse}` : ""}`}
									data-testid="rec-preview-system-audio"
									data-preview-active={pulsingPreview === "systemAudio" ? "true" : undefined}
									aria-label={`${t("rec.preview")} · ${t("rec.systemAudio")}`}
									onClick={() => focusConfig("systemAudio")}
								>
									<Volume2 size={13} />
									<span>{t("rec.systemAudio")}</span>
								</button>
							) : null}
							{prefs.micEnabled ? (
								<button
									type="button"
									className={`${styles.recStatusChip}${pulsingPreview === "microphone" ? ` ${styles.recPreviewPulse}` : ""}`}
									data-testid="rec-preview-mic"
									data-preview-active={pulsingPreview === "microphone" ? "true" : undefined}
									aria-label={`${t("rec.preview")} · ${t("rec.microphone")}`}
									onClick={() => focusConfig("microphone")}
								>
									<MicOn size={13} />
									<AudioLevelMeter level={micLevel} className={styles.recLevelMeter} />
								</button>
							) : null}
						</div>
					</div>
					<div className={styles.recActions}>
						<button
							type="button"
							className={styles.bigRecBtn}
							onClick={() => {
								// The take is decided now: a microphone check still running must not turn it on.
								micTurningOn.current = false;
								onStartRecording();
							}}
						>
							<span className={styles.bigRecDot} aria-hidden />
							{t("rec.startRecording")}
						</button>
						{onOpenStudio ? (
							<button
								type="button"
								className={styles.recSecondaryBtn}
								data-testid="rec-open-studio-button"
								onClick={onOpenStudio}
							>
								{t("rec.openStudio")}
							</button>
						) : null}
						{onClose ? (
							<button type="button" className={styles.recCancelBtn} onClick={onClose}>
								{t("rec.cancel")}
							</button>
						) : null}
					</div>
					<p className={styles.recActionsHint}>{t("rec.startRecordingHint")}</p>
				</div>
			</div>

			{sourceModalOpen ? (
				<SourcePickerModal
					loading={loadingSources}
					screenSources={screenSources}
					windowSources={windowSources}
					selectedId={source?.id ?? null}
					onSelect={(s) => void chooseSource(s)}
					onClose={() => setSourceModalOpen(false)}
				/>
			) : null}
		</div>
	);
}
