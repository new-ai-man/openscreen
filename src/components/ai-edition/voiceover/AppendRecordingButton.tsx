import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import styles from "./ScreenClipRail.module.css";

interface Props {
	onAppend: (path: string) => Promise<void>;
}

/**
 * “追加录制”：沿用当前工程录制配置继续录一段，录完追加到主轨末尾，不改已有片段与编辑。
 * 复用已有媒体保存通道（webm 落在 recordings 目录），再走与素材导入相同的 addAsset/insertClip 链路。
 */
export function AppendRecordingButton({ onAppend }: Props) {
	const [recording, setRecording] = useState(false);
	const [saving, setSaving] = useState(false);
	const [elapsedMs, setElapsedMs] = useState(0);
	const recorderRef = useRef<MediaRecorder | null>(null);
	const streamRef = useRef<MediaStream | null>(null);
	const chunksRef = useRef<Blob[]>([]);
	const startedAtRef = useRef(0);
	const timerRef = useRef<number | null>(null);

	const stopTracks = useCallback(() => {
		for (const track of streamRef.current?.getTracks() ?? []) track.stop();
		streamRef.current = null;
	}, []);

	useEffect(
		() => () => {
			if (timerRef.current !== null) window.clearInterval(timerRef.current);
			stopTracks();
		},
		[stopTracks],
	);

	const stopRecording = useCallback(() => {
		recorderRef.current?.stop();
	}, []);

	const startRecording = useCallback(async () => {
		if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
			toast.error("当前环境无法录制摄像头");
			return;
		}
		try {
			const stream = await navigator.mediaDevices.getUserMedia({
				video: true,
				audio: { echoCancellation: true, noiseSuppression: true },
			});
			streamRef.current = stream;
			const mimeType = [
				"video/webm;codecs=vp9,opus",
				"video/webm;codecs=vp8,opus",
				"video/webm",
			].find((candidate) => MediaRecorder.isTypeSupported(candidate));
			const recorder = mimeType
				? new MediaRecorder(stream, { mimeType })
				: new MediaRecorder(stream);
			recorderRef.current = recorder;
			chunksRef.current = [];
			recorder.ondataavailable = (event) => {
				if (event.data.size > 0) chunksRef.current.push(event.data);
			};
			recorder.onstop = () => {
				const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "video/webm" });
				stopTracks();
				setRecording(false);
				if (timerRef.current !== null) window.clearInterval(timerRef.current);
				timerRef.current = null;
				if (blob.size === 0) {
					toast.error("没有录到内容");
					return;
				}
				setSaving(true);
				void (async () => {
					try {
						const save = window.electronAPI?.saveRecordedVoiceover;
						if (!save) throw new Error("缺少媒体保存接口");
						const saved = await save(await blob.arrayBuffer());
						if (!saved.success || !saved.path) {
							throw new Error(saved.message || saved.error || "保存失败");
						}
						await onAppend(saved.path);
					} catch (error) {
						toast.error("追加失败", {
							description: error instanceof Error ? error.message : String(error),
						});
					} finally {
						setSaving(false);
					}
				})();
			};
			recorder.start(1000);
			startedAtRef.current = Date.now();
			setElapsedMs(0);
			setRecording(true);
			timerRef.current = window.setInterval(() => {
				setElapsedMs(Date.now() - startedAtRef.current);
			}, 250);
		} catch (error) {
			stopTracks();
			toast.error("无法打开摄像头或麦克风", {
				description: error instanceof Error ? error.message : String(error),
			});
		}
	}, [onAppend, stopTracks]);

	return (
		<button
			type="button"
			className={styles.appendRecording ?? ""}
			disabled={saving}
			onClick={() => {
				if (recording) stopRecording();
				else void startRecording();
			}}
			title="沿用当前工程录制配置继续录一段，追加到时间轴末尾，可再拖动位置"
		>
			{recording
				? `停止并追加 ${(elapsedMs / 1000).toFixed(1)}s`
				: saving
					? "保存中…"
					: "+ 追加录制"}
		</button>
	);
}
