import AudioToolbox
import CoreAudio
import CoreMedia
import Foundation
import OpenScreenCaptureCore

/// System audio from a Core Audio process tap, for takes recorded from Apple's picker.
///
/// A picker-based capture needs no Screen Recording grant, but its system audio does:
/// without the grant ScreenCaptureKit delivers the audio buffers and fills them with zeros
/// (measured on macOS 26.5). A process tap is gated by a separate, narrower permission --
/// "System Audio Recording Only", `NSAudioCaptureUsageDescription` -- that covers the sound
/// the Mac plays and nothing on screen. With it, a picked take records system audio with no
/// Screen Recording grant at all, in the same process and without a relaunch (also measured).
///
/// Starting the tap blocks until the user answers macOS' prompt the first time it is asked,
/// so callers keep it off any path with a deadline.
///
/// Buffers are handed over as `CMSampleBuffer`s stamped on the host clock, the domain
/// ScreenCaptureKit's audio used, so they take the recorder's existing pause and retime path.
@available(macOS 14.2, *)
final class SystemAudioTap {
	private let queue = DispatchQueue(label: "app.openscreen.sck-helper.system-audio-tap")
	private let onBuffer: (CMSampleBuffer) -> Void
	private let onLevel: ((Float) -> Void)?
	private var tapID = AudioObjectID(kAudioObjectUnknown)
	private var aggregateID = AudioObjectID(kAudioObjectUnknown)
	private var procID: AudioDeviceIOProcID?

	init(onBuffer: @escaping (CMSampleBuffer) -> Void, onLevel: ((Float) -> Void)? = nil) {
		self.onBuffer = onBuffer
		self.onLevel = onLevel
	}

	/// RMS of one tap IO cycle, 0..1, for a live level meter. Float32 is what a process tap
	/// delivers on every macOS that has taps; anything else reads as silence.
	private static func rmsLevel(
		_ bufferList: UnsafePointer<AudioBufferList>,
		format: CMAudioFormatDescription
	) -> Float {
		guard let asbd = CMAudioFormatDescriptionGetStreamBasicDescription(format)?.pointee,
			(asbd.mFormatFlags & kAudioFormatFlagIsFloat) != 0,
			asbd.mBitsPerChannel == 32
		else {
			return 0
		}
		let buffers = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: bufferList))
		var sum: Double = 0
		var count = 0
		for buffer in buffers {
			guard let data = buffer.mData else { continue }
			let samples = data.assumingMemoryBound(to: Float.self)
			let sampleCount = Int(buffer.mDataByteSize) / MemoryLayout<Float>.size
			for index in 0..<sampleCount {
				let value = Double(samples[index])
				sum += value * value
			}
			count += sampleCount
		}
		guard count > 0 else { return 0 }
		return Float(sqrt(sum / Double(count)))
	}

	struct TapError: Error, CustomStringConvertible {
		let call: String
		let status: OSStatus
		var description: String { "\(call) failed (OSStatus \(status))" }
	}

	private static func check(_ status: OSStatus, _ call: String) throws {
		guard status == noErr else {
			throw TapError(call: call, status: status)
		}
	}

	/// Starts the tap. Blocks while macOS' permission prompt is on screen.
	///
	/// All or nothing: a failure part-way releases whatever was already created, so a tap
	/// that never started holds no Core Audio objects, whoever does or does not stop it later.
	func start() throws {
		var didStart = false
		defer {
			if !didStart {
				stop()
			}
		}

		// Nothing to exclude: the helper plays no sound, which is all ScreenCaptureKit's
		// `excludesCurrentProcessAudio` ever took out.
		let description = CATapDescription(stereoGlobalTapButExcludeProcesses: [])
		description.uuid = UUID()
		description.isPrivate = true
		description.muteBehavior = .unmuted
		try Self.check(AudioHardwareCreateProcessTap(description, &tapID), "AudioHardwareCreateProcessTap")

		let format = try tapFormat()
		let aggregate: [String: Any] = [
			kAudioAggregateDeviceNameKey: "OpenScreen system audio",
			kAudioAggregateDeviceUIDKey: UUID().uuidString,
			kAudioAggregateDeviceIsPrivateKey: true,
			kAudioAggregateDeviceIsStackedKey: false,
			kAudioAggregateDeviceTapAutoStartKey: true,
			kAudioAggregateDeviceTapListKey: [[kAudioSubTapUIDKey: description.uuid.uuidString]],
		]
		try Self.check(
			AudioHardwareCreateAggregateDevice(aggregate as CFDictionary, &aggregateID),
			"AudioHardwareCreateAggregateDevice"
		)

		let onBuffer = self.onBuffer
		let onLevel = self.onLevel
		try Self.check(
			AudioDeviceCreateIOProcIDWithBlock(&procID, aggregateID, queue) { _, input, inputTime, _, _ in
				let timestamp = inputTime.pointee
				let hostTime = timestamp.mFlags.contains(.hostTimeValid)
					? timestamp.mHostTime
					: mach_absolute_time()
				if let onLevel {
					onLevel(Self.rmsLevel(input, format: format))
				}
				if let sampleBuffer = makeAudioSampleBuffer(copying: input, format: format, hostTime: hostTime) {
					onBuffer(sampleBuffer)
				}
			},
			"AudioDeviceCreateIOProcIDWithBlock"
		)
		try Self.check(AudioDeviceStart(aggregateID, procID), "AudioDeviceStart")
		didStart = true
	}

	func stop() {
		if let procID {
			AudioDeviceStop(aggregateID, procID)
			AudioDeviceDestroyIOProcID(aggregateID, procID)
			self.procID = nil
		}
		if aggregateID != kAudioObjectUnknown {
			AudioHardwareDestroyAggregateDevice(aggregateID)
			aggregateID = AudioObjectID(kAudioObjectUnknown)
		}
		if tapID != kAudioObjectUnknown {
			AudioHardwareDestroyProcessTap(tapID)
			tapID = AudioObjectID(kAudioObjectUnknown)
		}
	}

	private func tapFormat() throws -> CMAudioFormatDescription {
		var asbd = AudioStreamBasicDescription()
		var size = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
		var address = AudioObjectPropertyAddress(
			mSelector: kAudioTapPropertyFormat,
			mScope: kAudioObjectPropertyScopeGlobal,
			mElement: kAudioObjectPropertyElementMain
		)
		try Self.check(
			AudioObjectGetPropertyData(tapID, &address, 0, nil, &size, &asbd),
			"kAudioTapPropertyFormat"
		)
		var format: CMAudioFormatDescription?
		try Self.check(
			CMAudioFormatDescriptionCreate(
				allocator: kCFAllocatorDefault,
				asbd: &asbd,
				layoutSize: 0,
				layout: nil,
				magicCookieSize: 0,
				magicCookie: nil,
				extensions: nil,
				formatDescriptionOut: &format
			),
			"CMAudioFormatDescriptionCreate"
		)
		guard let format else {
			throw TapError(call: "CMAudioFormatDescriptionCreate", status: -1)
		}
		return format
	}

	/// Raises macOS' "record system audio" prompt, for the permissions window and the HUD's
	/// system-audio toggle, so the first take never waits on it. Returns once the prompt is
	/// answered (or at once when it was already answered). There is no public way to read the
	/// answer: a refused tap runs, and records silence.
	static func requestAccess() throws {
		let tap = SystemAudioTap { _ in }
		defer { tap.stop() }
		try tap.start()
	}
}
