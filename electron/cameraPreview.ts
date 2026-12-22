import { type BrowserWindow, screen, type WebContents } from "electron";
import { CAMERA_PREVIEW_DEFAULT_SIZE, CAMERA_PREVIEW_SIZES } from "../src/lib/cameraPreview";

/** One stable window per HUD: hiding it must not change the native capture exclusion id. */
export class CameraPreviewController {
	private window: BrowserWindow | null = null;
	private owner: WebContents | null = null;
	private visible = false;
	/** True while the preview window paints its own camera <video> instead of IPC frames. */
	private direct = false;
	private captureAllowed = true;
	/** False while the HUD is minimized or hidden ("Hide recording bar"): the preview goes with it. */
	private ownerShown = true;
	private captureGeneration = 0;
	private width: number = CAMERA_PREVIEW_DEFAULT_SIZE;
	private ready = false;
	private onOwnerDestroyed: (() => void) | null = null;
	private parked = false;
	private dragOrigin: { x: number; y: number } | null = null;
	private hud: BrowserWindow | null = null;
	private hudListeners: Array<[string, () => void]> = [];

	/**
	 * `parkWindow`, when given, stands in for hiding a preview already on screen. Wayland needs
	 * it: a client cannot position its window there, so a hidden preview is placed anew by the
	 * compositor when it comes back (top-left on GNOME, over the HUD), losing wherever the user
	 * had dragged it. A parked window stays mapped where it was and draws nothing.
	 */
	constructor(
		private readonly createWindow: () => BrowserWindow,
		private readonly resizeWindow: (
			window: BrowserWindow,
			width: number,
			aspectRatio: number,
		) => void,
		private readonly parkWindow?: (window: BrowserWindow) => void,
		private readonly windowOf: (owner: WebContents) => BrowserWindow | null = () => null,
	) {}

	private shouldShow(): boolean {
		return this.visible && this.captureAllowed && this.ownerShown;
	}

	private conceal(window: BrowserWindow): void {
		if (this.parkWindow && window.isVisible()) {
			if (!this.parked) this.parkWindow(window);
			this.parked = true;
		} else {
			window.hide();
		}
		window.webContents.send("camera-preview:visible", false);
	}

	/** Whether this sender is the preview window, and whether it should be showing. */
	isVisibleFor(sender: WebContents): boolean | null {
		if (!this.window || sender !== this.window.webContents) return null;
		return this.shouldShow();
	}

	private reveal(window: BrowserWindow): void {
		if (this.parked) {
			this.parked = false;
			this.resizeWindow(window, this.width, 1);
		}
		window.showInactive();
		window.webContents.send("camera-preview:visible", true);
	}

	/** Reserve the capture-exclusion window before renderer configuration arrives. */
	ensure(owner: WebContents): BrowserWindow | null {
		if (this.owner && this.owner !== owner) return null;
		if (!this.owner) {
			this.owner = owner;
			owner.send("camera-preview:availability", this.captureAllowed);
			this.onOwnerDestroyed = () => {
				if (this.owner !== owner) return;
				// Wayland keeps the window for the next HUD, so an editor round trip does not
				// hand it back to the compositor to place anew.
				if (this.parkWindow) this.release();
				else this.dispose();
			};
			owner.once("destroyed", this.onOwnerDestroyed);
			// Windows and macOS minimize the HUD, Linux hides it; the tray brings it back.
			const hud = this.windowOf(owner);
			if (hud) {
				this.hud = hud;
				this.ownerShown = hud.isVisible() && !hud.isMinimized();
				const hidden = () => this.setOwnerShown(false);
				const shown = () => this.setOwnerShown(true);
				this.hudListeners = [
					["minimize", hidden],
					["hide", hidden],
					["restore", shown],
					["show", shown],
				];
				for (const [event, listener] of this.hudListeners) hud.on(event as "show", listener);
			}
		}
		if (!this.window) {
			this.window = this.createWindow();
			const previewWindow = this.window;
			// A system-menu close is the same action as the preview's hide button.
			// Retain the native ID for capture exclusions and the renderer's size state.
			previewWindow.on("close", (event) => {
				event.preventDefault();
				this.hide(previewWindow.webContents);
			});
			previewWindow.once("closed", () => {
				if (this.window !== previewWindow) return;
				this.window = null;
				this.ready = false;
				this.visible = false;
				this.direct = false;
				this.parked = false;
				this.owner?.send("camera-preview:hidden");
			});
			this.window.once("ready-to-show", () => {
				if (this.window !== previewWindow) return;
				this.ready = true;
				this.resizeWindow(previewWindow, this.width, 1);
				if (this.shouldShow()) this.reveal(previewWindow);
			});
		}
		return this.window;
	}

