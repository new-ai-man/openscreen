import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createVoiceoverDocument } from "../../src/lib/ai-edition/voiceover/project";
import { voiceoverStateSchema } from "../../src/lib/ai-edition/voiceover/schema";
import { runAuditCommand, runInfoCommand } from "./projectCommands";

let root = "";

function recorder() {
	const chunks: string[] = [];
	return {
		write: (text: string) => chunks.push(text),
		text: () => chunks.join(""),
	};
}

beforeEach(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "os-cli-vo-"));
});

afterEach(async () => {
	await fs.rm(root, { recursive: true, force: true });
});

async function writeVoiceoverProject(): Promise<string> {
	const base = createVoiceoverDocument({ projectId: "p1", title: "VO demo", format: "tutorial" });
	const doc = {
		...base,
		voiceover: voiceoverStateSchema.parse({
			format: "tutorial",
			placements: [{ id: "pl_1", beatId: "b1", takeId: "t1", startSec: 0, endSec: 10 }],
		}),
		screenClips: [
			{
				id: "s1",
				assetId: "missing",
				outputStartMs: 0,
				outputEndMs: 4000,
				sourceStartMs: 0,
				sourceEndMs: 4000,
			},
		],
	};
	const file = path.join(root, "vo.openscreen");
	await fs.writeFile(file, JSON.stringify(doc), "utf8");
	return file;
}

describe("voiceover CLI context", () => {
	it("info --json exposes voiceOver, screen clips/gaps and a fingerprint", async () => {
		const file = await writeVoiceoverProject();
		const out = recorder();
		expect(await runInfoCommand(file, true, out.write)).toBe(0);
		const json = JSON.parse(out.text());
		expect(json.presentationMode).toBe("voiceover");
		expect(json.voiceOver.format).toBe("tutorial");
		expect(json.screenClips).toHaveLength(1);
		expect(json.screenGaps).toEqual([{ startMs: 4000, endMs: 10000 }]);
		expect(json.contextFingerprint).toMatch(/^sha256:/);
	});

	it("audit --json includes screen diagnostics and the mismatch report", async () => {
		const file = await writeVoiceoverProject();
		const out = recorder();
		const code = await runAuditCommand(file, true, out.write);
		const json = JSON.parse(out.text());
		expect(json.contextFingerprint).toMatch(/^sha256:/);
		expect(json.screenDiagnostics.gaps).toEqual([{ startMs: 4000, endMs: 10000 }]);
		expect(json.screenDiagnostics.uncoveredMs).toBe(6000);
		expect(json.screenDiagnostics.durationMismatchMs).toBe(-6000);
		expect(json.issues.some((issue: { code: string }) => issue.code === "vo_screen_gaps")).toBe(
			true,
		);
		expect(code).toBe(1);
	});
});
