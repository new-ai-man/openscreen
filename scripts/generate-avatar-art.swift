#!/usr/bin/env swift
// Paints original 1024x1024 RGBA portrait art for the built-in virtual-avatar packs.
// Run on macOS: `swift scripts/generate-avatar-art.swift <outDir>`
// The face texture is packed into the GLB cards by scripts/generate-avatar-packs.mjs.
// Keep the LAYOUT pixel rectangles below in sync with AVATAR_ART_LAYOUT there.
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let W = 1024
let ART_H = 1024
let H = 1152 // 1024 portrait + 128 strip holding the eyelid swatch (excluded from the card UVs).

func color(_ hex: UInt32, _ alpha: CGFloat = 1) -> CGColor {
	let r = CGFloat((hex >> 16) & 0xff) / 255
	let g = CGFloat((hex >> 8) & 0xff) / 255
	let b = CGFloat(hex & 0xff) / 255
	return CGColor(srgbRed: r, green: g, blue: b, alpha: alpha)
}

func color(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat = 1) -> CGColor {
	CGColor(srgbRed: r, green: g, blue: b, alpha: a)
}

func pt(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x, y: y) }

// Catmull-Rom through the control points, emitted as cubic Beziers.
func smoothPath(_ points: [CGPoint], closed: Bool = true, tension: CGFloat = 1) -> CGPath {
	let path = CGMutablePath()
	let n = points.count
	guard n > 1 else { return path }
	let count = closed ? n : n - 1
	path.move(to: points[0])
	for i in 0..<count {
		let p0 = points[(i - 1 + n) % n]
		let p1 = points[i % n]
		let p2 = points[(i + 1) % n]
		let p3 = points[(i + 2) % n]
		let c1 = pt(
			p1.x + (p2.x - p0.x) * tension / 6,
			p1.y + (p2.y - p0.y) * tension / 6
		)
		let c2 = pt(
			p2.x - (p3.x - p1.x) * tension / 6,
			p2.y - (p3.y - p1.y) * tension / 6
		)
		path.addCurve(to: p2, control1: c1, control2: c2)
	}
	if closed { path.closeSubpath() }
	return path
}

func ellipse(_ cx: CGFloat, _ cy: CGFloat, _ rx: CGFloat, _ ry: CGFloat) -> CGPath {
	CGPath(ellipseIn: CGRect(x: cx - rx, y: cy - ry, width: rx * 2, height: ry * 2), transform: nil)
}

func roundRect(_ cx: CGFloat, _ cy: CGFloat, _ w: CGFloat, _ h: CGFloat, _ r: CGFloat) -> CGPath {
	CGPath(
		roundedRect: CGRect(x: cx - w / 2, y: cy - h / 2, width: w, height: h),
		cornerWidth: r,
		cornerHeight: r,
		transform: nil
	)
}

