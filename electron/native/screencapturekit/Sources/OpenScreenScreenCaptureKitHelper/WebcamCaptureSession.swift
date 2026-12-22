import AVFoundation
import CoreMedia
import Foundation
import OpenScreenCaptureCore

/// Native camera capture through AVFoundation. The system camera pipeline handles
/// exposure, white balance and noise reduction; we only choose the sensor format and
/// pass the sample buffers straight to a hardware H.264 writer.
final class WebcamCaptureSession: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
	private let session = AVCaptureSession()
	private let onSample: (CMSampleBuffer) -> Void
	/// Blocking AVCaptureSession start/stop runs here, never on the caller's thread.
	private let controlQueue = DispatchQueue(label: "app.openscreen.sck-helper.webcam-control")
	private var started = false

	/// Configures the device, active format and output without starting capture.
	init(
		device: AVCaptureDevice,
		format: WebcamFormatChoice,
		targetFPS: Int,
		sampleQueue: DispatchQueue,
		onSample: @escaping (CMSampleBuffer) -> Void
	) throws {
		self.onSample = onSample
		super.init()
		guard device.formats.indices.contains(format.index) else {
			throw WebcamCaptureError.invalidFormat
		}
		session.beginConfiguration()
		defer { session.commitConfiguration() }
		let input = try AVCaptureDeviceInput(device: device)
		guard session.canAddInput(input) else {
			throw WebcamCaptureError.cannotAddInput
		}
		session.addInput(input)

		let selectedFormat = device.formats[format.index]
		try device.lockForConfiguration()
		defer { device.unlockForConfiguration() }
		device.activeFormat = selectedFormat
		let ranges = selectedFormat.videoSupportedFrameRateRanges
		let minRate = ranges.map(\.minFrameRate).min() ?? Double(targetFPS)
		let maxRate = ranges.map(\.maxFrameRate).max() ?? Double(targetFPS)
		let rate = webcamCaptureFrameRate(
			supportedMinFrameRate: minRate,
			supportedMaxFrameRate: maxRate,
			targetFPS: targetFPS
		)
		let frameDuration = CMTime(value: 1, timescale: CMTimeScale(max(1, rate.rounded())))
		device.activeVideoMinFrameDuration = frameDuration
		device.activeVideoMaxFrameDuration = frameDuration

		let output = AVCaptureVideoDataOutput()
		output.videoSettings = [
			kCVPixelBufferPixelFormatTypeKey as String: Int(kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange)
		]
		// Deliver every frame to our delegate so the writer's own readiness check can
		// count drops instead of silently skipping them here.
		output.alwaysDiscardsLateVideoFrames = false
		output.setSampleBufferDelegate(self, queue: sampleQueue)
		guard session.canAddOutput(output) else {
			throw WebcamCaptureError.cannotAddOutput
		}
		session.addOutput(output)
		if let connection = output.connection(with: .video) {
			if connection.isVideoMirroringSupported {
				connection.isVideoMirrored = false
			}
		}
	}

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

enum WebcamCaptureError: Error, CustomStringConvertible {
	case cannotAddInput
	case cannotAddOutput
	case invalidFormat

	var description: String {
		switch self {
		case .cannotAddInput:
			return "The camera input could not be added to the capture session."
		case .cannotAddOutput:
			return "The camera output could not be added to the capture session."
		case .invalidFormat:
			return "The selected camera format is no longer available."
		}
	}
}
