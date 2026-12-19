import Foundation
import XCTest
@testable import OpenScreenCaptureCore

final class MicrophoneVoiceProcessorTests: XCTestCase {
	private let sampleRate = 48_000

	private func makeSpeechWithBackground(seconds: Double) -> [Float] {
		let frames = Int(seconds * Double(sampleRate))
		var signal = [Float](repeating: 0, count: frames)
		var seed: UInt32 = 0x1234_5678
		for frame in 0..<frames {
			// 1 s cycle: 0.6 s of a speech-like harmonic burst, 0.4 s of background only.
			let withinSecond = Double(frame % sampleRate) / Double(sampleRate)
			let time = Double(frame) / Double(sampleRate)
			var value = 0.0
			if withinSecond < 0.6 {
				// Amplitude-modulated harmonics move like syllables rather than a steady tone.
				let envelope = 0.55 + 0.45 * sin(2 * Double.pi * 3.1 * time)
				value += 0.30 * envelope * sin(2 * Double.pi * 210 * time)
				value += 0.16 * envelope * sin(2 * Double.pi * 630 * time)
				value += 0.08 * envelope * sin(2 * Double.pi * 1_890 * time)
			}
			// Low-frequency room rumble plus a little broadband hiss.
			value += 0.07 * sin(2 * Double.pi * 52 * time)
			seed = 1_664_525 &* seed &+ 1_013_904_223
			let noise = (Double(seed & 0xFFFF) / 32_768.0 - 1.0) * 0.012
			value += noise
			signal[frame] = Float(value)
		}
		var interleaved = [Float](repeating: 0, count: frames * 2)
		for frame in 0..<frames {
			interleaved[frame * 2] = signal[frame]
			interleaved[frame * 2 + 1] = signal[frame]
		}
		return interleaved
	}

	private func process(_ input: [Float], chunkFrames: Int = 1024) -> [Float] {
		let processor = MicrophoneVoiceProcessor()
		var output: [Float] = []
		var position = 0
		while position < input.count {
			let end = min(input.count, position + chunkFrames * 2)
			output.append(contentsOf: processor.process(Array(input[position..<end])))
			position = end
		}
		output.append(contentsOf: processor.flush())
		return output
	}

	private func rms(_ interleaved: [Float], startFrame: Int, endFrame: Int) -> Double {
		let start = max(0, startFrame)
		let end = min(interleaved.count / 2, endFrame)
		guard end > start else { return 0 }
		var sum = 0.0
		for frame in start..<end {
			let value = Double(interleaved[frame * 2])
			sum += value * value
		}
		return (sum / Double(end - start)).squareRoot()
	}

	func testOutputKeepsInputLengthAndChannelLayout() {
		let input = makeSpeechWithBackground(seconds: 2)
		let output = process(input)

		XCTAssertEqual(output.count, input.count)
		for frame in stride(from: 0, to: output.count / 2, by: 97) {
			XCTAssertEqual(output[frame * 2], output[frame * 2 + 1], accuracy: 1e-6)
		}
		XCTAssertTrue(output.allSatisfy(\.isFinite))
		XCTAssertLessThan(output.prefix(2000).map { abs($0) }.max() ?? 0, 1.0)
	}

