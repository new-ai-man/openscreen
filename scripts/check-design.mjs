#!/usr/bin/env node
/**
 * 设计门禁：token 同步 + 设计文档路径/大小写 + 硬编码颜色基线。
 *
 * 用法：
 *   node scripts/check-design.mjs                    只检查（check.mjs 调这个）
 *   node scripts/check-design.mjs --sync-tokens      把 src/styles/design-tokens.css 同步到
 *   design/tokens/v4.css 的正文
 *   node scripts/check-design.mjs --update-baseline  更新 .agents/design-color-baseline.json
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC_TOKENS = "src/styles/design-tokens.css";
const V4_TOKENS = "design/tokens/v4.css";
const BASELINE = ".agents/design-color-baseline.json";
const DESIGN_DIR = "design";
const DESIGN_ENTRY = "design/SKILL.md";

const V4_HEADER = `/* ─────────────────────────────────────────────────────────────
   V4 — the shipped editor's token vocabulary.

   VERBATIM RE-EXPORT of src/styles/design-tokens.css (body from its
   first :root:root rule to EOF). The product imports the source
   directly (src/App.tsx); this file lets design/ cards and components
   resolve the v4 names standalone (--bg, --fg, --font-display,
   --surface-N, --accent-*, …) alongside the legacy token files.

   Do not edit the body by hand; edit src/styles/design-tokens.css and
   run: node scripts/check-design.mjs --sync-tokens

   \`:root:root\` is kept from the source because tokens/colors.css
   declares --accent, --border, --muted, --card and --primary in a
   plain \`:root\` as HSL triples — doubling the pseudo-class keeps the
   v4 vocabulary winning on specificity instead of @import order.
   ───────────────────────────────────────────────────────────── */
`;

const REQUIRED_FILES = [
	"design/readme.md",
	"design/DESIGN.md",
	DESIGN_ENTRY,
	"design/styles.css",
	V4_TOKENS,
	"design/_ds_manifest.json",
	SRC_TOKENS,
];

const HEX_RE = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})\b/g;
const CODE_FILE_RE = /\.(?:[cm]?[jt]sx?)$/;
const TEST_FILE_RE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const REF_EXT_RE =
	/\.(?:md|markdown|html|css|png|jpe?g|webp|svg|json|tsx?|jsx?|mjs|cjs|rs|swift|cpp|h|yml|yaml|toml|txt|sh)\b/i;
const BASENAME_ROOTS = ["design", "src", "scripts", ".agents", "crates", "electron"];

function toPosix(p) {
	return p.split(sep).join("/");
}

function exactExists(relPath) {
	const parts = toPosix(relPath)
		.split("/")
		.filter((part) => part && part !== ".");
	let current = ROOT;
	for (const part of parts) {
		if (part === "..") {
			current = dirname(current);
			continue;
		}
		if (!existsSync(current) || !statSync(current).isDirectory()) return false;
		if (!readdirSync(current).includes(part)) return false;
		current = join(current, part);
	}
	return existsSync(current);
}

function rootCssBody(css) {
	const match = /^:root(?::root|\b)/m.exec(css);
	if (!match) return null;
	return `${css.slice(match.index).trimEnd()}\n`;
}

function checkTokens() {
	const errors = [];
	for (const file of [SRC_TOKENS, V4_TOKENS]) {
		if (!exactExists(file)) errors.push(`缺少 ${file}`);
	}
	if (errors.length > 0) return { ok: false, errors, detail: "" };

	const source = readFileSync(resolve(ROOT, SRC_TOKENS), "utf8");
	const exported = readFileSync(resolve(ROOT, V4_TOKENS), "utf8");
	const sourceBody = rootCssBody(source);
	const exportedBody = rootCssBody(exported);
	if (!sourceBody) errors.push(`${SRC_TOKENS} 找不到 :root 规则`);
	if (!exportedBody) errors.push(`${V4_TOKENS} 找不到 :root 规则`);
	if (errors.length === 0 && sourceBody !== exportedBody) {
		errors.push(
			`${V4_TOKENS} 与 ${SRC_TOKENS} 正文不同步；改完 token 跑 \`node scripts/check-design.mjs --sync-tokens\``,
		);
	}
	if (errors.length > 0) return { ok: false, errors, detail: "" };
	const lines = sourceBody.trimEnd().split("\n").length;
	return {
		ok: true,
		errors,
		detail: `${V4_TOKENS} ← ${SRC_TOKENS}（${lines} 行）`,
	};
}