	configure(owner: WebContents, enabled: boolean, visible: boolean): void {
		// The HUD configures on mount, camera on or off. With the camera off, do not open a
		// second content-protected transparent window beside the HUD at launch: v2.3.0 did,
		// and on macOS 15 the HUD then never painted (#1639). The macOS capture paths still
		// reserve the window before they read exclusion IDs (ensureMacCameraPreviewWindow).
		if (!enabled && !this.window) return;
		const previewWindow = this.ensure(owner);
		if (!previewWindow) return;
		this.visible = enabled && visible;
		if (this.shouldShow()) this.emitMetrics();
		if (this.shouldShow() && this.ready) this.reveal(previewWindow);
		else if (!this.shouldShow()) this.conceal(previewWindow);
	}

	/** Tell the publisher the exact physical pixels the preview paints, so it can render
	 *  the frame at 1:1 instead of sending a larger image that the preview rescales. */
	private emitMetrics(): void {
		if (!this.owner || !this.window) return;
		let pixelRatio = 1;
		try {
			const bounds = typeof this.window.getBounds === "function" ? this.window.getBounds() : null;
			if (bounds) {
				const display = screen.getDisplayMatching(bounds);
				if (display && display.scaleFactor > 0) pixelRatio = display.scaleFactor;
			}
		} catch {
			// Unit tests construct the controller without a screen; 1x keeps the publisher working.
		}
		// The window is sized `cssSide + 16` and the <img> is inset by 8 CSS px on each side,
		// so the frame's CSS width is exactly `cssSide`.
		this.owner.send("camera-preview:metrics", { cssSide: this.width, pixelRatio });
	}

	/** Linux portal monitor captures cannot exclude app windows. */
	setCaptureAllowed(allowed: boolean): void {
		this.captureGeneration++;
		this.captureAllowed = allowed;
		const previewWindow = this.window;
		if (previewWindow && !allowed) this.conceal(previewWindow);
		else if (previewWindow && this.shouldShow() && this.ready) this.reveal(previewWindow);
		this.owner?.send("camera-preview:availability", allowed);
	}

	setOwnerShown(shown: boolean): void {
		if (this.ownerShown === shown) return;
		this.ownerShown = shown;
		const previewWindow = this.window;
		if (previewWindow && !shown) this.conceal(previewWindow);
		else if (previewWindow && this.shouldShow() && this.ready) this.reveal(previewWindow);
	}

	/** A cancelled browser start may restore only its own preview suspension. */
	prepareCapture(): number {
		this.setCaptureAllowed(false);
		return this.captureGeneration;
	}

	restoreCapture(token: unknown): void {
		if (token === this.captureGeneration) this.setCaptureAllowed(true);
	}

	hide(sender: WebContents): void {
		if (sender !== this.window?.webContents) return;
		this.visible = false;
		this.dragOrigin = null;
		this.conceal(this.window);
		this.owner?.send("camera-preview:hidden");
	}

	/** The preview is dragged manually so the whole surface can receive pointer events for the
	 *  auto-hiding controls (a `-webkit-app-region: drag` surface swallows mouse events). */
	beginDrag(sender: WebContents): void {
		if (!this.window || this.window.isDestroyed() || sender !== this.window.webContents) return;
		const [x, y] = this.window.getPosition();
		this.dragOrigin = Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
	}

