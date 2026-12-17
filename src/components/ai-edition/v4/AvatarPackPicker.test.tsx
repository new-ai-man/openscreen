// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AvatarPackPicker } from "./AvatarPackPicker";

vi.mock("@/contexts/I18nContext", () => ({
	useScopedT: () => (key: string) => key,
}));

vi.mock("sonner", () => ({
	toast: { error: vi.fn() },
}));

describe("AvatarPackPicker", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		Object.assign(window as unknown as { electronAPI: unknown }, {
			electronAPI: {
				getAvatarPacks: vi.fn(async () => [
					{ id: "procedural", name: "", path: null, builtin: true },
					{ id: "/packs/amber.glb", name: "Amber", path: "/packs/amber.glb", builtin: false },
				]),
				importAvatarPack: vi.fn(async () => ({
					success: true,
					pack: { id: "/user/new.glb", name: "New", path: "/user/new.glb", builtin: false },
				})),
			},
		});
	});

	it("lists avatar packs and reports the picked pack", async () => {
		const onChange = vi.fn();
		render(<AvatarPackPicker value="procedural" onChange={onChange} />);

		expect(await screen.findByRole("button", { name: "Amber" })).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "Amber" }));
		expect(onChange).toHaveBeenCalledWith("/packs/amber.glb");
	});

	it("imports a GLB pack and selects it", async () => {
		const onChange = vi.fn();
		render(<AvatarPackPicker value="procedural" onChange={onChange} />);

		fireEvent.click(screen.getByRole("button", { name: "layout.webcamAvatarImport" }));
		await waitFor(() => expect(onChange).toHaveBeenCalledWith("/user/new.glb"));
		expect(await screen.findByRole("button", { name: "New" })).toBeInTheDocument();
	});
});
