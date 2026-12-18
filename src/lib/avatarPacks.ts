/** Built-in procedural shader avatar; anything else is a GLB file path. */
export const PROCEDURAL_AVATAR_PACK = "procedural";
/** Stable id prefix for GLB packs bundled under `public/avatars/` (e.g. `builtin:original-amber.glb`). */
export const BUILTIN_AVATAR_PREFIX = "builtin:";
export const DEFAULT_BUILTIN_AVATAR_PACK = `${BUILTIN_AVATAR_PREFIX}original-amber.glb`;

/** Default virtual avatar pack: the built-in illustrated portrait cards. */
export const DEFAULT_AVATAR_PACK = DEFAULT_BUILTIN_AVATAR_PACK;

export interface AvatarPackInfo {
	id: string;
	name: string;
	/** Absolute GLB path; null for the built-in procedural avatar. */
	path: string | null;
	builtin: boolean;
}

export interface AvatarPackImportResult {
	success: boolean;
	pack?: AvatarPackInfo;
	canceled?: boolean;
	error?: string;
}

export function isProceduralAvatarPack(packId: string | undefined | null): boolean {
	return !packId || packId === PROCEDURAL_AVATAR_PACK;
}

/** Legacy saved `"procedural"` values and blanks fall back to the illustrated default. */
export function normalizeAvatarPackId(packId: unknown, fallback = DEFAULT_AVATAR_PACK): string {
	if (typeof packId !== "string") return fallback;
	const trimmed = packId.trim();
	if (!trimmed || trimmed === PROCEDURAL_AVATAR_PACK) return fallback;
	return trimmed;
}
