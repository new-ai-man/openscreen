import Accelerate
import Foundation

/// Speech-focused cleanup for the microphone stream: a 4th-order high-pass at 90 Hz
/// (MacBook microphones pick up a lot of low rumble) followed by a streaming spectral
/// noise suppressor.
///
/// Why this exists next to the system's Voice Isolation mode: macOS only offers Voice
/// Isolation to apps whose bundle identity supports it (the signed `Openscreen` bundle
/// does; Electron's ad-hoc dev bundle does not, and falls back to the Standard mic mode,
/// leaving room tone audible under the voice). This processor is applied to the decoded
/// microphone stream in-process, so the recording gets a consistent voice-focused result
/// in both builds. It is deliberately conservative: a minimum gain of about -24 dB and
/// smooth gain interpolation across time and frequency, so there is no musical-noise
/// "electric" artefact while quiet background is pulled down noticeably. A gentle
/// presence/air EQ and a small makeup gain with a peak limiter then bring the voice
/// forward — clearer and a little brighter without clipping.
///
/// Streaming contract: input and output are interleaved 48 kHz stereo. Output samples
/// line up one-for-one with input samples but are produced with `frameSize - hop` frames
/// of latency, so call `flush()` at the end of the take to get the tail. The caller is
/// responsible for placing output on the original timeline (output sample i belongs to
/// input sample i).
public final class MicrophoneVoiceProcessor {
	public static let sampleRate: Double = 48_000
	/// Frames of algorithmic delay between feeding input and receiving its output.
	public static let latencyFrames = frameSize - hop

	private static let frameSize = 1024
	private static let hop = 256
	private static let halfFrame = frameSize / 2
	private static let channelCount = 2
	private static let blockFrames = 100
	private static let historyBlocks = 3
	private static let noiseBias: Float = 2.1
	private static let oversubtraction: Float = 1.5
	private static let gainFloor: Float = 0.06
	private static let timeSmoothing: Float = 0.75
	private static let powerSmoothing: Float = 0.8
	private static let highPassCutoff = 90.0
	/// Small makeup after the denoiser so the cleaned voice is not quieter than the raw mic.
	private static let makeupGain = 1.26
	private static let limiterCeiling = 0.95
	/// Voice-activity gate: closes to `gateFloor` during speech-free stretches so leading,
	/// trailing and inter-sentence room noise is cut, while the spectral denoiser stays gentle.
	private static let voiceBandLowBin = 5 // ~234 Hz
	private static let voiceBandHighBin = 85 // ~3.98 kHz
	private static let vadOnRatio: Float = 3.5
	/// Two consecutive loud/periodic hops (~10 ms) before opening: single noise spikes alone
	/// must not open the gate.
	private static let vadOnHops = 2
	/// Keep the gate open through short gaps between words and unvoiced tails.
	private static let gateHangoverHops = 60 // 60 * 256 / 48000 = 320 ms
	/// About -36.5 dB: leaves no audible wind/hiss bed under the voice.
	private static let gateFloor: Float = 0.015
	private static let voicedCorrelationThreshold: Float = 0.5

	private let log2n = vDSP_Length(10)
	private let fftSetup: FFTSetup
	private let window: [Float]
	private let windowSquared: [Float]
	private let zerosHop: [Float]

	private var hpA: [Biquad]
	private var hpB: [Biquad]
	/// Post-denoise voice shaping: a little less low-mid mud, more presence and air.
	private var eqMid: [Biquad]
	private var eqPresence: [Biquad]
	private var eqAir: [Biquad]
	private var frameBuffers: [[Float]]
	private var olaTails: [[Float]]
	private var normTail: [Float]
	private var smoothedPower: [[Float]]
	private var currentBlockMin: [[Float]]
	private var blockHistory: [[[Float]]]
	private var historyNexts: [Int]
	private var historyCounts: [Int]
	private var blockFrameCounts: [Int]
	private var gainPrevious: [[Float]]
	private var limiterEnvelope = 0.0
	private let limiterAttack: Double
	private let limiterRelease: Double
	private var fedFrames: Int64 = 0
	private var emittedFrames: Int64 = 0