func fillLinear(_ ctx: CGContext, _ path: CGPath, _ colors: [CGColor], _ from: CGPoint, _ to: CGPoint, _ locs: [CGFloat]? = nil, alpha: CGFloat = 1) {
	ctx.saveGState()
	ctx.addPath(path)
	ctx.clip()
	ctx.setAlpha(alpha)
	let space = CGColorSpace(name: CGColorSpace.sRGB)!
	let grad = CGGradient(colorsSpace: space, colors: colors as CFArray, locations: locs)!
	ctx.drawLinearGradient(grad, start: from, end: to, options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
	ctx.restoreGState()
}

func fillRadial(_ ctx: CGContext, _ path: CGPath, _ colors: [CGColor], _ center: CGPoint, _ radius: CGFloat, _ locs: [CGFloat]? = nil, alpha: CGFloat = 1, aspectY: CGFloat = 1) {
	ctx.saveGState()
	ctx.addPath(path)
	ctx.clip()
	ctx.setAlpha(alpha)
	ctx.translateBy(x: center.x, y: center.y)
	ctx.scaleBy(x: 1, y: aspectY)
	let space = CGColorSpace(name: CGColorSpace.sRGB)!
	let grad = CGGradient(colorsSpace: space, colors: colors as CFArray, locations: locs)!
	ctx.drawRadialGradient(grad, startCenter: .zero, startRadius: 0, endCenter: .zero, endRadius: radius, options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
	ctx.restoreGState()
}

func fill(_ ctx: CGContext, _ path: CGPath, _ c: CGColor) {
	ctx.saveGState()
	ctx.addPath(path)
	ctx.setFillColor(c)
	ctx.fillPath()
	ctx.restoreGState()
}

func stroke(_ ctx: CGContext, _ path: CGPath, _ c: CGColor, _ width: CGFloat, cap: CGLineCap = .round) {
	ctx.saveGState()
	ctx.addPath(path)
	ctx.setStrokeColor(c)
	ctx.setLineWidth(width)
	ctx.setLineCap(cap)
	ctx.setLineJoin(.round)
	ctx.strokePath()
	ctx.restoreGState()
}

func softEllipse(_ ctx: CGContext, _ cx: CGFloat, _ cy: CGFloat, _ rx: CGFloat, _ ry: CGFloat, _ c: CGColor, alpha: CGFloat) {
	ctx.saveGState()
	ctx.addPath(ellipse(cx, cy, rx, ry))
	ctx.clip()
	let base = c.copy(alpha: 1)!
	let clear = c.copy(alpha: 0)!
	let space = CGColorSpace(name: CGColorSpace.sRGB)!
	let grad = CGGradient(colorsSpace: space, colors: [base.copy(alpha: alpha)!, clear] as CFArray, locations: [0, 1])!
	ctx.translateBy(x: cx, y: cy)
	ctx.scaleBy(x: 1, y: ry / rx)
	ctx.drawRadialGradient(grad, startCenter: .zero, startRadius: 0, endCenter: .zero, endRadius: rx, options: [])
	ctx.restoreGState()
}

struct Theme {
	let skinLight: CGColor
	let skin: CGColor
	let skinShade: CGColor
	let skinDeep: CGColor
	let blush: CGColor
	let hairDark: CGColor
	let hair: CGColor
	let hairLight: CGColor
	let hairShine: CGColor
	let brow: CGColor
	let lash: CGColor
	let irisOuter: CGColor
	let irisMid: CGColor
	let irisInner: CGColor
	let lipUpper: CGColor
	let lipLower: CGColor
	let lipDeep: CGColor
	let shirtDark: CGColor
	let shirt: CGColor
	let shirtLight: CGColor
	let collar: CGColor
	let earInner: CGColor
}

// Shared eyelid swatch pixel rectangle (matches AVATAR_ART_LAYOUT in generate-avatar-packs.mjs).
let swatchX = 40.0, swatchY = 1036.0, swatchW = 132.0, swatchH = 96.0

func drawEyelidSwatch(_ ctx: CGContext, _ t: Theme) {
	let r = CGRect(x: swatchX, y: swatchY, width: swatchW, height: swatchH)
	let path = CGPath(roundedRect: r.insetBy(dx: 4, dy: 4), cornerWidth: 22, cornerHeight: 22, transform: nil)
	fillLinear(
		ctx, path,
		[t.skinLight, t.skin, t.skinShade],
		pt(swatchX, swatchY), pt(swatchX + swatchW * 0.4, swatchY + swatchH),
		[0, 0.55, 1]
	)
	// Soft upper-lid shading and the closed lash arc along the lower edge.
	ctx.saveGState()
	ctx.addPath(path)
	ctx.clip()
	softEllipse(ctx, swatchX + swatchW * 0.5, swatchY + swatchH * 0.25, swatchW * 0.55, swatchH * 0.3, t.skinShade, alpha: 0.55)
	let lash = smoothPath([
		pt(swatchX + 14, swatchY + swatchH * 0.62),
		pt(swatchX + swatchW * 0.30, swatchY + swatchH * 0.74),
		pt(swatchX + swatchW * 0.5, swatchY + swatchH * 0.78),
		pt(swatchX + swatchW * 0.70, swatchY + swatchH * 0.74),
		pt(swatchX + swatchW - 14, swatchY + swatchH * 0.62),
	], closed: false)
	stroke(ctx, lash, t.lash, 7)
	let lash2 = smoothPath([
		pt(swatchX + 20, swatchY + swatchH * 0.70),
		pt(swatchX + swatchW * 0.5, swatchY + swatchH * 0.84),
		pt(swatchX + swatchW - 20, swatchY + swatchH * 0.70),
	], closed: false)
	stroke(ctx, lash2, t.lash.copy(alpha: 0.35)!, 3)
	ctx.restoreGState()
}

// Open-mouth sprite for the jawOpen overlay: transparent background, drawn inside the
// strip below the portrait at x 200..380, y 1020..1148. It maps onto card pixels
// x 422..602, y 620..748 and fully covers the baked closed lips when jawOpen reaches 1.
func drawMouthOpenSwatch(_ ctx: CGContext, _ t: Theme) {
	let outer = smoothPath([
		pt(208, 1068), pt(228, 1036), pt(290, 1026), pt(352, 1036), pt(372, 1068),
		pt(354, 1110), pt(328, 1132), pt(290, 1138), pt(252, 1132), pt(226, 1110),
	])
	fillLinear(ctx, outer, [t.lipUpper, t.lipLower, t.lipDeep], pt(290, 1026), pt(290, 1138), [0, 0.55, 1])
	// Mouth cavity, clipped inside the lips
	let cavity = smoothPath([
		pt(250, 1066), pt(290, 1058), pt(330, 1066), pt(350, 1080),
		pt(334, 1108), pt(290, 1122), pt(246, 1108), pt(230, 1080),
	])
	fillLinear(ctx, cavity, [color(0x3b171e), color(0x240c12)], pt(290, 1058), pt(290, 1122))
	ctx.saveGState()
	ctx.addPath(cavity)
	ctx.clip()
	fill(ctx, roundRect(246, 1054, 88, 24, 8), color(0xfbf5ec))
	// subtle tooth separation
	for x in [268.0, 290.0, 312.0] {
		fill(ctx, roundRect(x - 1, 1058, 2, 15, 1), color(0xd8cbc0, 0.7))
	}
	fill(ctx, ellipse(290, 1112, 30, 15), color(0xd96d76))
	softEllipse(ctx, 280, 1107, 14, 5, color(1, 0.86, 0.86), alpha: 0.45)
	ctx.restoreGState()
	// Lip highlights
	softEllipse(ctx, 256, 1047, 20, 6, color(1, 0.93, 0.9), alpha: 0.42)
	softEllipse(ctx, 290, 1129, 28, 6, color(1, 0.93, 0.9), alpha: 0.4)
	// Corner creases
	softEllipse(ctx, 222, 1062, 10, 9, t.lipDeep, alpha: 0.45)
	softEllipse(ctx, 358, 1062, 10, 9, t.lipDeep, alpha: 0.45)
}

func drawEye(_ ctx: CGContext, side: CGFloat, _ t: Theme, wink: Bool) {
	// side = -1 viewer-left eye, +1 viewer-right eye.
	let cx = 512 + side * 100
	let cy: CGFloat = 474
	let inner = CGPoint(x: cx - side * 66, y: cy + 12)
	let outer = CGPoint(x: cx + side * 68, y: cy - 8)
	let top = CGPoint(x: cx + side * 2, y: cy - 56)
	let bottom = CGPoint(x: cx + side * 2, y: cy + 48)

	// Soft socket shadow
	softEllipse(ctx, cx + side * 4, cy - 12, 88, 66, t.skinDeep, alpha: 0.32)

	// Sclera almond
	let almond = CGMutablePath()
	almond.move(to: inner)
	almond.addCurve(to: top, control1: pt(inner.x + side * 16, inner.y - 42), control2: pt(top.x - side * 36, top.y + 6))
	almond.addCurve(to: outer, control1: pt(top.x + side * 38, top.y + 2), control2: pt(outer.x - side * 14, outer.y - 30))
	almond.addCurve(to: bottom, control1: pt(outer.x - side * 20, outer.y + 34), control2: pt(bottom.x + side * 40, bottom.y + 4))
	almond.addCurve(to: inner, control1: pt(bottom.x - side * 42, bottom.y + 2), control2: pt(inner.x + side * 14, inner.y + 24))
	almond.closeSubpath()

	ctx.saveGState()
	ctx.addPath(almond)
	ctx.clip()
	fillLinear(ctx, CGPath(rect: CGRect(x: cx - 90, y: cy - 70, width: 180, height: 140), transform: nil),
		[color(0xf7f4ef), color(0xfbf9f5), color(0xe6d7cf)],
		pt(cx, cy - 60), pt(cx, cy + 55), [0, 0.55, 1])

	// Iris
	let ix = cx + side * 2
	let iy = cy - 2
	let irisPath = ellipse(ix, iy, 46, 47)
	fillRadial(ctx, irisPath,
		[t.irisOuter, t.irisMid, t.irisInner],
		pt(ix - 6, iy - 8), 56, [0, 0.62, 1])
	// Iris rim (darker ring)
	stroke(ctx, irisPath, t.irisOuter.copy(alpha: 0.95)!, 6)
	// Lower iris glow
	fillRadial(ctx, ellipticalClip(ix, iy, 46, 47),
		[t.irisInner.copy(alpha: 0.9)!, t.irisInner.copy(alpha: 0)!],
		pt(ix + side * 2, iy + 22), 34, [0, 1])
	// Pupil
	fill(ctx, ellipse(ix, iy, 20, 21), color(0x201311, 0.97))
	// Catchlights
	fill(ctx, ellipse(ix - 16, iy - 18, 12, 11), color(1, 1, 1, 0.95))
	fill(ctx, ellipse(ix + 15, iy + 14, 5, 5), color(1, 1, 1, 0.7))
	fill(ctx, ellipse(ix - 22, iy + 8, 4, 4), color(1, 1, 1, 0.45))

	// Upper lid shadow falling on the eyeball
	fillLinear(ctx, CGPath(rect: CGRect(x: cx - 92, y: cy - 78, width: 184, height: 46), transform: nil),
		[t.lash.copy(alpha: 0.3)!, t.lash.copy(alpha: 0)!],
		pt(cx, cy - 64), pt(cx, cy - 18))
	ctx.restoreGState()

	// Upper lash line: thick, with an outer flick.
	let lash = CGMutablePath()
	lash.move(to: inner)
	lash.addCurve(to: top, control1: pt(inner.x + side * 16, inner.y - 44), control2: pt(top.x - side * 36, top.y + 4))
	lash.addCurve(to: outer, control1: pt(top.x + side * 38, top.y + 0), control2: pt(outer.x - side * 16, outer.y - 34))
	let flick = CGMutablePath()
	flick.move(to: outer)
	flick.addQuadCurve(to: pt(outer.x + side * 20, outer.y - 16), control: pt(outer.x + side * 6, outer.y - 12))
	stroke(ctx, lash, t.lash, 12)
	stroke(ctx, flick, t.lash, 8)
	// Soft lower lash line
	let lower = CGMutablePath()
	lower.move(to: outer)
	lower.addCurve(to: pt(cx + side * 2, cy + 50), control1: pt(outer.x - side * 22, outer.y + 26), control2: pt(cx + side * 42, cy + 54))
	stroke(ctx, lower, t.lash.copy(alpha: 0.45)!, 4)
	// Eyelid crease
	let crease = CGMutablePath()
	crease.move(to: pt(inner.x + side * 12, inner.y - 34))
	crease.addQuadCurve(to: pt(outer.x - side * 22, outer.y - 38), control: pt(cx + side * 4, cy - 92))
	stroke(ctx, crease, t.skinDeep.copy(alpha: 0.45)!, 4)
	// Lower lid soft shadow
	let under = CGMutablePath()
	under.move(to: pt(outer.x - side * 18, outer.y + 36))
	under.addQuadCurve(to: pt(inner.x + side * 26, inner.y + 34), control: pt(cx, cy + 82))
	stroke(ctx, under, t.skinDeep.copy(alpha: 0.28)!, 6)
}

func ellipticalClip(_ cx: CGFloat, _ cy: CGFloat, _ rx: CGFloat, _ ry: CGFloat) -> CGPath {
	ellipse(cx, cy, rx, ry)
}

func drawBrow(_ ctx: CGContext, side: CGFloat, _ t: Theme) {
	let s = side
	let inner = pt(512 + s * 62, 388)
	let arch = pt(512 + s * 132, 356)
	let outer = pt(512 + s * 208, 376)
	let path = CGMutablePath()
	path.move(to: inner)
	path.addCurve(to: arch, control1: pt(512 + s * 92, 368), control2: pt(512 + s * 116, 354))
	path.addCurve(to: outer, control1: pt(512 + s * 160, 352), control2: pt(512 + s * 196, 360))
	path.addCurve(to: pt(512 + s * 136, 386), control1: pt(512 + s * 188, 378), control2: pt(512 + s * 162, 384))
	path.addCurve(to: pt(512 + s * 64, 402), control1: pt(512 + s * 108, 390), control2: pt(512 + s * 86, 394))
	path.closeSubpath()
	// softer outer tail
	let tail = smoothPath([
		pt(512 + s * 196, 372), pt(512 + s * 220, 374), pt(512 + s * 196, 382),
	], closed: true)
	fillLinear(ctx, path, [t.brow.copy(alpha: 0.95)!, t.brow.copy(alpha: 0.78)!], pt(512 + s * 60, 360), pt(512 + s * 210, 390))
	fill(ctx, tail, t.brow.copy(alpha: 0.7)!)
	// a few hair strokes
	for i in 0..<4 {
		let k = CGFloat(i)
		let line = CGMutablePath()
		line.move(to: pt(512 + s * (74 + k * 18), 392 - k * 2))
		line.addQuadCurve(to: pt(512 + s * (150 + k * 12), 364 + k * 2), control: pt(512 + s * (118 + k * 14), 360 + k * 3))
		stroke(ctx, line, t.hairLight.copy(alpha: 0.28)!, 2.5)
	}
}

func drawNose(_ ctx: CGContext, _ t: Theme) {
	// bridge highlight
	softEllipse(ctx, 508, 500, 16, 68, color(1, 0.96, 0.9), alpha: 0.4)
	// soft side shading
	softEllipse(ctx, 548, 562, 34, 52, t.skinDeep, alpha: 0.3)
	// under-tip shadow
	softEllipse(ctx, 512, 594, 56, 18, t.skinDeep, alpha: 0.48)
	// tip highlight
	softEllipse(ctx, 506, 566, 26, 20, color(1, 0.95, 0.88), alpha: 0.55)
	// nostrils + wings
	fill(ctx, ellipse(486, 592, 13, 6.5), t.skinDeep.copy(alpha: 0.68)!)
	fill(ctx, ellipse(538, 592, 13, 6.5), t.skinDeep.copy(alpha: 0.68)!)
	let wingL = CGMutablePath()
	wingL.move(to: pt(462, 578))
	wingL.addQuadCurve(to: pt(474, 604), control: pt(456, 598))
	stroke(ctx, wingL, t.skinDeep.copy(alpha: 0.45)!, 4)
	let wingR = CGMutablePath()
	wingR.move(to: pt(562, 578))
	wingR.addQuadCurve(to: pt(550, 604), control: pt(568, 598))
	stroke(ctx, wingR, t.skinDeep.copy(alpha: 0.45)!, 4)
}

func drawMouthBaked(_ ctx: CGContext, _ t: Theme) {
	// Closed gentle smile, centred on (512, 654).
	let upper = smoothPath([
		pt(444, 648), pt(472, 640), pt(494, 632), pt(512, 638),
		pt(530, 632), pt(552, 640), pt(580, 648),
		pt(552, 656), pt(512, 660), pt(472, 656),
	])
	fillLinear(ctx, upper, [t.lipUpper, t.lipDeep], pt(512, 628), pt(512, 662))
	let lower = smoothPath([
		pt(446, 649), pt(472, 660), pt(512, 664), pt(552, 660), pt(578, 649),
		pt(560, 678), pt(530, 690), pt(512, 690), pt(494, 690), pt(464, 678),
	])
	fillLinear(ctx, lower, [t.lipLower, t.lipDeep.copy(alpha: 0.95)!], pt(512, 650), pt(512, 694))
	// center line
	let line = smoothPath([
		pt(444, 648), pt(478, 653), pt(512, 655), pt(546, 653), pt(580, 648),
	], closed: false)
	stroke(ctx, line, color(0x6e2a35, 0.82), 4)
	// lower-lip gloss
	softEllipse(ctx, 505, 672, 40, 11, color(1, 0.92, 0.9), alpha: 0.55)
	// corner dimples
	softEllipse(ctx, 440, 646, 12, 10, t.lipDeep, alpha: 0.55)
	softEllipse(ctx, 584, 646, 12, 10, t.lipDeep, alpha: 0.55)
	// tiny upper lip highlight
	softEllipse(ctx, 512, 642, 22, 5, color(1, 0.95, 0.93), alpha: 0.32)
}

func drawFaceBase(_ ctx: CGContext, _ t: Theme, face: CGPath) {
	fillLinear(ctx, face,
		[t.skinLight, t.skin, t.skinShade],
		pt(380, 170), pt(660, 760),
		[0, 0.52, 1])
	ctx.saveGState()
	ctx.addPath(face)
	ctx.clip()
	// warm light top-left
	softEllipse(ctx, 400, 280, 180, 160, color(1, 0.95, 0.86), alpha: 0.34)
	// right-side form shadow
	softEllipse(ctx, 730, 470, 170, 300, t.skinDeep, alpha: 0.34)
	// jaw shadow
	softEllipse(ctx, 512, 760, 230, 70, t.skinDeep, alpha: 0.26)
	// temples gentle shading
	softEllipse(ctx, 300, 380, 80, 150, t.skinShade, alpha: 0.35)
	softEllipse(ctx, 724, 380, 80, 150, t.skinShade, alpha: 0.35)
	// blush
	softEllipse(ctx, 368, 568, 92, 56, t.blush, alpha: 0.55)
	softEllipse(ctx, 656, 568, 92, 56, t.blush, alpha: 0.55)
	// forehead & cheek highlights
	softEllipse(ctx, 512, 280, 130, 66, color(1, 0.96, 0.9), alpha: 0.3)
	softEllipse(ctx, 380, 520, 42, 30, color(1, 0.96, 0.9), alpha: 0.3)
	softEllipse(ctx, 644, 520, 42, 30, color(1, 0.96, 0.9), alpha: 0.3)
	// chin highlight
	softEllipse(ctx, 512, 718, 54, 24, color(1, 0.95, 0.9), alpha: 0.32)
	ctx.restoreGState()
}

func drawEar(_ ctx: CGContext, side: CGFloat, _ t: Theme) {
	let ex = 512 + side * 232
	let ear = smoothPath([
		pt(ex - side * 4, 462), pt(ex + side * 24, 448), pt(ex + side * 42, 480),
		pt(ex + side * 34, 540), pt(ex + side * 12, 590), pt(ex - side * 6, 586),
		pt(ex - side * 2, 540), pt(ex - side * 10, 500),
	])
	fillLinear(ctx, ear, [t.skin, t.skinShade], pt(ex, 450), pt(ex, 590))
	ctx.saveGState()
	ctx.addPath(ear)
	ctx.clip()
	fill(ctx, ellipse(ex + side * 14, 520, 15, 40), t.earInner.copy(alpha: 0.6)!)
	softEllipse(ctx, ex + side * 18, 520, 18, 44, t.skinDeep, alpha: 0.35)
	ctx.restoreGState()
}

func drawShoulders(_ ctx: CGContext, _ t: Theme, neckY: CGFloat = 900, topY: CGFloat = 848) {
	// Neck (drawn first, shirt overlaps its base).
	let neck = smoothPath([
		pt(438, 700), pt(586, 700), pt(594, neckY - 10), pt(512, neckY + 14), pt(430, neckY - 10),
	])
	fillLinear(ctx, neck, [t.skinShade, t.skin, t.skinLight], pt(440, 720), pt(600, 900), [0, 0.55, 1])
	ctx.saveGState()
	ctx.addPath(neck)
	ctx.clip()
	// Neck shadow from chin
	softEllipse(ctx, 512, 752, 120, 60, t.skinDeep, alpha: 0.5)
	// Collar shadow on neck
	softEllipse(ctx, 512, 872, 120, 34, t.skinDeep, alpha: 0.35)
	// Chin cast shadow over the top of the neck
	softEllipse(ctx, 512, 728, 100, 46, color(0x7d4232), alpha: 0.34)
	ctx.restoreGState()

	let shirt = smoothPath([
		pt(112, 1080), pt(140, 975), pt(238, 892), pt(392, topY + 4),
		pt(512, neckY + 2), pt(632, topY + 4), pt(786, 892), pt(884, 975),
		pt(912, 1080),
	])
	fillLinear(ctx, shirt,
		[t.shirtLight, t.shirt, t.shirtDark],
		pt(280, 880), pt(760, 1080),
		[0, 0.5, 1])
	// Collar band
	let collar = smoothPath([
		pt(392, topY + 4), pt(512, neckY + 2), pt(632, topY + 4),
		pt(624, topY + 54), pt(512, neckY + 58), pt(400, topY + 54),
	])
	fillLinear(ctx, collar, [t.collar, t.shirtDark], pt(380, 850), pt(640, 950))
	// a few fabric folds
	let fold1 = smoothPath([pt(250, 930), pt(310, 1010), pt(330, 1080)], closed: false)
	stroke(ctx, fold1, t.shirtDark.copy(alpha: 0.45)!, 7)
	let fold2 = smoothPath([pt(770, 930), pt(716, 1010), pt(700, 1080)], closed: false)
	stroke(ctx, fold2, t.shirtLight.copy(alpha: 0.35)!, 7)
	// collar highlight
	let rim = smoothPath([pt(402, topY + 20), pt(512, neckY + 20), pt(622, topY + 20)], closed: false)
	stroke(ctx, rim, t.shirtLight.copy(alpha: 0.5)!, 5)
}

func drawAurora(_ ctx: CGContext) {
	let t = Theme(
		skinLight: color(0xffe3cf),
		skin: color(0xf4c3a3),
		skinShade: color(0xd99875),
		skinDeep: color(0xa9644a),
		blush: color(0xf08c84),
		hairDark: color(0x5a2a1d),
		hair: color(0x9a4a2d),
		hairLight: color(0xd07a46),
		hairShine: color(0xffc27a),
		brow: color(0x6a3522),
		lash: color(0x3a1c17),
		irisOuter: color(0x1d4a3a),
		irisMid: color(0x3f8f63),
		irisInner: color(0xc8b95a),
		lipUpper: color(0xc9565e),
		lipLower: color(0xe9847f),
		lipDeep: color(0x9e3a45),
		shirtDark: color(0x143f47),
		shirt: color(0x1f6a70),
		shirtLight: color(0x3f9694),
		collar: color(0x2d7f82),
		earInner: color(0xc87f66)
	)

	// Back hair mass
	let backHair = smoothPath([
		pt(512, 62), pt(660, 82), pt(786, 168), pt(850, 322),
		pt(868, 500), pt(850, 668), pt(818, 786), pt(742, 834),
		pt(700, 762), pt(676, 630), pt(686, 480), pt(650, 360),
		pt(512, 300), pt(374, 360), pt(338, 480), pt(348, 630),
		pt(324, 762), pt(282, 834), pt(206, 786), pt(174, 668),
		pt(156, 500), pt(174, 322), pt(238, 168), pt(364, 82),
	])
	fillLinear(ctx, backHair,
		[t.hairLight, t.hair, t.hairDark],
		pt(330, 100), pt(760, 840),
		[0, 0.45, 1])
	// side curl silhouettes
	let curlL = smoothPath([
		pt(210, 550), pt(170, 640), pt(190, 760), pt(270, 838), pt(340, 790), pt(318, 680), pt(300, 590),
	])
	fillLinear(ctx, curlL, [t.hair, t.hairDark], pt(190, 540), pt(330, 850))
	let curlR = smoothPath([
		pt(814, 550), pt(856, 646), pt(836, 762), pt(754, 838), pt(686, 790), pt(706, 680), pt(724, 590),
	])
	fillLinear(ctx, curlR, [t.hairLight, t.hair], pt(820, 540), pt(720, 850))

	drawShoulders(ctx, t)

	// Ears behind face edges
	drawEar(ctx, side: -1, t)
	drawEar(ctx, side: 1, t)

	let face = smoothPath([
		pt(512, 152), pt(640, 178), pt(722, 282), pt(748, 430),
		pt(734, 566), pt(672, 680), pt(584, 752), pt(512, 766),
		pt(440, 752), pt(352, 680), pt(290, 566), pt(276, 430),
		pt(302, 282), pt(384, 178),
	])
	drawFaceBase(ctx, t, face: face)

	// brows + eyes + nose + mouth
	drawBrow(ctx, side: -1, t)
	drawBrow(ctx, side: 1, t)
	drawEye(ctx, side: -1, t, wink: false)
	drawEye(ctx, side: 1, t, wink: false)
	drawNose(ctx, t)
	drawMouthBaked(ctx, t)

	// Front hair: sweeping fringe + face-framing locks.
	let fringe = smoothPath([
		pt(264, 372), pt(272, 252), pt(360, 148), pt(512, 112), pt(660, 148), pt(748, 252),
		pt(760, 372), pt(708, 302), pt(662, 330), pt(602, 280), pt(540, 322), pt(480, 270),
		pt(414, 336), pt(362, 300), pt(312, 356),
	])
	fillLinear(ctx, fringe, [t.hairLight, t.hair, t.hairDark], pt(390, 110), pt(650, 372), [0, 0.48, 1])
	// left sweeping bang
	let bangL = smoothPath([
		pt(286, 420), pt(270, 280), pt(344, 152), pt(470, 122), pt(560, 160),
		pt(470, 214), pt(404, 288), pt(356, 378), pt(328, 452), pt(300, 480),
	])
	fillLinear(ctx, bangL, [t.hairShine, t.hairLight, t.hair], pt(310, 140), pt(430, 460), [0, 0.45, 1])
	// right sweeping bang
	let bangR = smoothPath([
		pt(738, 430), pt(752, 286), pt(680, 156), pt(566, 118), pt(480, 148),
		pt(572, 212), pt(640, 292), pt(684, 384), pt(706, 466), pt(730, 492),
	])
	fillLinear(ctx, bangR, [t.hairLight, t.hair, t.hairDark], pt(700, 130), pt(590, 460), [0.1, 0.5, 1])
	// side locks in front of ears
	let sideL = smoothPath([
		pt(258, 360), pt(224, 470), pt(220, 620), pt(262, 760), pt(306, 822),
		pt(336, 760), pt(310, 652), pt(314, 520), pt(342, 420),
	])
	fillLinear(ctx, sideL, [t.hairLight, t.hair, t.hairDark], pt(230, 360), pt(330, 830))
	let sideR = smoothPath([
		pt(766, 360), pt(800, 470), pt(804, 620), pt(762, 760), pt(718, 822),
		pt(688, 760), pt(714, 652), pt(710, 520), pt(682, 420),
	])
	fillLinear(ctx, sideR, [t.hairLight, t.hair, t.hairDark], pt(790, 360), pt(700, 830))

	// Hair strands / sheen
	let strands: [(CGPoint, CGPoint, CGPoint, CGFloat, CGColor)] = [
		(pt(320, 250), pt(420, 150), pt(520, 148), 10, t.hairShine.copy(alpha: 0.55)!),
		(pt(332, 300), pt(410, 210), pt(474, 186), 6, t.hairShine.copy(alpha: 0.38)!),
		(pt(606, 190), pt(680, 244), pt(730, 340), 9, t.hairShine.copy(alpha: 0.42)!),
		(pt(560, 240), pt(624, 300), pt(668, 372), 5, t.hairShine.copy(alpha: 0.3)!),
		(pt(246, 500), pt(238, 610), pt(270, 740), 8, t.hairShine.copy(alpha: 0.32)!),
		(pt(774, 500), pt(784, 610), pt(752, 740), 7, t.hairLight.copy(alpha: 0.45)!),
		(pt(294, 520), pt(286, 620), pt(304, 720), 5, t.hairDark.copy(alpha: 0.5)!),
		(pt(738, 520), pt(744, 620), pt(724, 720), 6, t.hairDark.copy(alpha: 0.45)!),
		(pt(396, 166), pt(470, 136), pt(560, 140), 4, t.hairDark.copy(alpha: 0.4)!),
	]
	for (a, c, b, w, col) in strands {
		let p = CGMutablePath()
		p.move(to: a)
		p.addQuadCurve(to: b, control: c)
		stroke(ctx, p, col, w)
	}
	// Flyaway strands
	let fly1 = smoothPath([pt(230, 210), pt(196, 262), pt(190, 330)], closed: false)
	stroke(ctx, fly1, t.hair.copy(alpha: 0.8)!, 8)
	let fly2 = smoothPath([pt(800, 240), pt(838, 320), pt(840, 390)], closed: false)
	stroke(ctx, fly2, t.hair.copy(alpha: 0.75)!, 7)

	// tiny gold earring studs
	fill(ctx, ellipse(273, 556, 9, 9), color(0xf7c96b))
	fill(ctx, ellipse(270, 554, 3, 3), color(0xfff4cf))
	fill(ctx, ellipse(751, 556, 9, 9), color(0xf7c96b))
	fill(ctx, ellipse(748, 554, 3, 3), color(0xfff4cf))

	drawEyelidSwatch(ctx, t)
	drawMouthOpenSwatch(ctx, t)
}

struct Renderer {
	let ctx: CGContext
	init() {
		let space = CGColorSpace(name: CGColorSpace.sRGB)!
		ctx = CGContext(
			data: nil, width: W, height: H, bitsPerComponent: 8, bytesPerRow: W * 4,
			space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
		)!
		ctx.translateBy(x: 0, y: CGFloat(H))
		ctx.scaleBy(x: 1, y: -1)
		ctx.setShouldAntialias(true)
		ctx.setAllowsAntialiasing(true)
		ctx.interpolationQuality = .high
	}
	func write(_ path: String) {
		let image = ctx.makeImage()!
		let url = URL(fileURLWithPath: path)
		let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)!
		CGImageDestinationAddImage(dest, image, nil)
		CGImageDestinationFinalize(dest)
	}
}

func drawAtlas(_ ctx: CGContext) {
	let t = Theme(
		skinLight: color(0xecbc94),
		skin: color(0xcf9366),
		skinShade: color(0xac714c),
		skinDeep: color(0x7c4c31),
		blush: color(0xc46a54),
		hairDark: color(0x1b1311),
		hair: color(0x34241d),
		hairLight: color(0x5e4233),
		hairShine: color(0x9c7558),
		brow: color(0x211714),
		lash: color(0x16100e),
		irisOuter: color(0x2e1c11),
		irisMid: color(0x6f4326),
		irisInner: color(0xd39a52),
		lipUpper: color(0x9a5447),
		lipLower: color(0xba6c5a),
		lipDeep: color(0x65302a),
		shirtDark: color(0x7c3529),
		shirt: color(0xbf5640),
		shirtLight: color(0xeb8a68),
		collar: color(0x9e4533),
		earInner: color(0x8a5339)
	)

	// Short curly hair mass behind the face
	let backHair = smoothPath([
		pt(512, 84), pt(650, 100), pt(760, 194), pt(808, 342),
		pt(790, 452), pt(726, 500), pt(690, 420), pt(560, 330),
		pt(464, 330), pt(334, 420), pt(298, 500), pt(234, 452),
		pt(216, 342), pt(264, 194), pt(374, 100),
	])
	fillLinear(ctx, backHair, [t.hairLight, t.hair, t.hairDark], pt(340, 120), pt(740, 470), [0, 0.45, 1])

	drawShoulders(ctx, t, neckY: 900, topY: 846)
	// Hoodie drawstrings
	let cordL = smoothPath([pt(438, 878), pt(430, 950), pt(436, 1004)], closed: false)
	stroke(ctx, cordL, color(0xf3dcc4), 9)
	stroke(ctx, cordL, color(0xcdb296), 3)
	fill(ctx, roundRect(436, 1010, 16, 22, 7), color(0xd9b98f))
	let cordR = smoothPath([pt(586, 878), pt(594, 950), pt(588, 1004)], closed: false)
	stroke(ctx, cordR, color(0xf3dcc4), 9)
	stroke(ctx, cordR, color(0xcdb296), 3)
	fill(ctx, roundRect(588, 1010, 16, 22, 7), color(0xd9b98f))

	// Ears with a glimpse of a ear cuff
	drawEar(ctx, side: -1, t)
	drawEar(ctx, side: 1, t)

	let face = smoothPath([
		pt(512, 150), pt(646, 176), pt(724, 276), pt(750, 426),
		pt(740, 562), pt(684, 678), pt(600, 754), pt(512, 776),
		pt(424, 754), pt(340, 678), pt(284, 562), pt(274, 426),
		pt(300, 276), pt(378, 176),
	])
	drawFaceBase(ctx, t, face: face)

	// Close-trimmed beard: a band that follows the jaw, plus a moustache
	let beardBand = smoothPath([
		pt(268, 504), pt(284, 592), pt(316, 672), pt(358, 722), pt(436, 770), pt(512, 784),
		pt(588, 770), pt(666, 722), pt(708, 672), pt(740, 592), pt(756, 504),
		pt(734, 504), pt(718, 588), pt(682, 662), pt(640, 700), pt(592, 718),
		pt(512, 714), pt(432, 718), pt(384, 700), pt(342, 662), pt(306, 588),
		pt(290, 504),
	])
	ctx.saveGState()
	ctx.addPath(face)
	ctx.clip()
	fillLinear(ctx, beardBand, [t.hair, t.hairDark], pt(512, 560), pt(512, 782), [0, 1])
	// a soft highlight on chin growth
	softEllipse(ctx, 512, 744, 62, 16, t.hairLight, alpha: 0.2)
	ctx.restoreGState()

	// Eyebrows and eyes
	drawBrow(ctx, side: -1, t)
	drawBrow(ctx, side: 1, t)
	drawEye(ctx, side: -1, t, wink: false)
	drawEye(ctx, side: 1, t, wink: false)
	drawNose(ctx, t)
	drawMouthBaked(ctx, t)

	// Moustache, tucked over the upper lip corners and clipped to the face
	let stacheL = smoothPath([
		pt(444, 646), pt(464, 624), pt(502, 614), pt(514, 622),
		pt(508, 634), pt(470, 642), pt(448, 654),
	])
	let stacheR = smoothPath([
		pt(580, 646), pt(560, 624), pt(522, 614), pt(510, 622),
		pt(516, 634), pt(554, 642), pt(576, 654),
	])
	ctx.saveGState()
	ctx.addPath(face)
	ctx.clip()
	fillLinear(ctx, stacheL, [t.hairLight, t.hair], pt(466, 616), pt(508, 650))
	fillLinear(ctx, stacheR, [t.hair, t.hairDark], pt(558, 616), pt(516, 650))
	ctx.restoreGState()

	// Curly crown: overlapping soft curls in front of the hair cap
	let curls: [(CGFloat, CGFloat, CGFloat, CGFloat)] = [
		(512, 148, 92, 74), (408, 176, 86, 74), (616, 176, 86, 74),
		(318, 242, 82, 80), (704, 242, 82, 80), (262, 332, 56, 68),
		(762, 332, 56, 68), (290, 398, 40, 50), (734, 398, 40, 50),
		(410, 108, 72, 60), (612, 108, 72, 60), (512, 92, 86, 58),
		(360, 286, 62, 54), (664, 286, 62, 54), (454, 216, 70, 48),
		(570, 216, 70, 48), (330, 190, 56, 54), (694, 190, 56, 54),
		(246, 300, 38, 50), (778, 300, 38, 50),
	]
	for (cx, cy, rx, ry) in curls {
		let curlPath = smoothPath([
			pt(cx - rx, cy + ry * 0.2), pt(cx - rx * 0.72, cy - ry * 0.72),
			pt(cx, cy - ry), pt(cx + rx * 0.76, cy - ry * 0.66),
			pt(cx + rx, cy + ry * 0.18), pt(cx + rx * 0.5, cy + ry * 0.78),
			pt(cx - rx * 0.2, cy + ry * 0.92), pt(cx - rx * 0.8, cy + ry * 0.72),
		])
		fillRadial(ctx, curlPath, [t.hairLight, t.hair, t.hairDark], pt(cx - rx * 0.32, cy - ry * 0.36), rx * 1.55, [0, 0.52, 1])
	}
	// Curl highlights
	let sheen: [(CGFloat, CGFloat, CGFloat)] = [
		(470, 122, 34), (566, 116, 28), (378, 160, 24), (650, 164, 24),
		(288, 234, 20), (724, 240, 20), (344, 290, 16), (668, 292, 16),
		(246, 326, 12), (782, 330, 12),
	]
	for (cx, cy, r) in sheen {
		let arc = CGMutablePath()
		arc.move(to: pt(cx - r, cy + r * 0.25))
		arc.addQuadCurve(to: pt(cx + r * 0.8, cy - r * 0.3), control: pt(cx - r * 0.1, cy - r * 0.9))
		stroke(ctx, arc, t.hairShine.copy(alpha: 0.55)!, 5)
	}

	// Sideburns joining the beard
	fill(ctx, smoothPath([pt(288, 468), pt(318, 486), pt(326, 598), pt(306, 626), pt(286, 566)]), t.hair.copy(alpha: 0.92)!)
	fill(ctx, smoothPath([pt(736, 468), pt(706, 486), pt(698, 598), pt(718, 626), pt(738, 566)]), t.hair.copy(alpha: 0.92)!)

	drawEyelidSwatch(ctx, t)
	drawMouthOpenSwatch(ctx, t)
}

let outDir = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "."
try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)
do {
	let r = Renderer()
	drawAurora(r.ctx)
	r.write(outDir + "/art-aurora.png")
	print("wrote \(outDir)/art-aurora.png")
}
do {
	let r = Renderer()
	drawAtlas(r.ctx)
	r.write(outDir + "/art-atlas.png")
	print("wrote \(outDir)/art-atlas.png")
}