function syncTokens() {
	const source = readFileSync(resolve(ROOT, SRC_TOKENS), "utf8");
	const body = rootCssBody(source);
	if (!body) {
		console.error(`✗ ${SRC_TOKENS} 找不到 :root 规则`);
		process.exitCode = 1;
		return;
	}
	writeFileSync(resolve(ROOT, V4_TOKENS), `${V4_HEADER}\n${body}`);
	const lines = body.trimEnd().split("\n").length;
	console.log(`已同步 ${V4_TOKENS} ← ${SRC_TOKENS}（${lines} 行）`);
}

function stripFences(markdown) {
	const out = [];
	let fenced = false;
	for (const line of markdown.split("\n")) {
		if (/^\s*```/.test(line)) {
			fenced = !fenced;
			continue;
		}
		if (!fenced) out.push(line);
	}
	return out.join("\n");
}

function walkFiles(dir, extension, out = []) {
	for (const entry of readdirSync(resolve(ROOT, dir), { withFileTypes: true })) {
		const rel = `${dir}/${entry.name}`;
		if (entry.isDirectory()) walkFiles(rel, extension, out);
		else if (entry.name.endsWith(extension)) out.push(rel);
	}
	return out;
}

function walkEntries(dir, out = []) {
	for (const entry of readdirSync(resolve(ROOT, dir), { withFileTypes: true })) {
		const rel = `${dir}/${entry.name}`;
		out.push({ rel, name: entry.name, isDir: entry.isDirectory() });
		if (entry.isDirectory()) walkEntries(rel, out);
	}
	return out;
}

let basenameIndex = null;
function getBasenameIndex() {
	if (basenameIndex) return basenameIndex;
	basenameIndex = new Map();
	for (const root of BASENAME_ROOTS) {
		if (!exactExists(root)) continue;
		for (const entry of walkEntries(root)) {
			if (!basenameIndex.has(entry.name)) basenameIndex.set(entry.name, []);
			basenameIndex.get(entry.name).push(entry.rel);
		}
	}
	return basenameIndex;
}

function resolveFromDoc(docFile, target) {
	const cleaned = target.replace(/^<|>$/g, "").split("#")[0].split("?")[0];
	if (!cleaned || /^[a-z][a-z0-9+.-]*:/i.test(cleaned)) return null;
	let decoded = cleaned;
	try {
		decoded = decodeURIComponent(cleaned);
	} catch {
		// 保留原样，按普通路径检查
	}
	if (decoded.startsWith("/")) return null;
	return toPosix(relative(ROOT, resolve(ROOT, dirname(docFile), decoded)));
}

function caseInsensitiveMatch(relPath) {
	const parts = toPosix(relPath).split("/").filter(Boolean);
	let current = ROOT;
	const actual = [];
	for (const part of parts) {
		if (!existsSync(current) || !statSync(current).isDirectory()) return null;
		const entries = readdirSync(current);
		const found = entries.includes(part)
			? part
			: entries.find((entry) => entry.toLowerCase() === part.toLowerCase());
		if (!found) return null;
		actual.push(found);
		current = join(current, found);
	}
	return existsSync(current) ? actual.join("/") : null;
}

function caseInsensitiveBasename(ref) {
	const lower = basename(ref).toLowerCase();
	const matches = [];
	for (const [name, paths] of getBasenameIndex()) {
		if (name.toLowerCase() === lower) matches.push(...paths);
	}
	return matches.length > 0 ? matches.sort()[0] : null;
}

function collectBacktickRefs(text) {
	const refs = new Set();
	for (const match of text.matchAll(/`([^`\n]+)`/g)) {
		const ref = match[1].trim();
		if (
			!ref ||
			ref.includes(" ") ||
			ref.startsWith(".") ||
			ref.startsWith("-") ||
			ref.startsWith("/") ||
			ref.includes("*") ||
			ref.includes("<") ||
			ref.includes("{") ||
			ref.includes("=") ||
			/^[a-z][a-z0-9+.-]*:/i.test(ref) ||
			!REF_EXT_RE.test(ref)
		) {
			continue;
		}
		refs.add(ref);
	}
	return refs;
}

function checkRef(docFile, ref, errors) {
	const clean = ref.replace(/^\.\//, "");
	const relativeToDoc = resolveFromDoc(docFile, clean);
	const directCandidates = [];
	if (relativeToDoc && !relativeToDoc.startsWith("..")) directCandidates.push(relativeToDoc);
	if (!clean.startsWith("..") && !clean.includes("..")) directCandidates.push(clean);
	if (directCandidates.some((candidate) => exactExists(candidate))) return;

	for (const candidate of directCandidates) {
		const actual = caseInsensitiveMatch(candidate);
		if (actual) {
			errors.push(`${docFile}: 引用 \`${ref}\` 大小写不一致（实际是 ${actual}）`);
			return;
		}
	}

	const baseMatches = getBasenameIndex().get(basename(clean));
	if (baseMatches && baseMatches.length > 0) return;

	const actualBase = caseInsensitiveBasename(clean);
	if (actualBase) {
		errors.push(`${docFile}: 引用 \`${ref}\` 大小写不一致（实际是 ${actualBase}）`);
		return;
	}
	errors.push(`${docFile}: 引用 \`${ref}\` 路径不存在`);
}

function checkRefsInText(docFile, text, includePlainMd) {
	const errors = [];
	const refs = collectBacktickRefs(text);
	if (includePlainMd) {
		for (const match of text.matchAll(/[\w./-]+\.md\b/g)) refs.add(match[0]);
	}
	let count = 0;
	for (const ref of refs) {
		count += 1;
		checkRef(docFile, ref, errors);
	}
	return { errors, count };
}

function checkDocs() {
	const errors = [];
	const missing = REQUIRED_FILES.filter((file) => !exactExists(file));
	for (const file of missing) errors.push(`缺少必需文件：${file}`);

	const docs = walkFiles(DESIGN_DIR, ".md");
	let refCount = 0;
	for (const doc of docs) {
		const raw = readFileSync(resolve(ROOT, doc), "utf8");
		const text = stripFences(raw);
		for (const match of text.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
			const target = match[1];
			if (/^(?:https?:|mailto:|#)/i.test(target)) continue;
			const resolved = resolveFromDoc(doc, target);
			if (!resolved) continue;
			refCount += 1;
			if (resolved.startsWith("..") || !exactExists(resolved)) {
				errors.push(`${doc}: 链接 ${target} 路径不存在或大小写不一致`);
			}
		}
		const refResult = checkRefsInText(doc, text, false);
		errors.push(...refResult.errors);
		refCount += refResult.count;
	}

	if (exactExists(DESIGN_ENTRY)) {
		const entry = readFileSync(resolve(ROOT, DESIGN_ENTRY), "utf8");
		const frontmatter = /^---\n([\s\S]*?)\n---/.exec(entry)?.[1] ?? "";
		if (!/^name:\s*\S+/m.test(frontmatter)) {
			errors.push(`${DESIGN_ENTRY}: frontmatter 缺少 name`);
		}
		if (!/^description:\s*\S+/m.test(frontmatter)) {
			errors.push(`${DESIGN_ENTRY}: frontmatter 缺少 description`);
		}
		const entryResult = checkRefsInText(DESIGN_ENTRY, stripFences(entry), true);
		errors.push(...entryResult.errors);
		refCount += entryResult.count;
	}

	if (errors.length > 0) return { ok: false, errors, detail: "" };
	return {
		ok: true,
		errors,
		detail: `${docs.length} 篇设计文档，${refCount} 处入口/链接/文内路径引用存在且大小写一致`,
	};
}

function codeScriptKind(file) {
	if (file.endsWith(".tsx")) return ts.ScriptKind.TSX;
	if (file.endsWith(".jsx")) return ts.ScriptKind.JSX;
	if (/\.(?:[cm]?js)$/.test(file)) return ts.ScriptKind.JS;
	return ts.ScriptKind.TS;
}

function countHexInCode(file) {
	const source = readFileSync(resolve(ROOT, file), "utf8");
	const sourceFile = ts.createSourceFile(
		file,
		source,
		ts.ScriptTarget.Latest,
		true,
		codeScriptKind(file),
	);
	let count = 0;
	const addText = (text) => {
		const matches = text.match(HEX_RE);
		if (matches) count += matches.length;
	};
	const visit = (node) => {
		if (
			ts.isStringLiteral(node) ||
			ts.isNoSubstitutionTemplateLiteral(node) ||
			ts.isTemplateHead(node) ||
			ts.isTemplateMiddle(node) ||
			ts.isTemplateTail(node) ||
			ts.isJsxText(node)
		) {
			addText(node.text);
		}
		ts.forEachChild(node, visit);
	};
	visit(sourceFile);
	return count;
}

function collectCategory(counts) {
	const sorted = {};
	for (const file of Object.keys(counts).sort()) sorted[file] = counts[file];
	const total = Object.values(sorted).reduce((sum, n) => sum + n, 0);
	return { total, files: sorted };
}

function countColors() {
	const cssCounts = {};
	for (const file of walkFiles("src", ".css")) {
		const css = readFileSync(resolve(ROOT, file), "utf8");
		const count = css.match(HEX_RE)?.length ?? 0;
		if (count > 0) cssCounts[file] = count;
	}
	const codeCounts = {};
	for (const root of ["src"]) {
		for (const entry of walkEntries(root)) {
			if (entry.isDir || !CODE_FILE_RE.test(entry.name) || TEST_FILE_RE.test(entry.name)) {
				continue;
			}
			const count = countHexInCode(entry.rel);
			if (count > 0) codeCounts[entry.rel] = count;
		}
	}
	return {
		css: collectCategory(cssCounts),
		code: collectCategory(codeCounts),
	};
}

function updateBaseline() {
	const categories = countColors();
	const total = categories.css.total + categories.code.total;
	const payload = {
		note: "由 node scripts/check-design.mjs --update-baseline 生成：src/**/*.css 全部，以及非测试 src/**/*.{ts,tsx,js,jsx} 的字符串/模板/JSX 文本字面量里的硬编码 hex 颜色数上限（注释与 issue 编号不计）；新增颜色优先改用 src/styles/design-tokens.css 的 var(--token)。",
		total,
		categories,
	};
	writeFileSync(resolve(ROOT, BASELINE), `${JSON.stringify(payload, null, "\t")}\n`);
	const fileCount =
		Object.keys(categories.css.files).length + Object.keys(categories.code.files).length;
	console.log(
		`已更新颜色基线：${fileCount} 个文件、${total} 处 hex（CSS ${categories.css.total} + 代码字符串 ${categories.code.total}）→ ${BASELINE}`,
	);
}

function checkColors() {
	const categories = countColors();
	if (!exactExists(BASELINE)) {
		return {
			ok: false,
			errors: [`缺少颜色基线 ${BASELINE}；跑 \`node scripts/check-design.mjs --update-baseline\``],
			detail: "",
		};
	}
	const baseline = JSON.parse(readFileSync(resolve(ROOT, BASELINE), "utf8"));
	const allowedCategories = baseline.categories ?? {};
	const errors = [];
	const baselineTotals = { css: 0, code: 0 };
	for (const key of ["css", "code"]) {
		const current = categories[key];
		const allowedFiles = allowedCategories[key]?.files ?? {};
		for (const [file, count] of Object.entries(current.files)) {
			const allowed = allowedFiles[file] ?? 0;
			if (count > allowed) {
				errors.push(`${file}: ${count} 处 hex（基线 ${allowed}，新增 +${count - allowed}）`);
			}
		}
		baselineTotals[key] = Object.values(allowedFiles).reduce((sum, n) => sum + n, 0);
	}
	if (errors.length > 0) {
		errors.push(
			"新增硬编码颜色请优先改用 var(--token)；确属必要再跑 `node scripts/check-design.mjs --update-baseline` 并说明原因",
		);
		return { ok: false, errors, detail: "" };
	}
	const allowedTotal = baselineTotals.css + baselineTotals.code;
	const currentTotal = categories.css.total + categories.code.total;
	return {
		ok: true,
		errors,
		detail: `CSS ${categories.css.total} 处 + 非测试 TS/TSX 字符串 ${categories.code.total} 处，共 ${currentTotal} 处 hex，未超过基线 ${allowedTotal} 处`,
	};
}

function main() {
	const args = new Set(process.argv.slice(2));
	if (args.has("--sync-tokens")) {
		syncTokens();
		return;
	}
	if (args.has("--update-baseline")) {
		updateBaseline();
		return;
	}

	const sections = [
		["token 同步", checkTokens()],
		["设计文档路径", checkDocs()],
		["硬编码颜色基线", checkColors()],
	];
	console.log("设计门禁：token 同步 / 文档路径 / 颜色基线");
	let failed = 0;
	for (const [label, result] of sections) {
		if (result.ok) {
			console.log(`  ✓ ${label}：${result.detail}`);
			continue;
		}
		failed += 1;
		console.log(`  ✗ ${label}`);
		for (const error of result.errors) console.log(`      ${error}`);
	}
	if (failed > 0) {
		console.log(`✗ 设计门禁未通过（${failed} 项失败）`);
		process.exitCode = 1;
		return;
	}
	console.log("✓ 设计门禁通过（3 项）");
}

main();
