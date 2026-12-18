import { Upload } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useScopedT } from "@/contexts/I18nContext";
import {
	type AvatarPackInfo,
	DEFAULT_AVATAR_PACK,
	isProceduralAvatarPack,
	PROCEDURAL_AVATAR_PACK,
} from "@/lib/avatarPacks";
import styles from "./EditorShellV4.module.css";

export function AvatarPackPicker({
	value,
	disabled,
	className,
	onChange,
}: {
	value: string;
	disabled?: boolean;
	className?: string;
	onChange: (packId: string) => void;
}) {
	const ts = useScopedT("settings");
	const [packs, setPacks] = useState<AvatarPackInfo[]>([
		{ id: DEFAULT_AVATAR_PACK, name: "Original Amber", path: null, builtin: true },
	]);
	const [importing, setImporting] = useState(false);

	useEffect(() => {
		let cancelled = false;
		void window.electronAPI
			?.getAvatarPacks?.()
			.then((list) => {
				if (!cancelled && Array.isArray(list) && list.length > 0) {
					setPacks(list);
				}
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, []);

	const importPack = async () => {
		const api = window.electronAPI;
		if (!api?.importAvatarPack) return;
		setImporting(true);
		try {
			const result = await api.importAvatarPack();
			if (result.success && result.pack) {
				setPacks((current) => [
					...current.filter((pack) => pack.id !== result.pack?.id),
					result.pack as AvatarPackInfo,
				]);
				onChange(result.pack.id);
			} else if (!result.canceled) {
				toast.error(ts("layout.webcamAvatarImportFailed"));
			}
		} catch {
			toast.error(ts("layout.webcamAvatarImportFailed"));
		} finally {
			setImporting(false);
		}
	};

	const packLabel = (pack: AvatarPackInfo) =>
		pack.id === PROCEDURAL_AVATAR_PACK || isProceduralAvatarPack(pack.id)
			? ts("layout.webcamAvatarProcedural")
			: pack.name || pack.id.split(/[\\/]/).pop() || pack.id;

	return (
		<div className={`${styles.avatarPackPicker}${className ? ` ${className}` : ""}`}>
			<div
				className={styles.avatarPackList}
				role="group"
				aria-label={ts("layout.webcamAvatarPack")}
			>
				{packs.map((pack) => {
					const active =
						pack.id === value || (isProceduralAvatarPack(value) && isProceduralAvatarPack(pack.id));
					return (
						<button
							key={pack.id}
							type="button"
							aria-pressed={active}
							disabled={disabled}
							onClick={() => onChange(pack.id)}
							className={`${styles.avatarPackBtn}${active ? ` ${styles.avatarPackBtnActive}` : ""}`}
						>
							{packLabel(pack)}
						</button>
					);
				})}
			</div>
			<button
				type="button"
				className={styles.avatarPackImportBtn}
				disabled={disabled || importing}
				onClick={() => void importPack()}
			>
				<Upload size={13} />
				<span>{ts("layout.webcamAvatarImport")}</span>
			</button>
		</div>
	);
}
