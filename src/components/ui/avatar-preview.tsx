import { type CSSProperties, useEffect, useRef } from "react";
import type { AvatarGlbModel } from "@/lib/avatarGlbPreview";
import { avatarPoseAt, drawAvatarFrame, getAvatarModel } from "@/lib/avatarPreview";

/** Live self-view of the selected virtual avatar, drawn in the renderer for recording previews. */
export function AvatarPreview({
	packId,
	size,
	backdrop = true,
	className,
	style,
}: {
	packId: string;
	size: number;
	backdrop?: boolean;
	className?: string;
	style?: CSSProperties;
}) {
	const canvasRef = useRef<HTMLCanvasElement | null>(null);

	useEffect(() => {
		let cancelled = false;
		let model: AvatarGlbModel | null = null;
		const paint = () => {
			const canvas = canvasRef.current;
			if (!canvas || cancelled || typeof ImageData === "undefined") return;
			const ctx = canvas.getContext("2d");
			if (!ctx) return;
			ctx.clearRect(0, 0, canvas.width, canvas.height);
			drawAvatarFrame(ctx, canvas.width, canvas.height, {
				packId,
				model,
				size,
				pose: avatarPoseAt(performance.now()),
				backdrop,
			});
		};
		void getAvatarModel(packId).then((loaded) => {
			if (cancelled) return;
			model = loaded;
			paint();
		});
		paint();
		const timer = setInterval(paint, 120);
		return () => {
			cancelled = true;
			clearInterval(timer);
		};
	}, [packId, size, backdrop]);

	return (
		<canvas
			ref={canvasRef}
			width={192}
			height={192}
			className={className}
			style={style}
			aria-hidden="true"
		/>
	);
}
