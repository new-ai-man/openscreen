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

	// Chromium leaves the stage's children unlaid-out (0x0) after the chat returns from
	// full-height sidebar mode when the stage is itself a size container and --inspector-w
	// was persisted. The size container lives one level in, around the header and canvas.
	it("keeps size containment off the stage flex container", () => {
		const stage = rule(shellCss, "stage");
		expect(stage).not.toMatch(/container-type/);
		const inner = rule(shellCss, "stageInner");
		expect(inner).toMatch(/display:\s*flex/);
		expect(inner).toMatch(/flex-direction:\s*column/);
		expect(inner).toMatch(/flex:\s*1 1 auto/);
		expect(inner).toMatch(/container-type:\s*inline-size/);
	});

	it("keeps the default preview frame square", () => {
		const frame = rule(previewCss, "previewFrame");
		expect(frame).toMatch(/border-radius:\s*0;/);
	});
});
