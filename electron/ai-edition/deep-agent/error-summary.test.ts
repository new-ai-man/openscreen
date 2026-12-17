import { describe, expect, it } from "vitest";
import { summarizeAgentFailure } from "./service";

describe("summarizeAgentFailure", () => {
	it("turns a model-not-found payload into one actionable line", () => {
		const message =
			'404 magpie knows no model "magpie" Name a model as provider/model ... it has apikeyfan/deepseek-flash, ' +
			"apikeyfan/deepseek-flash-economy, auto/deepseek-v4-pro, auto/deepseek-v4.1-flash, ...\n\n" +
			"Troubleshooting URL: https://docs.langchain.com/oss/javascript/langchain/errors/MODEL_NOT_FOUND/\n";
		const summary = summarizeAgentFailure("openai-compatible", "magpie", new Error(message));

		expect(summary).toContain('Model "magpie" is not available');
		expect(summary).toContain("model menu");
		expect(summary).not.toContain("Troubleshooting URL");
		expect(summary).not.toContain("apikeyfan");
		expect(summary.length).toBeLessThan(300);
	});

	it("keeps generic failures short and strips diagnostic tails", () => {
		const summary = summarizeAgentFailure(
			"openai-compatible",
			"auto/glm-5.3-flash",
			new Error(`${"x".repeat(600)}\nTroubleshooting URL: https://docs.langchain.com/errors/`),
		);

		expect(summary).toMatch(/^Empty response from model/);
		expect(summary).not.toContain("Troubleshooting URL");
		expect(summary.length).toBeLessThan(460);
	});
});