	// Voice activity / gate state. Hops are 256 frames (5.3 ms).
	private var voiceBandSmooth: Float = 0
	private var voiceFloor: Float = 0
	private var voiceFloorReady = false
	private var voiceHoldHops = 0
	private var voiceCandidateHops = 0
	private var gateGain: Float = 0.015
	private var voiceActiveThisFrame = false
	private var frameIsDigitalSilence = false
	private let bandSmoothing: Float
	private let noiseFloorRise: Float
	private let noiseFloorFall: Float
	private let gateAttack: Float
	private let gateRelease: Float

	public init() {
		fftSetup = vDSP_create_fftsetup(log2n, FFTRadix(kFFTRadix2))!
		var hann = [Float](repeating: 0, count: Self.frameSize)
		for n in 0..<Self.frameSize {
			hann[n] = Float(0.5 - 0.5 * cos(2 * Double.pi * Double(n) / Double(Self.frameSize)))
		}
		window = hann
		windowSquared = hann.map { $0 * $0 }
		zerosHop = [Float](repeating: 0, count: Self.hop)

		hpA = (0..<Self.channelCount).map { _ in
			Biquad.highPass(cutoff: Self.highPassCutoff, q: 0.5412, sampleRate: Self.sampleRate)
		}
		hpB = (0..<Self.channelCount).map { _ in
			Biquad.highPass(cutoff: Self.highPassCutoff, q: 1.3066, sampleRate: Self.sampleRate)
		}
		eqMid = (0..<Self.channelCount).map { _ in
			Biquad.peaking(frequency: 260, q: 0.9, gainDB: -1.5, sampleRate: Self.sampleRate)
		}
		eqPresence = (0..<Self.channelCount).map { _ in
			Biquad.peaking(frequency: 3_200, q: 0.9, gainDB: 3.5, sampleRate: Self.sampleRate)
		}
		eqAir = (0..<Self.channelCount).map { _ in
			Biquad.highShelf(frequency: 6_500, gainDB: 2.5, sampleRate: Self.sampleRate)
		}
		frameBuffers = (0..<Self.channelCount).map { _ in [] }
		olaTails = (0..<Self.channelCount).map { _ in
			[Float](repeating: 0, count: Self.frameSize)
		}
		normTail = [Float](repeating: 0, count: Self.frameSize)
		// Bins 0...N/2 map to DC, the packed Nyquist value, and the positive frequencies.
		let binCount = Self.halfFrame + 1
		smoothedPower = (0..<Self.channelCount).map { _ in
			[Float](repeating: 0, count: binCount)
		}
		currentBlockMin = (0..<Self.channelCount).map { _ in
			[Float](repeating: .greatestFiniteMagnitude, count: binCount)
		}
		blockHistory = (0..<Self.channelCount).map { _ in
			(0..<Self.historyBlocks).map { _ in [Float](repeating: .greatestFiniteMagnitude, count: binCount) }
		}
		historyNexts = [Int](repeating: 0, count: Self.channelCount)
		historyCounts = [Int](repeating: 0, count: Self.channelCount)
		blockFrameCounts = [Int](repeating: 0, count: Self.channelCount)
		gainPrevious = (0..<Self.channelCount).map { _ in
			[Float](repeating: 1, count: binCount)
		}
		// Fast attack keeps peaks under the ceiling; slower release avoids gain pumping.
		limiterAttack = exp(-1.0 / (0.0002 * Self.sampleRate))
		limiterRelease = exp(-1.0 / (0.08 * Self.sampleRate))
		let hopSeconds = Double(Self.hop) / Self.sampleRate
		bandSmoothing = Float(exp(-hopSeconds / 0.03))
		noiseFloorRise = Float(1 - exp(-hopSeconds / 1.5))
		noiseFloorFall = Float(exp(-hopSeconds / 0.5))
		gateAttack = Float(exp(-hopSeconds / 0.008))
		gateRelease = Float(exp(-hopSeconds / 0.09))
	}

	deinit {
		vDSP_destroy_fftsetup(fftSetup)
	}

