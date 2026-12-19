// Right-rail panes, split into one module per pane in ./panes (third batch
// refactor). This file stays the public entry point for existing callers.

export { AudioPane, AudioTrackPane } from "./panes/AudioPane";
export {
	isSupportedBackgroundImage,
	WallpaperPicker,
	type WallpaperPickerProps,
} from "./panes/BackgroundPane";
export { CursorPane } from "./panes/CursorPane";
export { LayoutPane } from "./panes/LayoutPane";
export { ChoiceRow, SliderCell, Toggle } from "./panes/shared";
export { type AxcutWord, TranscriptPane } from "./panes/TranscriptPane";
export { VideoEffectsPane } from "./panes/VideoEffectsPane";
