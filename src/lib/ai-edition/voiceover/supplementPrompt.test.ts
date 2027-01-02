import { describe, expect, it } from "vitest";
import { buildVoiceoverSupplementPrompt } from "./supplementPrompt";

describe("buildVoiceoverSupplementPrompt", () => {
	it("lists current coverage and gaps as reference for a new standalone take", () => {
		const prompt = buildVoiceoverSupplementPrompt({
			title: "周报口播",
			diagnostics: {
				coveredMs: 4000,
				uncoveredMs: 6000,
				durationMismatchMs: 1000,
				gaps: [{ startMs: 4000, endMs: 10000 }],
			},
		});
		expect(prompt).toContain("《周报口播》");
		expect(prompt).toContain("覆盖 4.0s");
		expect(prompt).toContain("空档 6.0s");
		expect(prompt).toContain("4.0s – 10.0s（6.0s）");
		expect(prompt).toContain("相差 1.0s");
		expect(prompt).toContain("追加到时间轴末尾");
		expect(prompt).toContain("不要按时间点拆成多段补洞");
	});

	it("notes when there are no gaps left", () => {
		const prompt = buildVoiceoverSupplementPrompt({
			title: "完整口播",
			diagnostics: {
				coveredMs: 5000,
				uncoveredMs: 0,
				durationMismatchMs: 0,
				gaps: [],
			},
		});
		expect(prompt).toContain("当前没有空档");
	});
});