	dragTo(sender: WebContents, deltaX: unknown, deltaY: unknown): void {
		if (!this.window || this.window.isDestroyed() || sender !== this.window.webContents) return;
		if (!this.dragOrigin) return;
		if (
			typeof deltaX !== "number" ||
			!Number.isFinite(deltaX) ||
			typeof deltaY !== "number" ||
			!Number.isFinite(deltaY)
		) {
			return;
		}
		const bounds = this.window.getBounds();
		const next = {
			...bounds,
			x: Math.round(this.dragOrigin.x + deltaX),
			y: Math.round(this.dragOrigin.y + deltaY),
		};
		const area = screen.getDisplayMatching(next).workArea;
		next.x = Math.min(area.x + area.width - next.width, Math.max(area.x, next.x));
		next.y = Math.min(area.y + area.height - next.height, Math.max(area.y, next.y));
		this.window.setBounds(next, false);
	}

	endDrag(sender: WebContents): void {
		if (!this.window || sender !== this.window.webContents) return;
		this.dragOrigin = null;
		// Dragging onto another display can change the backing scale factor.
		if (this.shouldShow()) this.emitMetrics();
	}

	resize(sender: WebContents, width: unknown): void {
		if (
			sender !== this.window?.webContents ||
			typeof width !== "number" ||
			!CAMERA_PREVIEW_SIZES.some((size) => size === width)
		)
			return;
		this.width = width;
		// A parked preview takes its new width when it comes back (reveal).
		if (!this.parked) this.resizeWindow(this.window, this.width, 1);
		if (this.shouldShow()) this.emitMetrics();
	}

	setDirect(sender: WebContents, direct: boolean): void {
		if (!this.window || sender !== this.window.webContents) return;
		if (this.direct === direct) return;
		this.direct = direct;
		this.owner?.send("camera-preview:direct", direct);
	}

	frame(sender: WebContents, frame: unknown, _aspectRatio?: unknown): void {
		if (sender !== this.owner || !this.visible || !this.captureAllowed || !this.window) return;
		// The preview renders lossless PNG at the window's physical pixels. At the 320px
		// default on a 2x display that is 640x640: 1.64MB of RGBA can become ~2.18MB as
		// base64, so the old 1.5MB cap silently dropped every noisy frame. Allow the
		// worst case for a 640px square while still never relaying arbitrary URLs or
		// unbounded IPC data.
		if (
			typeof frame !== "string" ||
			frame.length > 2_500_000 ||
			!/^data:image\/(png|webp|jpeg);base64,/.test(frame)
		)
			return;
		// The preview is a fixed square now: the publisher crops to the same square, so the
		// frame arrives at the exact pixel size the <img> paints. Aspect ratio is accepted for
		// IPC compatibility but never resizes the window.
		this.window.webContents.send("camera-preview:frame", frame);
	}

	private detachOwner(): void {
		if (this.owner && this.onOwnerDestroyed) {
			this.owner.removeListener("destroyed", this.onOwnerDestroyed);
		}
		this.onOwnerDestroyed = null;
		for (const [event, listener] of this.hudListeners) {
			this.hud?.removeListener(event as "show", listener);
		}
		this.hud = null;
		this.hudListeners = [];
		this.owner = null;
		this.visible = false;
		this.captureAllowed = true;
		this.ownerShown = true;
		this.captureGeneration++;
	}

	/**
	 * The HUD is gone (the editor opened) but its window stays, parked where the user left it,
	 * with its size, for the next HUD to adopt: the window outlives HUDs only where it is parked.
	 * main.ts destroys it if it is all that is left open, so it never holds the app up.
	 */
	private release(): void {
		if (this.window) this.conceal(this.window);
		this.detachOwner();
	}

	dispose(): void {
		this.detachOwner();
		this.ready = false;
		this.parked = false;
		const previewWindow = this.window;
		this.window = null;
		previewWindow?.destroy();
		this.width = CAMERA_PREVIEW_DEFAULT_SIZE;
	}
}
