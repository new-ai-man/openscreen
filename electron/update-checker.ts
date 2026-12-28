import { readFileSync } from "node:fs";
import path from "node:path";

export interface UpdateFeedResponse {
	ok: boolean;
	status: number;
	text(): Promise<string>;
}

type FetchUpdateFeed = (
	url: string,
	init: {
		headers: Record<string, string>;
		signal?: AbortSignal;
	},
) => Promise<UpdateFeedResponse>;

interface ParsedVersion {
	major: bigint;
	minor: bigint;
	patch: bigint;
	prerelease: string[];
	normalized: string;
}

function parseVersion(value: string): ParsedVersion {
	const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
		value.trim(),
	);
	if (!match) throw new Error(`invalid semantic version: ${value}`);
	const prerelease = match[4]?.split(".") ?? [];
	const coreIdentifiers = [match[1], match[2], match[3]];
	if (
		[...coreIdentifiers, ...prerelease].some(
			(identifier) => /^\d+$/.test(identifier) && identifier.length > 1 && identifier[0] === "0",
		)
	) {
		throw new Error(`invalid semantic version: ${value}`);
	}
	const major = BigInt(match[1]);
	const minor = BigInt(match[2]);
	const patch = BigInt(match[3]);
	const core = `${major}.${minor}.${patch}`;
	return {
		major,
		minor,
		patch,
		prerelease,
		normalized: prerelease.length > 0 ? `${core}-${prerelease.join(".")}` : core,
	};
}

function comparePrerelease(left: string[], right: string[]): number {
	if (left.length === 0 || right.length === 0) {
		return left.length === right.length ? 0 : left.length === 0 ? 1 : -1;
	}
	for (let i = 0; i < Math.max(left.length, right.length); i++) {
		const a = left[i];
		const b = right[i];
		if (a === undefined || b === undefined) return a === b ? 0 : a === undefined ? -1 : 1;
		if (a === b) continue;
		const aNumeric = /^\d+$/.test(a);
		const bNumeric = /^\d+$/.test(b);
		if (aNumeric && bNumeric) return BigInt(a) > BigInt(b) ? 1 : -1;
		if (aNumeric !== bNumeric) return aNumeric ? -1 : 1;
		return a > b ? 1 : -1;
	}
	return 0;
}

export function compareVersions(left: string, right: string): number {
	const a = parseVersion(left);
	const b = parseVersion(right);
	for (const key of ["major", "minor", "patch"] as const) {
		if (a[key] !== b[key]) return a[key] > b[key] ? 1 : -1;
	}
	return comparePrerelease(a.prerelease, b.prerelease);
}

export type UpdateCheckResult =
	| {
			kind: "available";
			currentVersion: string;
			latestVersion: string;
	  }
	| {
			kind: "current";
			currentVersion: string;
			latestVersion: string;
	  };

/** The electron-updater feed file for each platform we publish. */
export function updateFeedFile(
	platform: NodeJS.Platform = process.platform,
): "latest-mac.yml" | "latest.yml" {
	return platform === "darwin" ? "latest-mac.yml" : "latest.yml";
}

/** The `url:` an installed build wrote into its `app-update.yml` (generic provider). */
export function readUpdateFeedUrl(resourcesPath: string): string | null {
	let content: string;
	try {
		content = readFileSync(path.join(resourcesPath, "app-update.yml"), "utf8");
	} catch {
		return null;
	}
	const match = /^url:\s*(.+?)\s*$/m.exec(content);
	if (!match) return null;
	const raw = match[1]
		.replace(/^(['"])(.*)\1$/, "$2")
		.trim()
		.replace(/\/+$/, "");
	try {
		const url = new URL(raw);
		if (
			url.protocol !== "https:" ||
			url.hostname === "" ||
			url.username !== "" ||
			url.password !== "" ||
			url.search !== "" ||
			url.hash !== ""
		) {
			return null;
		}
	} catch {
		return null;
	}
	return raw;
}

/** Read the version out of an electron-updater `latest.yml` / `latest-mac.yml`. */
export function parseUpdateFeedVersion(text: string): string {
	const match = /^version:\s*(.+?)\s*$/m.exec(text);
	if (!match) throw new Error("invalid update feed: missing version");
	const raw = match[1].replace(/^(['"])(.*)\1$/, "$2");
	return parseVersion(raw).normalized;
}

export async function checkLatestRelease(options: {
	currentVersion: string;
	feedUrl: string;
	fetchLatest: FetchUpdateFeed;
	signal?: AbortSignal;
	platform?: NodeJS.Platform;
}): Promise<UpdateCheckResult> {
	const current = parseVersion(options.currentVersion);
	let base: URL;
	try {
		base = new URL(options.feedUrl);
	} catch {
		throw new Error("invalid update feed URL");
	}
	if (base.protocol !== "https:" || base.hostname === "") {
		throw new Error("invalid update feed URL");
	}
	const url = `${options.feedUrl.replace(/\/+$/, "")}/${updateFeedFile(options.platform)}`;
	const response = await options.fetchLatest(url, {
		headers: {
			Accept: "text/yaml, text/plain, */*",
			"Cache-Control": "no-cache",
		},
		...(options.signal ? { signal: options.signal } : {}),
	});
	if (!response.ok) throw new Error(`update feed check failed (${response.status})`);

	const latest = parseVersion(parseUpdateFeedVersion(await response.text()));
	const comparison = compareVersions(latest.normalized, current.normalized);
	if (comparison <= 0) {
		return {
			kind: "current",
			currentVersion: current.normalized,
			latestVersion: latest.normalized,
		};
	}

	return {
		kind: "available",
		currentVersion: current.normalized,
		latestVersion: latest.normalized,
	};
}
