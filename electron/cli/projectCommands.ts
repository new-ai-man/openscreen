// The two CLI commands that only touch the project file and its media:
// `openscreen pack` and `openscreen info`. They live outside cliMain.ts so they
// carry no `electron` import and stay unit-testable — the caller passes the
// writer, so nothing here knows about process.stdout either.

import fs from "node:fs/promises";
import path from "node:path";
import { auditDocument, type ProjectAudit } from "../../src/lib/ai-edition/audit";
import { isAxcutDocumentFile, parseDocumentFile } from "../../src/lib/ai-edition/schema";
import { buildVoiceoverContext } from "../../src/lib/ai-edition/voiceover/context";
import {
	insertRecordedScreen,
	planRecordedScreenPlacement,
} from "../../src/lib/ai-edition/voiceover/proposal";

/** Writes one already-newline-terminated chunk of CLI output. */
export type CliWriter = (text: string) => void;

export interface PackedProjectData {
	version?: number;
	media?: { screenVideoPath?: string; webcamVideoPath?: string; cursorCaptureMode?: string };
	videoPath?: string;
	editor?: Record<string, unknown>;
}

const isFile = (candidate: string): Promise<boolean> =>
	fs
		.stat(candidate)
		.then((stats) => stats.isFile())
		.catch(() => false);

/** Copies a project and everything it references into one portable folder. */
export async function runPackCommand(
	projectPath: string,
	outDir: string,
	json: boolean,
	out: CliWriter,
): Promise<number> {
	const emit = (message: string) => {
		if (!json) out(`${message}\n`);
	};

	const raw = await fs.readFile(projectPath, "utf8");
	const parsed: unknown = JSON.parse(raw);
	// A document can hold several assets, a camera track and imported audio, each with its own
	// path, and the loader's sibling fallback only covers the v2 shape. Say so rather than
	// report that it has no video.
	if (isAxcutDocumentFile(parsed)) {
		throw new Error(
			"pack does not support projects saved by the editor yet, only legacy v2 project files",
		);
	}
	const data = parsed as PackedProjectData;
	const media = data.media ?? (data.videoPath ? { screenVideoPath: data.videoPath } : undefined);
	const screenVideoPath = media?.screenVideoPath;
	if (!screenVideoPath) {
		throw new Error("Project file does not reference a screen video");
	}

	const projectDir = path.dirname(path.resolve(projectPath));
	const resolveSource = async (mediaPath: string): Promise<string> => {
		if (await isFile(mediaPath)) return mediaPath;
		// Moved project: the stored absolute path is stale but the media travelled
		// with the .openscreen file. Same rule as the loader's sibling fallback.
		const sibling = path.join(projectDir, path.basename(mediaPath));
		if (await isFile(sibling)) return sibling;
		throw new Error(`Referenced media not found: ${mediaPath}`);
	};

	await fs.mkdir(outDir, { recursive: true });

	const copied: string[] = [];
	const copyIn = async (sourcePath: string): Promise<string> => {
		const ext = path.extname(sourcePath);
		const stem = path.basename(sourcePath, ext);
		let destination = path.join(outDir, stem + ext);
		// Screen and webcam can share a basename across directories; don't overwrite.
		for (let n = 1; copied.includes(destination); n++) {
			destination = path.join(outDir, `${stem}-${n}${ext}`);
		}
		if (path.resolve(sourcePath) !== path.resolve(destination)) {
			await fs.copyFile(sourcePath, destination);
		}
		copied.push(destination);
		return destination;
	};

	const screenSource = await resolveSource(screenVideoPath);
	const newScreenPath = await copyIn(screenSource);

	let newWebcamPath: string | undefined;
	if (media.webcamVideoPath) {
		newWebcamPath = await copyIn(await resolveSource(media.webcamVideoPath));
	}

	// Cursor telemetry sidecar sits at "<video path>.cursor.json".
	const cursorSidecar = `${screenSource}.cursor.json`;
	const hasCursorData = await isFile(cursorSidecar);
	if (hasCursorData) {
		await copyIn(cursorSidecar);
	}

	const packedProject: PackedProjectData = {
		...data,
		media: {
			...media,
			screenVideoPath: newScreenPath,
			...(newWebcamPath ? { webcamVideoPath: newWebcamPath } : {}),
		},
	};
	delete packedProject.videoPath;
	const packedProjectPath = path.join(outDir, path.basename(projectPath));
	await fs.writeFile(packedProjectPath, JSON.stringify(packedProject, null, 2), "utf8");

	if (json) {
		out(
			`${JSON.stringify({
				event: "done",
				success: true,
				projectPath: packedProjectPath,
				files: [packedProjectPath, ...copied],
				cursorData: hasCursorData,
			})}\n`,
		);
	} else {
		emit(`Packed project → ${packedProjectPath}`);
		for (const file of copied) {
			emit(`  + ${path.basename(file)}`);
		}
		if (!hasCursorData) {
			emit("  (no cursor telemetry sidecar found)");
		}
		emit(
			"The folder is self-contained: if the stored paths go stale after moving it, the loader falls back to files next to the project.",
		);
	}
	return 0;
}

