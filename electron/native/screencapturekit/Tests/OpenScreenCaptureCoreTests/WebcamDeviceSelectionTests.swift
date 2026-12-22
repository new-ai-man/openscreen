import XCTest
import OpenScreenCaptureCore

final class WebcamDeviceSelectionTests: XCTestCase {
	private let cameras = [
		(id: "builtin", name: "MacBook Pro Camera"),
		(id: "studio", name: "Studio Display Camera"),
	]

	func testChromiumCameraSuffixResolvesToSelectedCamera() {
		XCTAssertEqual(
			resolveWebcamDeviceID(deviceID: "browser-hash", deviceName: "MacBook Pro Camera (Built-in)", devices: cameras),
			"builtin"
		)
	}

	func testNativeCameraIDTakesPrecedence() {
		XCTAssertEqual(
			resolveWebcamDeviceID(deviceID: "studio", deviceName: "MacBook Pro Camera", devices: cameras),
			"studio"
		)
	}

	func testAmbiguousOrDefaultNamesDoNotPickACamera() {
		let duplicates = cameras + [(id: "other", name: "Studio Display Camera")]
		XCTAssertNil(resolveWebcamDeviceID(deviceID: nil, deviceName: "Studio Display Camera", devices: duplicates))
		XCTAssertNil(resolveWebcamDeviceID(deviceID: "default", deviceName: "Default - MacBook Pro Camera", devices: cameras))
		XCTAssertNil(resolveWebcamDeviceID(deviceID: "missing", deviceName: nil, devices: cameras))
	}

	func testPrefers1080p30OverHigherCostModes() {
		let options = [
			WebcamFormatChoice(index: 0, width: 1280, height: 720, maxFrameRate: 30),
			WebcamFormatChoice(index: 1, width: 1920, height: 1080, maxFrameRate: 60),
			WebcamFormatChoice(index: 2, width: 1920, height: 1080, maxFrameRate: 30),
			WebcamFormatChoice(index: 3, width: 1760, height: 1328, maxFrameRate: 30),
			WebcamFormatChoice(index: 4, width: 3840, height: 2160, maxFrameRate: 30),
		]
		let chosen = chooseWebcamFormat(options, targetWidth: 1920, targetHeight: 1080, targetFPS: 30)
		XCTAssertEqual(chosen?.index, 2)
	}

	func testFallsBackToSmallestFormatLargerThanTarget() {
		let options = [
			WebcamFormatChoice(index: 0, width: 1920, height: 1080, maxFrameRate: 30),
			WebcamFormatChoice(index: 1, width: 2560, height: 1440, maxFrameRate: 30),
		]
		let chosen = chooseWebcamFormat(options, targetWidth: 1280, targetHeight: 720, targetFPS: 30)
		XCTAssertEqual(chosen?.index, 0)
	}

	func testHigherTargetUsesLargerModeWhenAvailable() {
		let options = [
			WebcamFormatChoice(index: 0, width: 1280, height: 720, maxFrameRate: 30),
			WebcamFormatChoice(index: 1, width: 1920, height: 1080, maxFrameRate: 30),
			WebcamFormatChoice(index: 2, width: 3840, height: 2160, maxFrameRate: 30),
		]
		XCTAssertEqual(chooseWebcamFormat(options, targetWidth: 3840, targetHeight: 2160, targetFPS: 30)?.index, 2)
	}

	func testFrameRateIsClampedToFormatRange() {
		XCTAssertEqual(webcamCaptureFrameRate(supportedMinFrameRate: 15, supportedMaxFrameRate: 30, targetFPS: 60), 30)
		XCTAssertEqual(webcamCaptureFrameRate(supportedMinFrameRate: 15, supportedMaxFrameRate: 60, targetFPS: 30), 30)
		XCTAssertEqual(webcamCaptureFrameRate(supportedMinFrameRate: 24, supportedMaxFrameRate: 60, targetFPS: 15), 24)
	}

	func testBitrateTiers() {
		XCTAssertEqual(defaultWebcamVideoBitrate(width: 1280, height: 720), 8_000_000)
		XCTAssertEqual(defaultWebcamVideoBitrate(width: 1920, height: 1080), 16_000_000)
		XCTAssertEqual(defaultWebcamVideoBitrate(width: 2560, height: 1440), 24_000_000)
		XCTAssertEqual(defaultWebcamVideoBitrate(width: 3840, height: 2160), 40_000_000)
		XCTAssertEqual(defaultWebcamVideoBitrate(width: 640, height: 480), 4_000_000)
	}
}
