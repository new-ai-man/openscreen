import { FlipHorizontal2, Minus, Plus, X } from "lucide-react";
import {
	type PointerEvent as ReactPointerEvent,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { useScopedT } from "../../contexts/I18nContext";
import { CAMERA_PREVIEW_SIZES, cameraPreviewBorderRadius } from "../../lib/cameraPreview";
import styles from "./FloatingCameraPreview.module.css";

export function FloatingCameraPreview() {
	const t = useScopedT("launch");
	const image = useRef<HTMLImageElement>(null);
	const [ready, setReady] = useState(false);
	const [sizeIndex, setSizeIndex] = useState(1);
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
				  }
				| null
				| undefined,
		) => {
			if (cancelled || !prefs) return;
			if (typeof prefs.camMirrored === "boolean") setMirrored(prefs.camMirrored);
			setCameraShape(prefs.camShape === "circle" ? "circle" : "square");
			setCameraRoundness(
				typeof prefs.camRoundness === "number" && Number.isFinite(prefs.camRoundness)
					? prefs.camRoundness
					: 0.7,
			);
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
	const resize = (next: number) => {
		void window.electronAPI
			?.resizeCameraPreview?.(CAMERA_PREVIEW_SIZES[next])
			.then(() => setSizeIndex(next))
			.catch((error: unknown) => console.warn("Could not resize camera preview:", error));
	};
	useEffect(
		() =>
			window.electronAPI?.onCameraPreviewFrame?.((jpeg) => {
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
			{/* Frames arrive already beauty/background-processed from the live camera processor
			    (and the avatar is drawn there too when enabled), so no second CSS filter here.
			    Avatar frames stay unmirrored to match the recording-settings preview. */}
			<img
				ref={image}
				className={mirrored ? styles.mirrored : undefined}
				alt={t("floatingCamera.title")}
				hidden={!ready}
				draggable={false}
			/>
			{!ready && <span>{t("deviceSettings.previewUnavailable")}</span>}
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