	/// Feeds interleaved stereo samples and returns whatever output is complete.
	public func process(_ samples: [Float]) -> [Float] {
		let frames = samples.count / 2
		guard frames > 0 else {
			return []
		}
		fedFrames += Int64(frames)
		for frame in 0..<frames {
			for channel in 0..<2 {
				let raw = Double(samples[frame * 2 + channel])
				let filtered = hpB[channel].process(hpA[channel].process(raw))
				frameBuffers[channel].append(Float(filtered))
			}
		}
		return renderAvailable()
	}

	/// Completes the last partial window so every fed input frame gets an output sample.
	public func flush() -> [Float] {
		let needed = Int(fedFrames - emittedFrames)
		guard needed > 0 else {
			return []
		}
		var output: [Float] = []
		output.reserveCapacity(Self.channelCount * needed)
		var guardCount = 0
		while Int64(output.count / Self.channelCount) < needed, guardCount < Self.frameSize / Self.hop + 4 {
			// Pad with zeros without counting them as input: the frames still buffered
			// inside the STFT need those zeros to finish their windows.
			for channel in 0..<2 {
				frameBuffers[channel].append(contentsOf: [Float](repeating: 0, count: Self.hop))
			}
			output.append(contentsOf: renderAvailable())
			guardCount += 1
		}
		if output.count > Self.channelCount * needed {
			output.removeLast(output.count - Self.channelCount * needed)
		}
		return output
	}

	private func renderAvailable() -> [Float] {
		var output: [Float] = []
		while let first = frameBuffers.first, first.count >= Self.frameSize {
			var processed: [[Float]] = []
			processed.reserveCapacity(Self.channelCount)
			for channel in 0..<Self.channelCount {
				let frame = Array(frameBuffers[channel][0..<Self.frameSize])
				processed.append(processFrame(frame, channel: channel))
			}

			for channel in 0..<Self.channelCount {
				for index in 0..<Self.frameSize {
					olaTails[channel][index] += processed[channel][index]
				}
			}
			for index in 0..<Self.frameSize {
				normTail[index] += windowSquared[index]
			}

			for index in 0..<Self.hop {
				let norm = normTail[index]
				var left = 0.0
				var right = 0.0
				for channel in 0..<Self.channelCount {
					let denoised = norm > 1e-8 ? Double(olaTails[channel][index] / norm) : 0
					let shaped = eqAir[channel].process(
						eqPresence[channel].process(
							eqMid[channel].process(denoised)
						)
					) * Self.makeupGain
					if channel == 0 {
						left = shaped
					} else {
						right = shaped
					}
				}
				let peak = max(abs(left), abs(right))
				if peak > limiterEnvelope {
					limiterEnvelope = limiterAttack * limiterEnvelope + (1 - limiterAttack) * peak
				} else {
					limiterEnvelope = limiterRelease * limiterEnvelope + (1 - limiterRelease) * peak
				}
				let limitGain =
					limiterEnvelope > Self.limiterCeiling
					? Self.limiterCeiling / limiterEnvelope
					: 1.0
				let gate = Double(gateGain)
				output.append(Float(max(-0.98, min(0.98, left * limitGain * gate))))
				output.append(Float(max(-0.98, min(0.98, right * limitGain * gate))))
			}

			for channel in 0..<Self.channelCount {
				olaTails[channel].removeFirst(Self.hop)
				olaTails[channel].append(contentsOf: zerosHop)
				frameBuffers[channel].removeFirst(Self.hop)
			}
			normTail.removeFirst(Self.hop)
			normTail.append(contentsOf: zerosHop)
			emittedFrames += Int64(Self.hop)
		}
		return output
	}

