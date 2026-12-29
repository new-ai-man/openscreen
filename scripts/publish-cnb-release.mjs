#!/usr/bin/env node
// Publishes the staged Windows and macOS release files to CNB Releases.
//
// Stable releases upload installers under their version tag and update the fixed `latest`
// release's `latest.yml` / `latest-mac.yml` feeds. Pre-releases only upload their own tag.
import { createReadStream, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { rebaseFeedUrls } from "./mac-update-feed.mjs";

const ACCEPT = "application/vnd.cnb.api+json";
const FEED_NAMES = ["latest.yml", "latest-mac.yml"];

async function readJson(response) {
	const text = await response.text();
	if (!text) return null;
	try {
		return JSON.parse(text);
	} catch {
		return text;
	}
}

async function api(fetchImpl, apiBase, token, method, pathOrUrl, body) {
	const url = pathOrUrl.startsWith("http") ? pathOrUrl : `${apiBase}${pathOrUrl}`;
	const headers = { Accept: ACCEPT, Authorization: `Bearer ${token}` };
	if (body !== undefined) headers["Content-Type"] = "application/json";
	const response = await fetchImpl(url, {
		method,
		headers,
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const data = await readJson(response);
	if (!response.ok) {
		const detail = typeof data === "string" ? data : JSON.stringify(data);
		throw new Error(`CNB ${method} ${url} failed: HTTP ${response.status} ${detail}`);
	}
	return data;
}

function verifyUrlFor(apiBase, verifyUrl) {
	if (typeof verifyUrl !== "string" || !verifyUrl) {
		throw new Error("CNB asset-upload-url response has no verify_url");
	}
	const resolved = verifyUrl.startsWith("/")
		? new URL(`${apiBase}${verifyUrl}`)
		: new URL(verifyUrl);
	if (resolved.origin !== new URL(apiBase).origin) {
		throw new Error(`CNB verify_url leaves the API origin: ${verifyUrl}`);
	}
	// The upload callback defaults to a short ttl; ttl=0 confirms the attachment permanently.
	resolved.searchParams.set("ttl", "0");
	return resolved.toString();
}

async function ensureRelease({
	fetchImpl,
	apiBase,
	token,
	repo,
	tag,
	name,
	body,
	prerelease,
	makeLatest,
	log,
}) {
	const lookupUrl = `${apiBase}/${repo}/-/releases/tags/${encodeURIComponent(tag)}`;
	const lookup = await fetchImpl(lookupUrl, {
		headers: { Accept: ACCEPT, Authorization: `Bearer ${token}` },
	});
	if (lookup.ok) {
		const data = await readJson(lookup);
		if (!data?.id) throw new Error(`CNB release ${tag} has no id`);
		log(`Using existing CNB release ${tag} (${data.id})`);
		return data.id;
	}
	const detail = await lookup.text().catch(() => "");
	if (lookup.status !== 404) {
		throw new Error(`CNB release lookup ${tag} failed: HTTP ${lookup.status} ${detail}`);
	}
	const created = await api(fetchImpl, apiBase, token, "POST", `/${repo}/-/releases`, {
		tag_name: tag,
		target_commitish: "main",
		name,
		body,
		draft: false,
		prerelease,
		make_latest: makeLatest,
	});
	if (!created?.id) throw new Error(`CNB release creation for ${tag} returned no id`);
	log(`Created CNB release ${tag} (${created.id})`);
	return created.id;
}

async function uploadAsset({
	fetchImpl,
	apiBase,
	token,
	repo,
	releaseId,
	assetName,
	filePath,
	content,
	log,
}) {
	const size = content ? content.length : statSync(filePath).size;
	const upload = await api(
		fetchImpl,
		apiBase,
		token,
		"POST",
		`/${repo}/-/releases/${encodeURIComponent(releaseId)}/asset-upload-url`,
		{ asset_name: assetName, size, overwrite: true, ttl: 0 },
	);
	if (typeof upload?.upload_url !== "string" || !upload.upload_url) {
		throw new Error(`CNB asset-upload-url for ${assetName} returned no upload_url`);
	}
	const put = await fetchImpl(upload.upload_url, {
		method: "PUT",
		headers: { "Content-Type": "application/octet-stream", "Content-Length": String(size) },
		body: content ?? createReadStream(filePath),
		...(content ? {} : { duplex: "half" }),
	});
	if (!put.ok) {
		const detail = await put.text().catch(() => "");
		throw new Error(`CNB upload of ${assetName} failed: HTTP ${put.status} ${detail}`);
	}
	await put.arrayBuffer().catch(() => null);
	const verify = await fetchImpl(verifyUrlFor(apiBase, upload.verify_url), {
		method: "POST",
		headers: { Accept: ACCEPT, Authorization: `Bearer ${token}` },
	});
	if (!verify.ok) {
		const detail = await verify.text().catch(() => "");
		throw new Error(
			`CNB upload confirmation of ${assetName} failed: HTTP ${verify.status} ${detail}`,
		);
	}
	log(`Uploaded ${assetName} (${size} bytes) to CNB release ${releaseId}`);
}

export async function publishCnbRelease({
	repo,
	token,
	tag,
	isPrerelease,
	stageDir,
	apiBase = "https://api.cnb.cool",
	webBase = "https://cnb.cool",
	fetchImpl = fetch,
	log = (message) => console.log(message),
}) {
	if (!repo || !token || !tag || !stageDir) {
		throw new Error("repo, token, tag and stageDir are required");
	}
	const apiOrigin = apiBase.replace(/\/+$/, "");
	const webOrigin = webBase.replace(/\/+$/, "");
	const files = readdirSync(stageDir, { withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => entry.name)
		.sort();
	const payloadFiles = files.filter((name) => !FEED_NAMES.includes(name));
	if (payloadFiles.length === 0) {
		throw new Error(`No release artifacts found in ${stageDir}`);
	}

	const versionId = await ensureRelease({
		fetchImpl,
		apiBase: apiOrigin,
		token,
		repo,
		tag,
		name: `Bluer Screen ${tag}`,
		body: `Bluer Screen ${tag} installers for Windows and macOS. Update feed: ${webOrigin}/${repo}/-/releases/download/latest/latest.yml`,
		prerelease: Boolean(isPrerelease),
		makeLatest: isPrerelease ? "false" : "true",
		log,
	});
	for (const assetName of payloadFiles) {
		await uploadAsset({
			fetchImpl,
			apiBase: apiOrigin,
			token,
			repo,
			releaseId: versionId,
			assetName,
			filePath: path.join(stageDir, assetName),
			log,
		});
	}

	if (isPrerelease) {
		log(`Pre-release ${tag}: leaving the latest CNB update-feed release untouched`);
		return { versionReleaseId: versionId };
	}

	for (const feedName of FEED_NAMES) {
		if (!files.includes(feedName)) {
			throw new Error(`Missing update feed ${feedName} in ${stageDir}`);
		}
	}
	const latestId = await ensureRelease({
		fetchImpl,
		apiBase: apiOrigin,
		token,
		repo,
		tag: "latest",
		name: "Bluer Screen latest",
		body: "Latest stable Bluer Screen update feed. Overwritten by each stable release.",
		prerelease: false,
		makeLatest: "false",
		log,
	});
	const assetBase = `${webOrigin}/${repo}/-/releases/download/${encodeURIComponent(tag)}`;
	for (const feedName of FEED_NAMES) {
		const feed = rebaseFeedUrls(readFileSync(path.join(stageDir, feedName), "utf8"), assetBase);
		await uploadAsset({
			fetchImpl,
			apiBase: apiOrigin,
			token,
			repo,
			releaseId: latestId,
			assetName: feedName,
			filePath: path.join(stageDir, feedName),
			content: Buffer.from(feed, "utf8"),
			log,
		});
	}
	log(`Published ${tag}; update feed: ${webOrigin}/${repo}/-/releases/download/latest/latest.yml`);
	return { versionReleaseId: versionId, latestReleaseId: latestId };
}

async function main() {
	const required = ["CNB_REPO", "CNB_TOKEN", "TAG", "STAGE_DIR"];
	const missing = required.filter((name) => !process.env[name]);
	if (missing.length > 0) {
		console.error(`::error::Missing required environment variables: ${missing.join(", ")}`);
		process.exit(1);
	}
	try {
		await publishCnbRelease({
			repo: process.env.CNB_REPO,
			token: process.env.CNB_TOKEN,
			tag: process.env.TAG,
			isPrerelease: process.env.IS_PRERELEASE === "true",
			stageDir: process.env.STAGE_DIR,
		});
	} catch (error) {
		console.error(`::error::${error.message}`);
		process.exit(1);
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	await main();
}
