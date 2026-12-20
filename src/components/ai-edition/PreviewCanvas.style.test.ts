import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const shellCss = readFileSync(path.join(__dirname, "v4", "EditorShellV4.module.css"), "utf8");
const previewCss = readFileSync(path.join(__dirname, "NewEditorShell.module.css"), "utf8");

function rule(css: string, selector: string) {
	const body = css.match(new RegExp(`\\n\\.${selector}\\s*\\{([^}]*)\\}`))?.[1];
	expect(body, selector).toBeDefined();
	return body ?? "";
}

describe("preview stage layout", () => {
	it("keeps the preview dock grip in the header row instead of floating over the canvas", () => {
		const stage = rule(shellCss, "stage");
		expect(stage).toMatch(/display:\s*flex/);
		expect(stage).toMatch(/flex-direction:\s*column/);
		const grip = rule(shellCss, "previewDockGrip");
		expect(grip).not.toMatch(/position:\s*absolute/);
		const canvas = rule(shellCss, "stageCanvas");
		expect(canvas).toMatch(/flex:\s*1 1 auto/);
	});

	it("keeps the default preview frame square", () => {
		const frame = rule(previewCss, "previewFrame");
		expect(frame).toMatch(/border-radius:\s*0;/);
	});
});