	private func processFrame(_ frame: [Float], channel: Int) -> [Float] {
		var windowed = [Float](repeating: 0, count: Self.frameSize)
		for index in 0..<Self.frameSize {
			windowed[index] = frame[index] * window[index]
		}

		var real = [Float](repeating: 0, count: Self.halfFrame)
		var imag = [Float](repeating: 0, count: Self.halfFrame)
		real.withUnsafeMutableBufferPointer { realPointer in
			imag.withUnsafeMutableBufferPointer { imagPointer in
				var split = DSPSplitComplex(
					realp: realPointer.baseAddress!,
					imagp: imagPointer.baseAddress!
				)
				windowed.withUnsafeBufferPointer { source in
					source.baseAddress!.withMemoryRebound(to: DSPComplex.self, capacity: Self.halfFrame) {
						complex in
						vDSP_ctoz(complex, 2, &split, 1, vDSP_Length(Self.halfFrame))
					}
				}
				vDSP_fft_zrip(fftSetup, &split, 1, log2n, FFTDirection(FFT_FORWARD))
			}
		}

		// Packed layout: bin 0 is DC in real[0] and Nyquist in imag[0]; 1..<halfFrame are normal.
		let binCount = Self.halfFrame + 1
		var power = [Float](repeating: 0, count: binCount)
		power[0] = real[0] * real[0]
		power[Self.halfFrame] = imag[0] * imag[0]
		for bin in 1..<Self.halfFrame {
			power[bin] = real[bin] * real[bin] + imag[bin] * imag[bin]
		}

		if channel == 0 {
			updateVoiceGate(power: power, frame: frame)
		}
		if !frameIsDigitalSilence {
			updateNoiseModel(
				power: power,
				channel: channel,
				freezeMinimum: voiceActiveThisFrame || voiceCandidateHops > 0
			)
		}

		// Noise estimate: minimum smoothed power over the last ~1.6 s, biased upward
		// because the minimum of a smoothed periodogram under-estimates its mean.
		var noise = [Float](repeating: 0, count: binCount)
		let historyCount = historyCounts[channel]
		for bin in 0..<binCount {
			var minimum = currentBlockMin[channel][bin]
			if historyCount > 0 {
				for slot in 0..<historyCount {
					minimum = min(minimum, blockHistory[channel][slot][bin])
				}
			}
			// No floor learned yet (speech from the very first frame): trust the signal and
			// leave the gain at 1 instead of turning the sentinel into an infinite estimate.
			noise[bin] =
				minimum == .greatestFiniteMagnitude
				? 0
				: max(minimum, 1e-12) * Self.noiseBias
		}

		var gain = [Float](repeating: Self.gainFloor, count: binCount)
		for bin in 0..<binCount {
			let smoothed = smoothedPower[channel][bin]
			let ratio = noise[bin] / max(smoothed, 1e-20)
			gain[bin] = min(max(1 - Self.oversubtraction * ratio, Self.gainFloor), 1)
		}
		// Smooth across neighbours and over time: hard per-bin switching is what makes a
		// noisier denoiser sound like bubbling "electrical" artifacts.
		var smoothedGain = gain
		if Self.halfFrame > 1 {
			for bin in 1..<Self.halfFrame {
				smoothedGain[bin] = 0.25 * gain[bin - 1] + 0.5 * gain[bin] + 0.25 * gain[bin + 1]
			}
		}
		for bin in 0..<binCount {
			let next =
				Self.timeSmoothing * gainPrevious[channel][bin]
				+ (1 - Self.timeSmoothing) * smoothedGain[bin]
			gainPrevious[channel][bin] = next
			smoothedGain[bin] = next
		}

		real[0] *= smoothedGain[0]
		imag[0] *= smoothedGain[Self.halfFrame]
		for bin in 1..<Self.halfFrame {
			real[bin] *= smoothedGain[bin]
			imag[bin] *= smoothedGain[bin]
		}

		var output = [Float](repeating: 0, count: Self.frameSize)
		real.withUnsafeMutableBufferPointer { realPointer in
			imag.withUnsafeMutableBufferPointer { imagPointer in
				var split = DSPSplitComplex(
					realp: realPointer.baseAddress!,
					imagp: imagPointer.baseAddress!
				)
				vDSP_fft_zrip(fftSetup, &split, 1, log2n, FFTDirection(FFT_INVERSE))
				output.withUnsafeMutableBufferPointer { destination in
					destination.baseAddress!.withMemoryRebound(
						to: DSPComplex.self,
						capacity: Self.halfFrame
					) { complex in
						vDSP_ztoc(&split, 1, complex, 2, vDSP_Length(Self.halfFrame))
					}
				}
			}
		}
		let scale = Float(1.0 / Double(2 * Self.frameSize))
		for index in 0..<Self.frameSize {
			output[index] *= window[index] * scale
		}
		return output
	}

