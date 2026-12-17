/** Built-in procedural shader avatar; anything else is a GLB file path. */
export const PROCEDURAL_AVATAR_PACK = "procedural";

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
