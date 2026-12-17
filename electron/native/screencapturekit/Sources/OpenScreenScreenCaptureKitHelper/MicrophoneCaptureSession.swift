import AVFoundation
import CoreMedia
import Foundation

/// Microphone capture through AVFoundation's `AVCaptureSession`.
///
/// ScreenCaptureKit's microphone output delivers the raw input stream: it bypasses the
/// system microphone processing AVCaptureSession applies (the `AVCaptureMicrophoneMode`
/// "standard voice DSP" and the Control Center mic mode, including Voice Isolation).
/// That is the difference between a quiet, hissy, dull recording and the clear, isolated
/// voice system apps and tools like Oil Studio produce: they capture the microphone
/// through AVCapture.
final class MicrophoneCaptureSession: NSObject, AVCaptureAudioDataOutputSampleBufferDelegate {
	private let session = AVCaptureSession()
	private let onSample: (CMSampleBuffer) -> Void
	/// Blocking AVCaptureSession start/stop runs here, never on the caller's thread.
	private let controlQueue = DispatchQueue(label: "app.openscreen.sck-helper.microphone-control")
	private var started = false

	/// Configures the input and output without starting the session. Throws when the
	/// device cannot be opened or the session rejects its input/output.
	init(
		device: AVCaptureDevice,
		sampleQueue: DispatchQueue,
		onSample: @escaping (CMSampleBuffer) -> Void
	) throws {
		self.onSample = onSample
		super.init()

		session.beginConfiguration()
		defer { session.commitConfiguration() }

		let input = try AVCaptureDeviceInput(device: device)
		guard session.canAddInput(input) else {
			throw MicrophoneCaptureError.cannotAddInput
		}
		session.addInput(input)

		let output = AVCaptureAudioDataOutput()
		// Ask AVFoundation to convert to the mixer's format (48 kHz mono 32-bit float)
		// instead of letting the device's own rate through. The built-in microphone
		// defaults to 44.1 kHz mono float; resampling that ourselves is unnecessary work
		// and loses quality for nothing.
		output.audioSettings = [
			AVFormatIDKey: kAudioFormatLinearPCM,
			AVSampleRateKey: 48_000,
			AVNumberOfChannelsKey: 1,
			AVLinearPCMBitDepthKey: 32,
			AVLinearPCMIsFloatKey: true,
			AVLinearPCMIsNonInterleaved: false,
		]
		output.setSampleBufferDelegate(self, queue: sampleQueue)
		guard session.canAddOutput(output) else {
			throw MicrophoneCaptureError.cannotAddOutput
		}
		session.addOutput(output)
	}

	/// Starts the capture session off the calling thread. `startRunning()` blocks until
	/// the device is running, so it must not run on the main thread.
	func start() async {
		await withCheckedContinuation { continuation in
			controlQueue.async { [self] in
				guard !started else {
					continuation.resume()
					return
				}
				session.startRunning()
				started = true
				continuation.resume()
			}
		}
	}

	func stop() async {
		await withCheckedContinuation { continuation in
			controlQueue.async { [self] in
				guard started else {
					continuation.resume()
					return
				}
				session.stopRunning()
				started = false
				continuation.resume()
			}
		}
	}

	func captureOutput(
		_ output: AVCaptureOutput,
		didOutput sampleBuffer: CMSampleBuffer,
		from connection: AVCaptureConnection
	) {
		onSample(sampleBuffer)
	}
}

enum MicrophoneCaptureError: Error, CustomStringConvertible {
	case cannotAddInput
	case cannotAddOutput

	var description: String {
		switch self {
		case .cannotAddInput:
			return "The microphone input could not be added to the capture session."
		case .cannotAddOutput:
			return "The microphone output could not be added to the capture session."
		}
	}
}
