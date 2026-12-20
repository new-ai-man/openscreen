import type { useScopedT } from "@/contexts/I18nContext";
import type { AxcutDocument } from "@/lib/ai-edition/schema";

export type Translate = ReturnType<typeof useScopedT>;

export interface StudioToolPanelProps {
	document: AxcutDocument;
	onWrite: (mutate: (doc: AxcutDocument) => AxcutDocument) => Promise<boolean>;
	t: Translate;
}