/** Prints what a project references and whether its media is still reachable. */
export async function runInfoCommand(
	projectPath: string,
	json: boolean,
	out: CliWriter,
): Promise<number> {
	const raw = await fs.readFile(projectPath, "utf8");
	const parsed: unknown = JSON.parse(raw);
	const document = isAxcutDocumentFile(parsed) ? parseDocumentFile(parsed) : null;
	const voiceoverContext = document ? buildVoiceoverContext(document) : null;
	const fields = document
		? documentInfoFields(document)
		: legacyInfoFields(parsed as PackedProjectData);
	const screenVideoPath = fields.screenVideoPath;
	const mediaExists = screenVideoPath
		? await fs
				.access(screenVideoPath)
				.then(() => true)
				.catch(() => false)
		: false;

	const summary = {
		projectPath,
		version: fields.version,
		screenVideoPath,
		screenVideoExists: mediaExists,
		webcamVideoPath: fields.webcamVideoPath,
		cursorCaptureMode: fields.cursorCaptureMode,
		exportFormat: fields.exportFormat,
		exportQuality: fields.exportQuality,
		aspectRatio: fields.aspectRatio,
		zoomRegions: fields.zoomRegions,
		trimRegions: fields.trimRegions,
		speedRegions: fields.speedRegions,
		annotationRegions: fields.annotationRegions,
		shaderEffectRegions: fields.shaderEffectRegions,
		presentationMode: voiceoverContext?.presentationMode ?? null,
		voiceOver: voiceoverContext?.voiceOver ?? null,
		screenGaps: voiceoverContext?.screenGaps ?? [],
		screenClips: voiceoverContext?.screenClips ?? [],
		contextFingerprint: voiceoverContext?.fingerprint ?? null,
	};

	if (json) {
		out(`${JSON.stringify(summary)}\n`);
	} else {
		out(
			[
				`Project:  ${summary.projectPath} (version ${summary.version ?? "?"})`,
				`Video:    ${summary.screenVideoPath ?? "(none)"}${mediaExists ? "" : "  [MISSING]"}`,
				`Webcam:   ${summary.webcamVideoPath ?? "(none)"}`,
				`Cursor:   ${summary.cursorCaptureMode ?? "(unknown)"}`,
				`Export:   ${summary.exportFormat ?? "?"} / ${summary.exportQuality ?? "?"} / ${summary.aspectRatio ?? "?"}`,
				`Timeline: ${summary.zoomRegions} zooms, ${summary.trimRegions} trims, ${summary.speedRegions} speed regions, ${summary.annotationRegions} annotations, ${summary.shaderEffectRegions} effects`,
				...(voiceoverContext && voiceoverContext.presentationMode === "voiceover"
					? [
							`Voiceover: ${voiceoverContext.screenClips.length} screen clip(s), ${voiceoverContext.screenGaps.length} gap(s), ${voiceoverContext.screenDiagnostics.uncoveredMs}ms uncovered`,
						]
					: []),
			].join("\n") + "\n",
		);
	}
	return summary.screenVideoPath && !mediaExists ? 1 : 0;
}

/** What `openscreen info` reports, read off either shape of project file. */
interface ProjectInfoFields {
	/** The v2 `version`, or a document's `schemaVersion`. */
	version: number | null;
	screenVideoPath: string | null;
	webcamVideoPath: string | null;
	cursorCaptureMode: string | null;
	exportFormat: string | null;
	exportQuality: string | null;
	aspectRatio: string | null;
	zoomRegions: number;
	trimRegions: number;
	speedRegions: number;
	annotationRegions: number;
	/** Shader effect regions (stored fragments, like the other counts). A v2 project has none. */
	shaderEffectRegions: number;
}

const stringOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);

function legacyInfoFields(data: PackedProjectData): ProjectInfoFields {
	const editor = data.editor ?? {};
	const count = (key: string) =>
		Array.isArray(editor[key]) ? (editor[key] as unknown[]).length : 0;
	return {
		version: data.version ?? null,
		screenVideoPath: data.media?.screenVideoPath ?? data.videoPath ?? null,
		webcamVideoPath: data.media?.webcamVideoPath ?? null,
		cursorCaptureMode: data.media?.cursorCaptureMode ?? null,
		exportFormat: stringOrNull(editor.exportFormat),
		exportQuality: stringOrNull(editor.exportQuality),
		aspectRatio: stringOrNull(editor.aspectRatio),
		zoomRegions: count("zoomRegions"),
		trimRegions: count("trimRegions"),
		speedRegions: count("speedRegions"),
		annotationRegions: count("annotationRegions"),
		shaderEffectRegions: 0,
	};
}

/**
 * A project the editor saved. Its media is the primary asset; the export settings are only
 * there when a migrated v2 project left them in `legacyEditor` (the ExportDialog keeps its own).
 * Speed regions live in `legacyEditor.speedRegions`, not `timeline.speedRanges`: that is where
 * the editor writes them and where the scene reads them (`sceneDescription.ts`).
 */
function documentInfoFields(doc: ReturnType<typeof parseDocumentFile>): ProjectInfoFields {
	const primary =
		doc.assets.find((asset) => asset.id === doc.project.primaryAssetId) ?? doc.assets[0];
	const editor = doc.legacyEditor ?? {};
	return {
		version: doc.schemaVersion,
		screenVideoPath: primary?.originalPath ?? null,
		webcamVideoPath: primary?.cameraTrack?.sourcePath ?? null,
		cursorCaptureMode: null,
		exportFormat: stringOrNull(editor.exportFormat),
		exportQuality: stringOrNull(editor.exportQuality),
		aspectRatio: stringOrNull(editor.aspectRatio),
		zoomRegions: doc.zoomRanges.length,
		trimRegions: doc.timeline.trimRanges.length,
		speedRegions: Array.isArray(editor.speedRegions) ? editor.speedRegions.length : 0,
		annotationRegions: doc.annotations.length,
		shaderEffectRegions: doc.shaderEffectRanges?.length ?? 0,
	};
}

export interface AuditCommandSummary extends ProjectAudit {
	projectPath: string;
	contextFingerprint: string;
}

/** Runs the read-only project audit. Exits 1 only when an error-level issue is found. */
export async function runAuditCommand(
	projectPath: string,
	json: boolean,
	out: CliWriter,
): Promise<number> {
	const raw = await fs.readFile(projectPath, "utf8");
	const parsed: unknown = JSON.parse(raw);
	if (!isAxcutDocumentFile(parsed)) {
		throw new Error(
			"audit supports projects saved by the editor, not legacy v2 project files — open and save it in the editor first",
		);
	}
	const document = parseDocumentFile(parsed);
	const result: AuditCommandSummary = {
		projectPath,
		contextFingerprint: buildVoiceoverContext(document).fingerprint,
		...auditDocument(document),
	};

	if (json) {
		out(`${JSON.stringify(result)}\n`);
	} else {
		const lines = [
			`Project:  ${result.projectPath}`,
			`Duration: ${result.durationSec}s on the export clock (${result.rawDurationSec}s raw)`,
			`Timeline: ${result.clipCount} clip(s), ${result.audioTrackCount} audio track(s), ${result.transcriptWordCount} transcript word(s), ${result.chapterCount} chapter(s)`,
			`Clean-up: ${result.cleanup.candidateCount} candidate(s), ${result.cleanup.cutCount} suggested cut(s), ~${result.cleanup.potentialSavedSec}s saveable`,
		];
		if (result.issues.length === 0) {
			lines.push("Issues:   none");
		} else {
			lines.push("Issues:");
			for (const issue of result.issues) {
				lines.push(`  [${issue.severity.toUpperCase()}] ${issue.code}: ${issue.message}`);
			}
		}
		out(`${lines.join("\n")}\n`);
	}
	return result.ok ? 0 : 1;
}

