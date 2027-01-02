import type { ScreenDiagnostics } from "./context";

function sec(ms: number): string {
	return `${(Math.max(0, ms) / 1000).toFixed(1)}s`;
}

/**
 * Builds the prompt copied by “AI 补录”. It describes the current voiceover
 * programme so an AI agent can script a new standalone voiceover take, which
 * the user appends to the timeline and drags into place afterwards.
 */
export function buildVoiceoverSupplementPrompt(input: {
	title: string;
	diagnostics: Pick<ScreenDiagnostics, "coveredMs" | "uncoveredMs" | "gaps" | "durationMismatchMs">;
}): string {
	const { title, diagnostics } = input;
	const lines = [
		`请帮我为口播项目《${title}》准备一段新的补录口播视频。`,
		`现有口播总时长 ${sec(diagnostics.coveredMs + diagnostics.uncoveredMs)}，当前录屏画面覆盖 ${sec(diagnostics.coveredMs)}，空档 ${sec(diagnostics.uncoveredMs)}。`,
	];
	if (diagnostics.gaps.length > 0) {
		lines.push("当前录屏空档仅供参考，可以优先补充这些内容：");
		for (const gap of diagnostics.gaps) {
			lines.push(`- ${sec(gap.startMs)} – ${sec(gap.endMs)}（${sec(gap.endMs - gap.startMs)}）`);
		}
	} else {
		lines.push("当前没有空档，请检查已有口播的节奏与重点，给出需要补录的内容。");
	}
	if (diagnostics.durationMismatchMs > 0) {
		lines.push(
			`已有录屏画面与口播时长相差 ${sec(diagnostics.durationMismatchMs)}，请一并给出内容衔接建议。`,
		);
	}
	lines.push(
		"注意：新补录会作为一个独立视频片段追加到时间轴末尾，之后由我拖动到开头、中间或结尾，不要按时间点拆成多段补洞。请给出这一整段补录口播稿、要展示的画面和操作步骤，并标注建议的人像布局（小窗 / 全屏人像 / 隐藏）。",
	);
	return lines.join("\n");
}