	func testAttenuatesBackgroundDuringPausesAndKeepsSpeech() {
		let input = makeSpeechWithBackground(seconds: 3)
		let output = process(input)

		// Second 2: 0.6 s speech, then 0.4 s background only. Measure the quiet tail.
		let pauseStart = sampleRate * 2 + sampleRate * 3 / 4
		let pauseEnd = sampleRate * 2 + sampleRate * 95 / 100
		let speechStart = sampleRate * 2 + sampleRate / 4
		let speechEnd = sampleRate * 2 + sampleRate / 2

		let inputPause = rms(input, startFrame: pauseStart, endFrame: pauseEnd)
		let outputPause = rms(output, startFrame: pauseStart, endFrame: pauseEnd)
		let pauseReductionDb = 20 * log10(inputPause / max(outputPause, 1e-9))
		XCTAssertGreaterThan(
			pauseReductionDb,
			6,
			"expected background in pauses to drop; got \(pauseReductionDb) dB"
		)

		let inputSpeech = rms(input, startFrame: speechStart, endFrame: speechEnd)
		let outputSpeech = rms(output, startFrame: speechStart, endFrame: speechEnd)
		let speechRatio = outputSpeech / inputSpeech
		XCTAssertGreaterThan(speechRatio, 0.55, "speech was attenuated to \(speechRatio)")
		XCTAssertLessThan(speechRatio, 1.35, "speech was boosted to \(speechRatio)")
	}

	func testHighPassRemovesLowRumble() {
		let frames = sampleRate * 2
		var input = [Float](repeating: 0, count: frames * 2)
		for frame in 0..<frames {
			let time = Double(frame) / Double(sampleRate)
			// 52 Hz rumble plus a speech-like modulated component that should remain.
			let envelope = 0.55 + 0.45 * sin(2 * Double.pi * 3 * time)
			let value =
				0.2 * sin(2 * Double.pi * 52 * time)
				+ 0.1 * envelope * sin(2 * Double.pi * 1_000 * time)
			input[frame * 2] = Float(value)
			input[frame * 2 + 1] = Float(value)
		}
		let output = process(input)
		let start = sampleRate / 2
		let end = sampleRate * 3 / 2
		let inputRumble = toneMagnitude(input, frequency: 52, start: start, end: end)
		let outputRumble = toneMagnitude(output, frequency: 52, start: start, end: end)
		let reductionDb = 20 * log10(max(inputRumble, 1e-9) / max(outputRumble, 1e-9))
		XCTAssertGreaterThan(reductionDb, 15, "52 Hz rumble only down \(reductionDb) dB")

		let inputVoice = toneMagnitude(input, frequency: 1_000, start: start, end: end)
		let outputVoice = toneMagnitude(output, frequency: 1_000, start: start, end: end)
		let voiceRatio = outputVoice / max(inputVoice, 1e-9)
		XCTAssertGreaterThan(voiceRatio, 0.4, "1 kHz component vanished (\(voiceRatio))")
	}

	/// Wind/fan-like bed (low rumble plus gusting broadband hiss) with optional speech spans.
	private func makeNoisySignal(seconds: Double, speech: [(Double, Double)]) -> [Float] {
		let frames = Int(seconds * Double(sampleRate))
		var mono = [Float](repeating: 0, count: frames)
		var seed: UInt32 = 0x9E37_79B9
		var lowNoise = 0.0
		for frame in 0..<frames {
			let time = Double(frame) / Double(sampleRate)
			let gust = 0.65 + 0.35 * sin(2 * Double.pi * 0.35 * time)
			seed = 1_664_525 &* seed &+ 1_013_904_223
			let white = Double(seed & 0xFFFF) / 32_768.0 - 1.0
			seed = 1_664_525 &* seed &+ 1_013_904_223
			let white2 = Double(seed & 0xFFFF) / 32_768.0 - 1.0
			lowNoise = 0.9 * lowNoise + 0.1 * white2
			// Broadband wind/fan bed with a low-frequency body and slow gusts (no pure tone).
			var value = 0.11 * gust * white + 0.22 * gust * lowNoise
			for (start, end) in speech where time >= start && time < end {
				let within = time - start
				let envelope = 0.55 + 0.45 * sin(2 * Double.pi * 3.1 * within)
				value += 0.24 * envelope * sin(2 * Double.pi * 180 * time)
				value += 0.12 * envelope * sin(2 * Double.pi * 540 * time)
				value += 0.06 * envelope * sin(2 * Double.pi * 1_620 * time)
			}
			mono[frame] = Float(value)
		}
		var interleaved = [Float](repeating: 0, count: frames * 2)
		for frame in 0..<frames {
			interleaved[frame * 2] = mono[frame]
			interleaved[frame * 2 + 1] = mono[frame]
		}
		return interleaved
	}