/** `openscreen record --into <project> --plan`: projected placement, no recording. */
export async function runRecordPlanCommand(
	projectPath: string,
	durationMs: number | null,
	atOutputMs: number | null | undefined,
	replaceUntilOutputMs: number | null | undefined,
	json: boolean,
	out: CliWriter,
): Promise<number> {
	const raw = await fs.readFile(projectPath, "utf8");
	const parsed: unknown = JSON.parse(raw);
	if (!isAxcutDocumentFile(parsed)) {
		throw new Error("--into supports projects saved by the editor, not legacy v2 project files");
	}
	const document = parseDocumentFile(parsed);
	const placement = planRecordedScreenPlacement(document, durationMs ?? 0, {
		atOutputMs,
		replaceUntilOutputMs,
	});
	const summary = {
		projectPath,
		durationMs: durationMs ?? 0,
		contextFingerprint: buildVoiceoverContext(document).fingerprint,
		...placement,
	};
	if (json) {
		out(`${JSON.stringify(summary)}\n`);
	} else {
		out(
			[
				`Project:  ${projectPath}`,
				`Place at: ${summary.atOutputMs}ms → ${summary.outputEndMs}ms`,
				`Replace:  ${summary.replaceUntilOutputMs !== null ? `${summary.atOutputMs}–${summary.replaceUntilOutputMs}ms` : "(append only)"}`,
				`Append:   ${summary.appendsAtProgrammeEnd ? "yes (mainline end)" : "no"}`,
				`Fingerprint: ${summary.contextFingerprint}`,
			].join("\n") + "\n",
		);
	}
	return 0;
}

/** Inserts a finished CLI screen recording into an existing editor project file. */
export async function mergeRecordedScreen(
	projectPath: string,
	screenVideoPath: string,
	durationMs: number,
	options: {
		atOutputMs?: number | null;
		replaceUntilOutputMs?: number | null;
		expectedFingerprint: string;
		cursorPath?: string;
	},
	out: CliWriter,
	json: boolean,
): Promise<number> {
	const raw = await fs.readFile(projectPath, "utf8");
	const parsed: unknown = JSON.parse(raw);
	if (!isAxcutDocumentFile(parsed)) {
		throw new Error("--into supports projects saved by the editor, not legacy v2 project files");
	}
	const document = parseDocumentFile(parsed);
	const assetId = `asset_screen_${Date.now().toString(36)}`;
	const stem = path.basename(screenVideoPath).replace(/\.[^.]+$/, "") || "screen";
	const merged = insertRecordedScreen(
		document,
		{
			asset: {
				id: assetId,
				kind: "video",
				label: stem,
				originalPath: screenVideoPath,
				durationSec: durationMs / 1000,
				cameraTrack: null,
			},
			clipId: `screen_${Date.now().toString(36)}`,
			atOutputMs: options.atOutputMs ?? null,
			durationMs,
			replaceUntilOutputMs: options.replaceUntilOutputMs ?? null,
			cursorPath: options.cursorPath,
			origin: "agent",
			reason: "CLI screen recording",
		},
		options.expectedFingerprint,
	);
	const target = await fs.realpath(projectPath);
	const { mode } = await fs.stat(target);
	const tmpPath = `${target}.${process.pid}.tmp`;
	await fs.writeFile(tmpPath, JSON.stringify(merged.document, null, 2), {
		encoding: "utf8",
		mode: 0o600,
		flag: "wx",
	});
	try {
		await fs.chmod(tmpPath, mode & 0o777);
		const current = await fs.readFile(target, "utf8");
		if (current !== raw) {
			throw new Error(`${projectPath} changed while recording, so nothing was written. Run again.`);
		}
		await fs.rename(tmpPath, target);
	} finally {
		await fs.rm(tmpPath, { force: true }).catch(() => undefined);
	}
	const summary = {
		projectPath,
		clip: merged.clip,
		placement: merged.placement,
		contextFingerprint: buildVoiceoverContext(merged.document).fingerprint,
	};
	if (json) out(`${JSON.stringify(summary)}\n`);
	else
		out(
			`Inserted screen clip ${merged.clip.id} at ${merged.clip.outputStartMs}ms → ${merged.clip.outputEndMs}ms\n`,
		);
	return 0;
}
