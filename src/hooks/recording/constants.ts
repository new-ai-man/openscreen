export const TARGET_FRAME_RATE = 60;
export const MIN_FRAME_RATE = 30;
export const TARGET_WIDTH = 3840;
export const TARGET_HEIGHT = 2160;
export const FOUR_K_PIXELS = TARGET_WIDTH * TARGET_HEIGHT;
export const QHD_WIDTH = 2560;
export const QHD_HEIGHT = 1440;
export const QHD_PIXELS = QHD_WIDTH * QHD_HEIGHT;

export const BITRATE_4K = 45_000_000;
export const BITRATE_QHD = 28_000_000;
export const BITRATE_BASE = 18_000_000;
export const HIGH_FRAME_RATE_THRESHOLD = 60;
export const HIGH_FRAME_RATE_BOOST = 1.7;

export const DEFAULT_WIDTH = 1920;
export const DEFAULT_HEIGHT = 1080;

export const CODEC_ALIGNMENT = 2;

export const BITS_PER_MEGABIT = 1_000_000;
export const CHROME_MEDIA_SOURCE = "desktop";
export const RECORDING_FILE_PREFIX = "recording-";
export const VIDEO_FILE_EXTENSION = ".webm";
export const WEBCAM_FILE_SUFFIX = "-webcam";

export const AUDIO_BITRATE_VOICE = 128_000;
export const AUDIO_BITRATE_SYSTEM = 192_000;

export function screenRecordingFileName(recordingId: number): string {
	return `${RECORDING_FILE_PREFIX}${recordingId}${VIDEO_FILE_EXTENSION}`;
}

export function webcamRecordingFileName(recordingId: number): string {
	return `${RECORDING_FILE_PREFIX}${recordingId}${WEBCAM_FILE_SUFFIX}${VIDEO_FILE_EXTENSION}`;
}