	private func rmsReductionDb(_ input: [Float], _ output: [Float], start: Double, end: Double) -> Double {
		let startFrame = Int(start * Double(sampleRate))
		let endFrame = Int(end * Double(sampleRate))
		let inputRms = rms(input, startFrame: startFrame, endFrame: endFrame)
		let outputRms = rms(output, startFrame: startFrame, endFrame: endFrame)
		return 20 * log10(max(inputRms, 1e-12) / max(outputRms, 1e-12))
	}

	func testGateCutsRoomNoiseWhenNobodyIsSpeaking() {
		let input = makeNoisySignal(seconds: 2.0, speech: [])
		let output = process(input)

		let early = rmsReductionDb(input, output, start: 0.1, end: 0.3)
		let steady = rmsReductionDb(input, output, start: 0.5, end: 1.8)
		XCTAssertGreaterThan(early, 20, "leading noise only dropped \\(early) dB")
		XCTAssertGreaterThan(steady, 30, "steady noise only dropped \\(steady) dB")
	}

	func testGateOpensForSpeechAndClosesBeforeAndAfterIt() {
		let input = makeNoisySignal(seconds: 6.8, speech: [(1.0, 5.0)])
		let output = process(input)

		let leading = rmsReductionDb(input, output, start: 0.3, end: 0.9)
		XCTAssertGreaterThan(leading, 30, "leading noise only dropped \\(leading) dB")

		let speechStart = rms(output, startFrame: sampleRate + 480, endFrame: sampleRate + 7_200)
			/ rms(input, startFrame: sampleRate + 480, endFrame: sampleRate + 7_200)
		XCTAssertGreaterThan(speechStart, 0.5, "speech onset was attenuated to \\(speechStart)")

		// Four seconds without a gap: the noise model must not treat sustained speech as noise.
		let sustained = rms(output, startFrame: sampleRate * 4 + sampleRate / 5, endFrame: sampleRate * 4 + sampleRate * 9 / 10)
			/ rms(input, startFrame: sampleRate * 4 + sampleRate / 5, endFrame: sampleRate * 4 + sampleRate * 9 / 10)
		XCTAssertGreaterThan(sustained, 0.5, "sustained speech was ducked to \\(sustained)")

		let trailing = rmsReductionDb(input, output, start: 5.9, end: 6.5)
		XCTAssertGreaterThan(trailing, 30, "trailing noise only dropped \\(trailing) dB")
	}

	func testGateStaysOpenAcrossAShortGapBetweenWords() {
		let input = makeNoisySignal(seconds: 2.6, speech: [(0.5, 1.0), (1.18, 1.7)])
		let output = process(input)

		let gapReduction = rmsReductionDb(input, output, start: 1.04, end: 1.14)
		let trailingReduction = rmsReductionDb(input, output, start: 2.2, end: 2.5)
		XCTAssertLessThan(gapReduction, trailingReduction - 8, "short word gap was gated like silence: gap \\(gapReduction) dB vs trailing \\(trailingReduction) dB")
	}

	/// Magnitude of one frequency over a window, via a single-bin DFT.
	private func toneMagnitude(
		_ interleaved: [Float],
		frequency: Double,
		start: Int,
		end: Int
	) -> Double {
		var real = 0.0
		var imaginary = 0.0
		for frame in start..<end {
			let angle = 2 * Double.pi * frequency * Double(frame) / Double(sampleRate)
			let value = Double(interleaved[frame * 2])
			real += value * cos(angle)
			imaginary += value * sin(angle)
		}
		return (real * real + imaginary * imaginary).squareRoot() / Double(end - start)
	}
}
