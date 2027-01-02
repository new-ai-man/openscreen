// Voiceover format presets. Four public formats share one behavior; the
// differences live in these hardcoded constraints, not in separate pipelines.

import type { VoiceoverFormat, VoiceoverLayout } from "./schema";

export interface VoiceoverFormatPreset {
	id: VoiceoverFormat;
	label: string;
	description: string;
	/** Target duration bounds in seconds. */
	minDurationSec: number;
	maxDurationSec: number;
	/** Preferred automatic layout while the screen is shown. */
	defaultLayout: VoiceoverLayout;
	/** How long the slate stays on screen before the countdown. */
	slateHoldSec: number;
	/** Maximum silence (seconds) inside a kept take before it is tightened. */
	maxInternalPauseSec: number;
	/** Retention ratio below which a clean-up pass is considered too aggressive. */
	minRetentionRatio: number;
	/** Whether the format expects a screen recording alongside the voiceover. */
	requiresScreen: boolean;
}

export const VOICEOVER_FORMAT_PRESETS: Record<VoiceoverFormat, VoiceoverFormatPreset> = {
	"quick-demo": {
		id: "quick-demo",
		label: "快速演示",
		description: "几十秒到两分钟的单一演示，先看结果再讲过程。",
		minDurationSec: 15,
		maxDurationSec: 120,
		defaultLayout: "picture-in-picture",
		slateHoldSec: 1.2,
		maxInternalPauseSec: 1.8,
		minRetentionRatio: 0.55,
		requiresScreen: true,
	},
	"single-concept": {
		id: "single-concept",
		label: "单一概念讲解",
		description: "一个概念讲透，允许一次明显的停顿和反应。",
		minDurationSec: 30,
		maxDurationSec: 300,
		defaultLayout: "picture-in-picture",
		slateHoldSec: 1.5,
		maxInternalPauseSec: 2.5,
		minRetentionRatio: 0.55,
		requiresScreen: true,
	},
	tutorial: {
		id: "tutorial",
		label: "教程实操",
		description: "跟做型步骤讲解，每步有可核对的画面落点。",
		minDurationSec: 45,
		maxDurationSec: 900,
		defaultLayout: "picture-in-picture",
		slateHoldSec: 1.5,
		maxInternalPauseSec: 2.2,
		minRetentionRatio: 0.6,
		requiresScreen: true,
	},
	"feature-launch": {
		id: "feature-launch",
		label: "功能发布",
		description: "发布口吻，突出变化与结果，结尾给明确下步。",
		minDurationSec: 20,
		maxDurationSec: 240,
		defaultLayout: "picture-in-picture",
		slateHoldSec: 1.8,
		maxInternalPauseSec: 2.0,
		minRetentionRatio: 0.65,
		requiresScreen: true,
	},
};

export function formatPreset(format: VoiceoverFormat): VoiceoverFormatPreset {
	return VOICEOVER_FORMAT_PRESETS[format];
}

/** Ratio of kept audio to total audio, guarded against a zero-length take. */
export function retentionRatioOf(keptSec: number, totalSec: number): number {
	if (totalSec <= 0) return 0;
	return Math.max(0, Math.min(1, keptSec / totalSec));
}
