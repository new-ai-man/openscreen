import Foundation

/// Resolve the browser-selected camera to an AVFoundation device. IDs come first, then
/// exact names, then names with Chromium's transport suffix removed, and only when the
/// match is unambiguous — the same rules the microphone uses.
public func resolveWebcamDeviceID(
	deviceID: String?,
	deviceName: String?,
	devices: [(id: String, name: String)]
) -> String? {
	if let id = deviceID?.trimmingCharacters(in: .whitespacesAndNewlines),
		devices.contains(where: { $0.id == id }) {
		return id
	}
	guard let name = deviceName?.trimmingCharacters(in: .whitespacesAndNewlines),
		!name.isEmpty else { return nil }
	let exact = devices.filter { $0.name == name }
	if exact.count == 1 { return exact[0].id }
	if !exact.isEmpty { return nil }
	guard let undecorated = stripChromiumLabelSuffix(name) else { return nil }
	let matches = devices.filter { $0.name == undecorated }
	return matches.count == 1 ? matches[0].id : nil
}

/// One `AVCaptureDevice.Format` reduced to the values format selection needs.
/// `index` refers to the device's `formats` array.
public struct WebcamFormatChoice: Equatable {
	public let index: Int
	public let width: Int
	public let height: Int
	public let maxFrameRate: Double

	public init(index: Int, width: Int, height: Int, maxFrameRate: Double) {
		self.index = index
		self.width = width
		self.height = height
		self.maxFrameRate = maxFrameRate
	}
}

/// Pick a camera format close to the requested resolution without going above it when a
/// smaller option exists. Camera formats are fixed sensor modes: a 4K or 60 fps mode can
/// have worse low-light exposure than 1080p30, so prefer the smallest frame-rate class
/// that still reaches the requested fps and only fall back to a larger mode when the
/// requested canvas is smaller than every available format.
public func chooseWebcamFormat(
	_ options: [WebcamFormatChoice],
	targetWidth: Int,
	targetHeight: Int,
	targetFPS: Int
) -> WebcamFormatChoice? {
	let valid = options.filter { $0.width > 0 && $0.height > 0 }
	guard !valid.isEmpty else { return nil }
	let width = max(1, targetWidth)
	let height = max(1, targetHeight)
	let targetAspect = Double(width) / Double(height)
	let targetPixels = Int64(width) * Int64(height)
	let targetRate = Double(max(1, targetFPS))

	let landscape = valid.filter { $0.width >= $0.height }
	let oriented = landscape.isEmpty ? valid : landscape
	let matchingAspect = oriented.filter { option in
		let aspect = Double(option.width) / Double(option.height)
		return abs(aspect - targetAspect) <= targetAspect * 0.12
	}
	let aspectPool = matchingAspect.isEmpty ? oriented : matchingAspect
	let meetsRate = aspectPool.filter { $0.maxFrameRate + 0.01 >= targetRate }
	let pool: [WebcamFormatChoice]
	if !meetsRate.isEmpty {
		pool = meetsRate
	} else {
		let highestRate = aspectPool.map(\.maxFrameRate).max() ?? 0
		pool = aspectPool.filter { abs($0.maxFrameRate - highestRate) < 0.01 }
	}

	let pixels: (WebcamFormatChoice) -> Int64 = { Int64($0.width) * Int64($0.height) }
	let atOrBelow = pool.filter { pixels($0) <= targetPixels }
	let candidates: [WebcamFormatChoice]
	let preferSmallerPixels: Bool
	if atOrBelow.isEmpty {
		// Every available mode is larger than requested: take the least wasteful one.
		candidates = pool
		preferSmallerPixels = true
	} else {
		candidates = atOrBelow
		preferSmallerPixels = false
	}
	return candidates.min { lhs, rhs in
		let lhsPixels = pixels(lhs)
		let rhsPixels = pixels(rhs)
		if lhsPixels != rhsPixels {
			return preferSmallerPixels ? lhsPixels < rhsPixels : lhsPixels > rhsPixels
		}
		let lhsRateDistance = abs(lhs.maxFrameRate - targetRate)
		let rhsRateDistance = abs(rhs.maxFrameRate - targetRate)
		if abs(lhsRateDistance - rhsRateDistance) > 0.01 {
			return lhsRateDistance < rhsRateDistance
		}
		let lhsAspectDistance = abs(Double(lhs.width) / Double(lhs.height) - targetAspect)
		let rhsAspectDistance = abs(Double(rhs.width) / Double(rhs.height) - targetAspect)
		if abs(lhsAspectDistance - rhsAspectDistance) > 0.0001 {
			return lhsAspectDistance < rhsAspectDistance
		}
		return lhs.index < rhs.index
	}
}

/// Clamp the requested capture frame rate to what the chosen format supports.
public func webcamCaptureFrameRate(
	supportedMinFrameRate: Double,
	supportedMaxFrameRate: Double,
	targetFPS: Int
) -> Double {
	let requested = Double(max(1, targetFPS))
	guard supportedMaxFrameRate > 0, supportedMaxFrameRate.isFinite else { return requested }
	let upper = supportedMaxFrameRate
	let lower = supportedMinFrameRate > 0 && supportedMinFrameRate.isFinite
		? min(supportedMinFrameRate, upper)
		: min(1, upper)
	return min(max(requested, lower), upper)
}

/// Hardware H.264 bitrate for the webcam writer, generous enough to avoid softening skin
/// detail at 1080p/4K while staying in the same tiering as the screen recording.
public func defaultWebcamVideoBitrate(width: Int, height: Int) -> Int {
	let pixels = Int64(max(0, width)) * Int64(max(0, height))
	if pixels >= 3840 * 2160 { return 40_000_000 }
	if pixels >= 2560 * 1440 { return 24_000_000 }
	if pixels >= 1920 * 1080 { return 16_000_000 }
	if pixels >= 1280 * 720 { return 8_000_000 }
	return 4_000_000
}
