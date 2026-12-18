import { FlipHorizontal2, Minus, Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useScopedT } from "../../contexts/I18nContext";
import { beautyPreviewFilter } from "../../lib/cameraBeautyPreview";
import { CAMERA_PREVIEW_SIZES } from "../../lib/cameraPreview";
import styles from "./FloatingCameraPreview.module.css";

export function FloatingCameraPreview() {
	const t = useScopedT("launch");
	const image = useRef<HTMLImageElement>(null);
	const [ready, setReady] = useState(false);
	const [sizeIndex, setSizeIndex] = useState(1);
	const [mirrored, setMirrored] = useState(true);
	const [beautyEnabled, setBeautyEnabled] = useState(true);
	const [avatarEnabled, setAvatarEnabled] = useState(false);
	useEffect(() => {
		let cancelled = false;
		const apply = (
			prefs: { camBeautyEnabled?: boolean; camAvatarEnabled?: boolean } | null | undefined,
		) => {
			if (!cancelled && prefs) {
				setBeautyEnabled(prefs.camBeautyEnabled !== false);
				setAvatarEnabled(prefs.camAvatarEnabled === true);
			}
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
		<div className={styles.preview} data-testid="floating-camera-preview">
			<img
				ref={image}
				className={mirrored ? styles.mirrored : undefined}
				style={{ filter: beautyEnabled && !avatarEnabled ? beautyPreviewFilter(true) : undefined }}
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
				onClick={() => setMirrored((value) => !value)}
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
					<Minus size={16} aria-hidden="true" />
				</button>
				<button
					type="button"
					aria-label={t("floatingCamera.larger")}
					disabled={sizeIndex === CAMERA_PREVIEW_SIZES.length - 1}
					onClick={() => resize(sizeIndex + 1)}
				>
					<Plus size={16} aria-hidden="true" />
				</button>
			</div>
		</div>
	);
}
