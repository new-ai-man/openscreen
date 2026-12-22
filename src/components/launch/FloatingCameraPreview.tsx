import { FlipHorizontal2, Minus, Plus, X } from "lucide-react";
import {
	type PointerEvent as ReactPointerEvent,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { useScopedT } from "../../contexts/I18nContext";
import {
	DEFAULT_WEBCAM_QUALITY,
	type WebcamQualityId,
	webcamQualityFrom,
	webcamVideoConstraints,
} from "../../hooks/webcamCaptureTarget";
import {
	CAMERA_PREVIEW_DEFAULT_SIZE,
	CAMERA_PREVIEW_SIZES,
	cameraPreviewBorderRadius,
} from "../../lib/cameraPreview";
import styles from "./FloatingCameraPreview.module.css";

export function FloatingCameraPreview() {
	const t = useScopedT("launch");
	const image = useRef<HTMLImageElement>(null);
	const video = useRef<HTMLVideoElement>(null);
	const directReadyRef = useRef(false);
	const [ready, setReady] = useState(false);
	const [directReady, setDirectReady] = useState(false);
	const [camDeviceId, setCamDeviceId] = useState<string | undefined>(undefined);
	const [camQuality, setCamQuality] = useState<WebcamQualityId>(DEFAULT_WEBCAM_QUALITY);
	const [prefsReady, setPrefsReady] = useState(() => !window.electronAPI?.getRecordingPrefs);
	const [windowVisible, setWindowVisible] = useState(
		() => !window.electronAPI?.onCameraPreviewVisible,
	);
	const [sizeIndex, setSizeIndex] = useState(() =>
		Math.max(0, CAMERA_PREVIEW_SIZES.indexOf(CAMERA_PREVIEW_DEFAULT_SIZE)),
	);
	const [mirrored, setMirrored] = useState(true);
	const [cameraShape, setCameraShape] = useState<"square" | "circle">("square");
	const [cameraRoundness, setCameraRoundness] = useState(0.7);
	const [controlsVisible, setControlsVisible] = useState(true);
	const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const dragStart = useRef<{ x: number; y: number } | null>(null);

	const armHide = useCallback(() => {
		if (hideTimer.current) clearTimeout(hideTimer.current);
		hideTimer.current = setTimeout(() => setControlsVisible(false), 5000);
	}, []);
	const showControls = useCallback(() => {
		setControlsVisible(true);
		armHide();
	}, [armHide]);

	useEffect(() => {
		armHide();
		return () => {
			if (hideTimer.current) clearTimeout(hideTimer.current);
		};
	}, [armHide]);

	const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (event.button !== 0 || (event.target as HTMLElement).closest("button")) return;
		dragStart.current = { x: event.screenX, y: event.screenY };
		event.currentTarget.setPointerCapture?.(event.pointerId);
		window.electronAPI?.beginCameraPreviewDrag?.();
	};
	const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
		showControls();
		if (!dragStart.current) return;
		window.electronAPI?.dragCameraPreviewTo?.(
			event.screenX - dragStart.current.x,
			event.screenY - dragStart.current.y,
		);
	};
	const handlePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (!dragStart.current) return;
		dragStart.current = null;
		if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
			event.currentTarget.releasePointerCapture?.(event.pointerId);
		}
		window.electronAPI?.endCameraPreviewDrag?.();
	};
	useEffect(() => {
		let cancelled = false;
		const apply = (
			prefs:
				| {
						camAvatarEnabled?: boolean;
						camShape?: "square" | "circle";
						camRoundness?: number;
						camMirrored?: boolean;
						camDeviceId?: string | null;
						camQuality?: WebcamQualityId | null;
				  }
				| null
				| undefined,
		) => {
			if (cancelled || !prefs) return;
			if (typeof prefs.camMirrored === "boolean") setMirrored(prefs.camMirrored);
			setCamDeviceId(prefs.camDeviceId ?? undefined);
			setCamQuality(webcamQualityFrom(prefs.camQuality));
			setCameraShape(prefs.camShape === "circle" ? "circle" : "square");
			setCameraRoundness(
				typeof prefs.camRoundness === "number" && Number.isFinite(prefs.camRoundness)
					? prefs.camRoundness
					: 0.7,
			);
		};
		if (!window.electronAPI?.getRecordingPrefs) {
			setPrefsReady(true);
		} else {
			void window.electronAPI
				.getRecordingPrefs()
				.then((prefs) => {
					apply(prefs);
					if (!cancelled) setPrefsReady(true);
				})
				.catch(() => {
					if (!cancelled) setPrefsReady(true);
				});
		}
		const unsubscribe = window.electronAPI?.onRecordingPrefsChanged?.((prefs) => apply(prefs));
		return () => {
			cancelled = true;
			unsubscribe?.();
		};
	}, []);
	useEffect(() => {
		if (!window.electronAPI?.onCameraPreviewVisible) return;
		let cancelled = false;
		const unsubscribe = window.electronAPI.onCameraPreviewVisible((visible) => {
			if (!cancelled) setWindowVisible(visible);
		});
		void window.electronAPI
			.getCameraPreviewVisible?.()
			.then((visible) => {
				if (!cancelled) setWindowVisible(visible);
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
			unsubscribe?.();
		};
	}, []);
	// Render the camera stream directly in a <video>, exactly like a browser camera
	// preview: no canvas, no PNG re-encode, and no colour-management round trip.
	useEffect(() => {
		if (!prefsReady || !windowVisible) return;
		const mediaDevices = navigator.mediaDevices;
		if (!mediaDevices?.getUserMedia) return;
		let cancelled = false;
		let stream: MediaStream | null = null;
		setDirectReady(false);
		directReadyRef.current = false;
		void mediaDevices
			.getUserMedia({
				video: webcamVideoConstraints(camDeviceId, camQuality),
				audio: false,
			})
			.then(async (nextStream) => {
				if (cancelled) {
					for (const track of nextStream.getTracks()) track.stop();
					return;
				}
				stream = nextStream;
				const element = video.current;
				if (!element) return;
				element.srcObject = nextStream;
				try {
					await element.play();
				} catch {
					// The muted autoplay attribute still starts on the first frame.
				}
				if (cancelled) return;
				directReadyRef.current = true;
				setDirectReady(true);
				window.electronAPI?.setCameraPreviewDirect?.(true);
			})
			.catch((error: unknown) => {
				console.warn("Could not open camera for preview, falling back to frames:", error);
			});
		return () => {
			cancelled = true;
			directReadyRef.current = false;
			window.electronAPI?.setCameraPreviewDirect?.(false);
			if (video.current) video.current.srcObject = null;
			for (const track of stream?.getTracks() ?? []) track.stop();
		};
	}, [camDeviceId, camQuality, prefsReady, windowVisible]);
	const resize = (next: number) => {
		void window.electronAPI
			?.resizeCameraPreview?.(CAMERA_PREVIEW_SIZES[next])
			.then(() => setSizeIndex(next))
			.catch((error: unknown) => console.warn("Could not resize camera preview:", error));
	};
	useEffect(
		() =>
			window.electronAPI?.onCameraPreviewFrame?.((jpeg) => {
				if (directReadyRef.current) return;
				if (image.current) image.current.src = jpeg;
				setReady(true);
			}),
		[],
	);

	return (
		<div
			className={`${styles.preview}${controlsVisible ? "" : ` ${styles.controlsHidden}`}`}
			style={{ borderRadius: cameraPreviewBorderRadius(cameraShape, cameraRoundness) }}
			data-testid="floating-camera-preview"
			onPointerEnter={showControls}
			onPointerMove={handlePointerMove}
			onPointerDown={handlePointerDown}
			onPointerUp={handlePointerEnd}
			onPointerCancel={handlePointerEnd}
			onPointerLeave={() => {
				if (!dragStart.current) armHide();
			}}
		>
			<video
				ref={video}
				className={mirrored ? styles.mirrored : undefined}
				data-testid="floating-camera-preview-video"
				autoPlay
				muted
				playsInline
				hidden={!directReady}
			/>
			{/* Fallback for environments where the preview window cannot open its own
			    camera stream: frames arrive over IPC instead. */}
			<img
				ref={image}
				className={mirrored ? styles.mirrored : undefined}
				alt={t("floatingCamera.title")}
				hidden={directReady || !ready}
				draggable={false}
			/>
			{!directReady && !ready && <span>{t("deviceSettings.previewUnavailable")}</span>}
			<button
				type="button"
				className={styles.mirror}
				aria-label={t("floatingCamera.mirror")}
				aria-pressed={mirrored}
				data-testid="floating-camera-preview-mirror"
				onClick={() => {
					const next = !mirrored;
					setMirrored(next);
					void window.electronAPI
						?.setRecordingPrefs?.({ camMirrored: next })
						.catch((error: unknown) => console.warn("Could not persist camera mirror:", error));
				}}
			>
				<FlipHorizontal2 size={14} aria-hidden="true" />
				<span>{t("floatingCamera.mirror")}</span>
			</button>
			<button
				type="button"
				className={styles.hide}
				aria-label={t("floatingCamera.hide")}
				onClick={() => void window.electronAPI?.hideCameraPreview?.()}
			>
				<X size={16} aria-hidden="true" />
			</button>
			<div className={styles.sizeControls}>
				<button
					type="button"
					aria-label={t("floatingCamera.smaller")}
					disabled={sizeIndex === 0}
					onClick={() => resize(sizeIndex - 1)}
				>
					<Minus size={14} aria-hidden="true" />
				</button>
				<button
					type="button"
					aria-label={t("floatingCamera.larger")}
					disabled={sizeIndex === CAMERA_PREVIEW_SIZES.length - 1}
					onClick={() => resize(sizeIndex + 1)}
				>
					<Plus size={14} aria-hidden="true" />
				</button>
			</div>
		</div>
	);
}
