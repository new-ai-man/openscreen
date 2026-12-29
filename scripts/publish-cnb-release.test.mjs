import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { publishCnbRelease } from "./publish-cnb-release.mjs";

const REPO = "BluerAngala/openscreen";
const TOKEN = "secret";
const WEB_BASE = "https://cnb.cool";

function startCnbStub() {
	const requests = [];
	const releases = new Map();
	const assets = new Map();
	let base = "";
	const server = createServer(async (req, res) => {
		const chunks = [];
		for await (const chunk of req) chunks.push(chunk);
		const body = Buffer.concat(chunks);
		const url = new URL(req.url, "http://stub");
		requests.push({
			method: req.method,
			path: url.pathname,
			search: url.search,
			headers: req.headers,
			body,
		});
		const send = (status, data, headers = {}) => {
			res.writeHead(status, { "content-type": "application/json", ...headers });
			res.end(data === undefined ? "" : typeof data === "string" ? data : JSON.stringify(data));
		};

		const tagMatch = url.pathname.match(new RegExp(`^/${REPO}/-/releases/tags/([^/]+)$`));
		if (req.method === "GET" && tagMatch) {
			const tag = decodeURIComponent(tagMatch[1]);
			const release = [...releases.values()].find((entry) => entry.tag === tag);
			if (!release) return send(404, { errcode: 404, errmsg: "not found" });
			return send(200, { id: release.id, tag: release.tag });
		}

		if (req.method === "POST" && url.pathname === `/${REPO}/-/releases`) {
			const data = JSON.parse(body.toString("utf8"));
			const release = { id: `id-${data.tag_name}`, tag: data.tag_name, data };
			releases.set(release.id, release);
			return send(201, { id: release.id });
		}

		const uploadMatch = url.pathname.match(
			new RegExp(`^/${REPO}/-/releases/([^/]+)/asset-upload-url$`),
		);
		if (req.method === "POST" && uploadMatch) {
			const releaseId = decodeURIComponent(uploadMatch[1]);
			const data = JSON.parse(body.toString("utf8"));
			const key = `${releaseId}/${data.asset_name}`;
			return send(201, {
				upload_url: `${base}/upload/${encodeURIComponent(key)}`,
				verify_url: `/${REPO}/-/releases/${encodeURIComponent(releaseId)}/asset-upload-confirmation/tok/${encodeURIComponent(data.asset_name)}`,
			});
		}

		if (req.method === "PUT" && url.pathname.startsWith("/upload/")) {
			const key = decodeURIComponent(url.pathname.slice("/upload/".length));
			assets.set(key, body);
			return send(200, {});
		}

		if (req.method === "POST" && url.pathname.includes("/asset-upload-confirmation/")) {
			if (req.headers.authorization !== `Bearer ${TOKEN}`) {
				return send(401, { errmsg: "unauthorized" });
			}
			if (url.searchParams.get("ttl") !== "0") {
				return send(400, { errmsg: "missing ttl=0" });
			}
			return send(204);
		}

		return send(404, { errmsg: `unexpected ${req.method} ${url.pathname}` });
	});
	return new Promise((resolve) => {
		server.listen(0, "127.0.0.1", () => {
			base = `http://127.0.0.1:${server.address().port}`;
			resolve({
				base,
				requests,
				releases,
				assets,
				close: () => new Promise((done) => server.close(done)),
			});
		});
	});
}

function stageFiles(files) {
	const dir = mkdtempSync(path.join(tmpdir(), "cnb-release-"));
	for (const [name, content] of Object.entries(files)) {
		writeFileSync(path.join(dir, name), content);
	}
	return dir;
}

