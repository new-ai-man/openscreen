import Foundation
import OpenScreenCaptureCore

/// `--system-audio-meter`: a live 0..100 level of what the Mac is playing, without recording.
///
/// Used by the HUD's system-audio tile so its equalizer icon moves with the sound. It runs a
/// private Core Audio process tap (same grant as a picker take's system audio, see
/// `SystemAudioTap`) and prints one `system-audio-level` event at ~12 Hz. The app stops it by
/// closing stdin or by sending `stop`.
@available(macOS 14.2, *)
final class SystemAudioMeter {
	private var tap: SystemAudioTap?
	private let emitIntervalNanos: UInt64 = 80_000_000
	private var lastEmitNanos: UInt64 = 0
	private var smoothedRMS: Float = 0

	func start() throws {
		let tap = SystemAudioTap(
			onBuffer: { _ in },
			onLevel: { [weak self] rms in self?.handle(rms) }
		)
		try tap.start()
		self.tap = tap
	}

	func stop() {
		tap?.stop()
		tap = nil
	}

	private func handle(_ rms: Float) {
		// Fast attack, slow release: keeps the bars alive across the gaps between words
		// and lets them fall back smoothly when the sound stops.
		smoothedRMS = max(rms, smoothedRMS * 0.82)
		let now = DispatchTime.now().uptimeNanoseconds
		guard now &- lastEmitNanos >= emitIntervalNanos else { return }
		lastEmitNanos = now
		let level = min(100.0, sqrt(Double(max(0, smoothedRMS))) * 140.0)
		emit(["event": "system-audio-level", "level": level])
	}
}