	/// Tracks whether the microphone is carrying speech. Speech is either clearly above the
	/// learned noise floor in the voice band, or voiced (periodic) even when a loud fan/wind
	/// bed keeps the raw energy ratio low. Periodicity is measured on a 12 kHz decimation of
	/// the high-passed frame, looking for a pitch peak between ~75 and 400 Hz.
	private func updateVoiceGate(power: [Float], frame: [Float]) {
		var peak: Float = 0
		for sample in frame {
			peak = max(peak, abs(sample))
		}
		let digitalSilence = peak < 1e-6
		frameIsDigitalSilence = digitalSilence
		if digitalSilence {
			// Packet-gap padding or a muted frame: never let it collapse the floor or close early.
			if voiceHoldHops > 0 {
				voiceHoldHops -= 1
				voiceActiveThisFrame = true
			} else {
				voiceActiveThisFrame = false
			}
			advanceGate(active: voiceActiveThisFrame)
			return
		}

		var bandPower: Float = 0
		for bin in Self.voiceBandLowBin...Self.voiceBandHighBin {
			bandPower += power[bin]
		}
		if voiceBandSmooth == 0 {
			voiceBandSmooth = bandPower
		} else {
			voiceBandSmooth =
				bandSmoothing * voiceBandSmooth + (1 - bandSmoothing) * bandPower
		}
		if !voiceFloorReady {
			voiceFloor = max(voiceBandSmooth, 1e-12)
			voiceFloorReady = true
		}
		let ratio = voiceBandSmooth / max(voiceFloor, 1e-12)
		let triggered = ratio >= Self.vadOnRatio || isVoicedSpeech(frame: frame)
		if triggered {
			voiceCandidateHops = min(Self.vadOnHops, voiceCandidateHops + 1)
			if voiceCandidateHops >= Self.vadOnHops {
				voiceHoldHops = Self.gateHangoverHops
			}
		} else {
			voiceCandidateHops = 0
		}
		var active = voiceHoldHops > 0
		if active {
			voiceHoldHops -= 1
		}
		voiceActiveThisFrame = active
		if !active {
			if voiceBandSmooth < voiceFloor {
				voiceFloor = voiceBandSmooth + noiseFloorFall * (voiceFloor - voiceBandSmooth)
			} else {
				voiceFloor += (voiceBandSmooth - voiceFloor) * noiseFloorRise
			}
			voiceFloor = max(voiceFloor, 1e-12)
		}
		advanceGate(active: active)
	}

	private func advanceGate(active: Bool) {
		let target: Float = active ? 1 : Self.gateFloor
		if target > gateGain {
			gateGain = gateAttack * gateGain + (1 - gateAttack) * target
		} else {
			gateGain = gateRelease * gateGain + (1 - gateRelease) * target
		}
	}

	private func isVoicedSpeech(frame: [Float]) -> Bool {
		let decimation = 4
		let count = frame.count / decimation
		guard count >= 128 else {
			return false
		}
		var samples = [Float](repeating: 0, count: count)
		var mean: Float = 0
		for index in 0..<count {
			let value = frame[index * decimation]
			samples[index] = value
			mean += value
		}
		mean /= Float(count)
		var total: Float = 0
		for index in 0..<count {
			samples[index] -= mean
			total += samples[index] * samples[index]
		}
		guard total > 1e-7 else {
			return false
		}
		let lowRate = Self.sampleRate / Double(decimation)
		let minLag = Int(lowRate / 1_000) // ~12 samples = 1 ms
		let maxLag = min(count - 32, Int(lowRate / 75)) // ~160 samples = 13.3 ms
		guard maxLag > minLag else {
			return false
		}
		var best: Float = 0
		for lag in minLag...maxLag {
			var dot: Float = 0
			var energyA: Float = 0
			var energyB: Float = 0
			let span = count - lag
			for index in 0..<span {
				let a = samples[index]
				let b = samples[index + lag]
				dot += a * b
				energyA += a * a
				energyB += b * b
			}
			let denominator = (energyA * energyB).squareRoot()
			if denominator > 1e-9 {
				best = max(best, dot / denominator)
			}
		}
		return best >= Self.voicedCorrelationThreshold
	}

