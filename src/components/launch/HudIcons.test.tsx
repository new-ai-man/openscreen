// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { getHudAudioEnergy, MicIcon, VolumeIcon } from "./HudIcons";

describe("HUD audio energy", () => {
	it("gates silence and reaches full energy at conversational levels", () => {
		expect(getHudAudioEnergy(0)).toBe(0);
		expect(getHudAudioEnergy(3)).toBe(0);
		expect(getHudAudioEnergy(Number.NaN)).toBe(0);
		expect(getHudAudioEnergy(6)).toBeGreaterThan(0);
		expect(getHudAudioEnergy(24)).toBeGreaterThan(0.5);
		expect(getHudAudioEnergy(45)).toBe(1);
		expect(getHudAudioEnergy(100)).toBe(1);
	});

	it("makes the microphone capsule fill and waves grow with the level", () => {
		const { container, rerender } = render(<MicIcon muted={false} level={0} />);
		const quiet = container.innerHTML;

		rerender(<MicIcon muted={false} level={80} />);
		const loud = container.innerHTML;

		expect(loud).not.toEqual(quiet);
		expect(loud).toContain('opacity="1"');
		expect(quiet).not.toContain('opacity="1"');
	});

	it("animates the system-audio equalizer bars with the level", () => {
		const { container, rerender } = render(<VolumeIcon muted={false} level={0} />);
		const quiet = container.innerHTML;

		rerender(<VolumeIcon muted={false} level={80} />);
		const loud = container.innerHTML;

		expect(loud).not.toEqual(quiet);
		expect(loud).toContain("scaleY(1)");
		expect(quiet).not.toContain("scaleY(1)");
	});

	it("keeps the muted glyphs distinct from the live ones", () => {
		const { container: mutedMic } = render(<MicIcon muted={true} level={80} />);
		const { container: liveMic } = render(<MicIcon muted={false} level={80} />);
		const { container: mutedAudio } = render(<VolumeIcon muted={true} level={80} />);
		const { container: liveAudio } = render(<VolumeIcon muted={false} level={80} />);

		expect(mutedMic.innerHTML).not.toEqual(liveMic.innerHTML);
		expect(mutedAudio.innerHTML).not.toEqual(liveAudio.innerHTML);
	});
});