const STABLE_FILES = {
	"Bluer-Screen-Setup.1.9.7-x64.exe": "x64-exe",
	"Bluer-Screen-Setup.1.9.7-x64.exe.blockmap": "x64-blockmap",
	"Bluer-Screen-Setup.1.9.7-arm64.exe": "arm64-exe",
	"Bluer-Screen-Mac-arm64-1.9.7.zip": "arm64-zip",
	"Bluer-Screen-Mac-x64-1.9.7.zip": "x64-zip",
	"latest.yml": [
		"version: 1.9.7",
		"files:",
		"  - url: Bluer-Screen-Setup.1.9.7-x64.exe",
		"    sha512: eHh4",
		"    size: 7",
		"  - url: Bluer-Screen-Setup.1.9.7-arm64.exe",
		"    sha512: YXJt",
		"    size: 9",
		"path: Bluer-Screen-Setup.1.9.7-arm64.exe",
		"sha512: YXJt",
		"",
	].join("\n"),
	"latest-mac.yml": [
		"version: 1.9.7",
		"files:",
		"  - url: Bluer-Screen-Mac-arm64-1.9.7.zip",
		"    sha512: YXJt",
		"    size: 9",
		"  - url: Bluer-Screen-Mac-x64-1.9.7.zip",
		"    sha512: eHh4",
		"    size: 7",
		"path: Bluer-Screen-Mac-x64-1.9.7.zip",
		"sha512: eHh4",
		"",
	].join("\n"),
};

