import { stat } from "node:fs/promises";

import type { SttJobSaveInput, SttSavedJob, SttTimeRange } from "./transcriptionContract";

const MAX_SAVED_JOBS = 32;

/** Sort and coalesce overlapping / touching ranges. */
export function mergeTimeRanges(ranges: readonly SttTimeRange[]): SttTimeRange[] {
	const sorted = ranges
		.filter((range) => Number.isFinite(range.startSec) && Number.isFinite(range.endSec))
		.map((range) => ({
			startSec: Math.max(0, Math.min(range.startSec, range.endSec)),
			endSec: Math.max(0, Math.max(range.startSec, range.endSec)),
		}))
		.filter((range) => range.endSec > range.startSec)
		.sort((a, b) => a.startSec - b.startSec);
	const merged: SttTimeRange[] = [];
	for (const range of sorted) {
		const last = merged[merged.length - 1];
		if (last && range.startSec <= last.endSec + 0.05) {
			last.endSec = Math.max(last.endSec, range.endSec);
		} else {
			merged.push({ ...range });
		}
	}
	return merged;
}

/** True when `[startSec, endSec]` is fully covered by the ranges. */
export function rangeCovered(
	ranges: readonly SttTimeRange[] | undefined,
	startSec: number,
	endSec: number,
): boolean {
	if (!ranges?.length) return false;
	return ranges.some((range) => range.startSec <= startSec + 0.01 && range.endSec >= endSec - 0.01);
}

/** Total seconds covered by the ranges (overlaps counted once). */
export function coveredDuration(ranges: readonly SttTimeRange[] | undefined): number {
	return mergeTimeRanges(ranges ?? []).reduce(
		(sum, range) => sum + range.endSec - range.startSec,
		0,
	);
}

/**
 * Persists partial / finished transcriptions to a small JSON file under the
 * app's userData directory, keyed by project + asset. The source file's size
 * and mtime are stored with the entry: if the file changed (replaced, trimmed,
 * re-recorded) the saved entry is ignored instead of being shown against the
 * wrong media.
 *
 * All writes go through one promise chain so two chunks landing close together
 * cannot interleave read-modify-write and drop one of them. A corrupt file is
 * treated as empty, never as a crash.
 */
export class SttJobStore {
	private loaded: Record<string, SttSavedJob> | null = null;
	private loading: Promise<Record<string, SttSavedJob>> | null = null;
	private writeChain: Promise<void> = Promise.resolve();

	constructor(private readonly filePath: string) {}

	private async readAll(): Promise<Record<string, SttSavedJob>> {
		if (this.loaded) return this.loaded;
		if (!this.loading) {
			this.loading = (async () => {
				try {
					const { readFile } = await import("node:fs/promises");
					const raw = JSON.parse(await readFile(this.filePath, "utf8")) as unknown;
					if (raw && typeof raw === "object" && !Array.isArray(raw)) {
						this.loaded = raw as Record<string, SttSavedJob>;
					} else {
						this.loaded = {};
					}
				} catch {
					this.loaded = {};
				}
				return this.loaded;
			})();
		}
		return this.loading;
	}

	private persist(): Promise<void> {
		const snapshot = JSON.stringify(this.loaded ?? {});
		const run = async () => {
			const { mkdir, writeFile, rename } = await import("node:fs/promises");
			const path = await import("node:path");
			await mkdir(path.dirname(this.filePath), { recursive: true });
			const temp = `${this.filePath}.tmp`;
			await writeFile(temp, snapshot, "utf8");
			await rename(temp, this.filePath);
		};
		const next = this.writeChain.then(run, run);
		this.writeChain = next.catch(() => undefined);
		return next;
	}

	async get(key: string, sourcePath: string): Promise<SttSavedJob | null> {
		const all = await this.readAll();
		const entry = all[key];
		if (!entry || entry.sourcePath !== sourcePath) return null;
		try {
			const info = await stat(sourcePath);
			if (!info.isFile() || info.size !== entry.size || info.mtimeMs !== entry.mtimeMs) {
				return null;
			}
			return entry;
		} catch {
			return null;
		}
	}

	async save(input: SttJobSaveInput): Promise<void> {
		const all = await this.readAll();
		let info: Awaited<ReturnType<typeof stat>>;
		try {
			info = await stat(input.sourcePath);
		} catch {
			return;
		}
		if (!info.isFile()) return;
		all[input.key] = {
			...input,
			completedRanges: mergeTimeRanges(input.completedRanges),
			size: info.size,
			mtimeMs: info.mtimeMs,
			updatedAtMs: Date.now(),
		};
		const entries = Object.entries(all);
		if (entries.length > MAX_SAVED_JOBS) {
			entries.sort((a, b) => a[1].updatedAtMs - b[1].updatedAtMs);
			for (const [oldKey] of entries.slice(0, entries.length - MAX_SAVED_JOBS)) {
				delete all[oldKey];
			}
		}
		await this.persist();
	}

	async clear(key: string): Promise<void> {
		const all = await this.readAll();
		if (!(key in all)) return;
		delete all[key];
		await this.persist();
	}

	/** Test seam: resolves once every queued write has hit disk. */
	async flush(): Promise<void> {
		await this.writeChain;
	}
}