	private func updateNoiseModel(power: [Float], channel: Int, freezeMinimum: Bool) {
		let binCount = Self.halfFrame + 1
		for bin in 0..<binCount {
			let previous = smoothedPower[channel][bin]
			let smoothed =
				previous == 0
				? power[bin]
				: Self.powerSmoothing * previous + (1 - Self.powerSmoothing) * power[bin]
			smoothedPower[channel][bin] = smoothed
		}
		// During speech, hold the minimum-statistics estimate at the background level: without
		// this the speech valleys become the "noise" estimate after ~1.6 s and the processor
		// ducks whole sentences, which then releases as a noise swell in the pause.
		guard !freezeMinimum else {
			return
		}
		for bin in 0..<binCount {
			currentBlockMin[channel][bin] = min(currentBlockMin[channel][bin], smoothedPower[channel][bin])
		}
		blockFrameCounts[channel] += 1
		if blockFrameCounts[channel] >= Self.blockFrames {
			blockFrameCounts[channel] = 0
			let slot = historyNexts[channel]
			blockHistory[channel][slot] = currentBlockMin[channel]
			historyNexts[channel] = (slot + 1) % Self.historyBlocks
			historyCounts[channel] = min(Self.historyBlocks, historyCounts[channel] + 1)
			currentBlockMin[channel] = [Float](
				repeating: .greatestFiniteMagnitude,
				count: binCount
			)
		}
	}

	private struct Biquad {
		private let b0: Double
		private let b1: Double
		private let b2: Double
		private let a1: Double
		private let a2: Double
		private var z1 = 0.0
		private var z2 = 0.0

		private init(b0: Double, b1: Double, b2: Double, a1: Double, a2: Double) {
			self.b0 = b0
			self.b1 = b1
			self.b2 = b2
			self.a1 = a1
			self.a2 = a2
		}

		static func highPass(cutoff: Double, q: Double, sampleRate: Double) -> Biquad {
			let omega = 2 * Double.pi * cutoff / sampleRate
			let cosine = cos(omega)
			let alpha = sin(omega) / (2 * q)
			let a0 = 1 + alpha
			return Biquad(
				b0: ((1 + cosine) / 2) / a0,
				b1: (-(1 + cosine)) / a0,
				b2: ((1 + cosine) / 2) / a0,
				a1: (-2 * cosine) / a0,
				a2: (1 - alpha) / a0
			)
		}

		static func peaking(
			frequency: Double,
			q: Double,
			gainDB: Double,
			sampleRate: Double
		) -> Biquad {
			let a = pow(10, gainDB / 40)
			let omega = 2 * Double.pi * frequency / sampleRate
			let cosine = cos(omega)
			let alpha = sin(omega) / (2 * q)
			let a0 = 1 + alpha / a
			return Biquad(
				b0: (1 + alpha * a) / a0,
				b1: (-2 * cosine) / a0,
				b2: (1 - alpha * a) / a0,
				a1: (-2 * cosine) / a0,
				a2: (1 - alpha / a) / a0
			)
		}

		static func highShelf(frequency: Double, gainDB: Double, sampleRate: Double) -> Biquad {
			let a = pow(10, gainDB / 40)
			let omega = 2 * Double.pi * frequency / sampleRate
			let cosine = cos(omega)
			let alpha = sin(omega) / 2 * 2.0.squareRoot()
			let twoRootAAlpha = 2 * a.squareRoot() * alpha
			let a0 = (a + 1) - (a - 1) * cosine + twoRootAAlpha
			return Biquad(
				b0: (a * ((a + 1) + (a - 1) * cosine + twoRootAAlpha)) / a0,
				b1: (-2 * a * ((a - 1) + (a + 1) * cosine)) / a0,
				b2: (a * ((a + 1) + (a - 1) * cosine - twoRootAAlpha)) / a0,
				a1: (2 * ((a - 1) - (a + 1) * cosine)) / a0,
				a2: ((a + 1) - (a - 1) * cosine - twoRootAAlpha) / a0
			)
		}

		mutating func process(_ input: Double) -> Double {
			let output = b0 * input + z1
			z1 = b1 * input - a1 * output + z2
			z2 = b2 * input - a2 * output
			return output
		}
	}
}