describe("publishCnbRelease", () => {
	it("uploads stable installers under the version tag and absolute feeds under latest", async () => {
		const stub = await startCnbStub();
		const stageDir = stageFiles(STABLE_FILES);
		const logs = [];
		const windowsUrl = `${WEB_BASE}/${REPO}/-/releases/download/v1.9.7/Bluer-Screen-Setup.1.9.7-x64.exe`;
		const macUrl = `${WEB_BASE}/${REPO}/-/releases/download/v1.9.7/Bluer-Screen-Mac-arm64-1.9.7.zip`;
		try {
			const result = await publishCnbRelease({
				repo: REPO,
				token: TOKEN,
				tag: "v1.9.7",
				isPrerelease: false,
				stageDir,
				apiBase: stub.base,
				webBase: WEB_BASE,
				log: (message) => logs.push(message),
			});
			expect(result).toEqual({ versionReleaseId: "id-v1.9.7", latestReleaseId: "id-latest" });

			const releases = [...stub.releases.values()];
			expect(releases).toHaveLength(2);
			const versionRelease = releases.find((entry) => entry.tag === "v1.9.7");
			expect(versionRelease.data).toMatchObject({
				target_commitish: "main",
				draft: false,
				prerelease: false,
				make_latest: "true",
			});
			const latestRelease = releases.find((entry) => entry.tag === "latest");
			expect(latestRelease.data).toMatchObject({
				target_commitish: "main",
				draft: false,
				prerelease: false,
				make_latest: "false",
			});

			const payloadNames = Object.keys(STABLE_FILES)
				.filter((name) => !name.startsWith("latest"))
				.sort();
			const uploadedKeys = [...stub.assets.keys()];
			expect(uploadedKeys.filter((key) => key.startsWith("id-v1.9.7/"))).toEqual(
				payloadNames.map((name) => `id-v1.9.7/${name}`),
			);
			expect(uploadedKeys.filter((key) => key.startsWith("id-latest/")).sort()).toEqual([
				"id-latest/latest-mac.yml",
				"id-latest/latest.yml",
			]);
			expect(stub.assets.get("id-v1.9.7/Bluer-Screen-Setup.1.9.7-x64.exe").toString()).toBe(
				"x64-exe",
			);

			const winFeed = stub.assets.get("id-latest/latest.yml").toString("utf8");
			expect(winFeed).toContain(`  - url: ${windowsUrl}`);
			expect(winFeed).toContain(
				`path: ${WEB_BASE}/${REPO}/-/releases/download/v1.9.7/Bluer-Screen-Setup.1.9.7-arm64.exe`,
			);
			expect(winFeed).toContain("    sha512: eHh4");
			expect(winFeed).not.toContain("url: Bluer-Screen-Setup.1.9.7-x64.exe");

			const macFeed = stub.assets.get("id-latest/latest-mac.yml").toString("utf8");
			expect(macFeed).toContain(`  - url: ${macUrl}`);
			expect(macFeed).toContain(
				`path: ${WEB_BASE}/${REPO}/-/releases/download/v1.9.7/Bluer-Screen-Mac-x64-1.9.7.zip`,
			);

			const uploadRequests = stub.requests.filter(
				(request) => request.method === "POST" && request.path.endsWith("/asset-upload-url"),
			);
			expect(uploadRequests).toHaveLength(payloadNames.length + 2);
			for (const request of uploadRequests) {
				const body = JSON.parse(request.body.toString("utf8"));
				expect(body).toMatchObject({ overwrite: true, ttl: 0 });
			}
			const confirmations = stub.requests.filter((request) =>
				request.path.includes("/asset-upload-confirmation/"),
			);
			expect(confirmations).toHaveLength(payloadNames.length + 2);
			for (const confirmation of confirmations) {
				expect(confirmation.search).toBe("?ttl=0");
				expect(confirmation.headers.authorization).toBe(`Bearer ${TOKEN}`);
			}
			expect(logs.some((message) => message.startsWith("Published v1.9.7"))).toBe(true);
		} finally {
			await stub.close();
			rmSync(stageDir, { recursive: true, force: true });
		}
	});

	it("uploads a pre-release without touching latest feeds", async () => {
		const stub = await startCnbStub();
		const stageDir = stageFiles({
			"Bluer-Screen-Setup.1.9.8-rc.1-x64.exe": "rc-exe",
			"Bluer-Screen-Mac-arm64-1.9.8-rc.1.zip": "rc-zip",
			"latest.yml": "version: 1.9.8-rc.1\n",
			"latest-mac.yml": "version: 1.9.8-rc.1\n",
		});
		try {
			const result = await publishCnbRelease({
				repo: REPO,
				token: TOKEN,
				tag: "v1.9.8-rc.1",
				isPrerelease: true,
				stageDir,
				apiBase: stub.base,
				webBase: WEB_BASE,
				log: () => undefined,
			});
			expect(result).toEqual({ versionReleaseId: "id-v1.9.8-rc.1" });
			const releases = [...stub.releases.values()];
			expect(releases).toHaveLength(1);
			expect(releases[0].data).toMatchObject({ prerelease: true, make_latest: "false" });
			expect([...stub.assets.keys()]).toEqual([
				"id-v1.9.8-rc.1/Bluer-Screen-Mac-arm64-1.9.8-rc.1.zip",
				"id-v1.9.8-rc.1/Bluer-Screen-Setup.1.9.8-rc.1-x64.exe",
			]);
			expect(stub.requests.some((request) => request.path.includes("/releases/tags/latest"))).toBe(
				false,
			);
		} finally {
			await stub.close();
			rmSync(stageDir, { recursive: true, force: true });
		}
	});

	it("reuses existing releases on rerun", async () => {
		const stub = await startCnbStub();
		const stageDir = stageFiles(STABLE_FILES);
		const logs = [];
		const options = {
			repo: REPO,
			token: TOKEN,
			tag: "v1.9.7",
			isPrerelease: false,
			stageDir,
			apiBase: stub.base,
			webBase: WEB_BASE,
			log: (message) => logs.push(message),
		};
		try {
			await publishCnbRelease(options);
			await publishCnbRelease(options);
			const creations = stub.requests.filter(
				(request) => request.method === "POST" && request.path === `/${REPO}/-/releases`,
			);
			expect(creations).toHaveLength(2);
			expect(logs.filter((message) => message.startsWith("Created"))).toHaveLength(2);
			expect(logs.filter((message) => message.startsWith("Using existing"))).toHaveLength(2);
		} finally {
			await stub.close();
			rmSync(stageDir, { recursive: true, force: true });
		}
	});
});
