import { Copy, Minus, Square, X } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "../../lib/cn";
import { IS_DESKTOP, IS_MAC, windowControl } from "../../lib/platform";
import { useSettings } from "../../settings/store";
import { useFullscreen } from "../../visuals/fullscreen";
import { Logo } from "../brand/Logo";
import { MAC_TITLE_BAR_HEIGHT, macPoints } from "./macTitleBar";

/**
 * macOS keeps the window's own frame (src-tauri/tauri.macos.conf.json): the system draws the
 * traffic lights over the left of this bar, and they close, minimise and fill the screen, so the
 * bar is only somewhere to drag the window by ("deep": its title too), with the title in the
 * middle like a native one. 80 pt each side keeps the lights clear and the title centred; a
 * double-click zooms (Tauri's drag script).
 */
function MacTitleBar() {
	return (
		<div
			data-tauri-drag-region="deep"
			className="chrome relative z-50 flex shrink-0 select-none items-center justify-center border-b border-line"
			style={{ height: MAC_TITLE_BAR_HEIGHT, paddingInline: macPoints(80) }}
		>
			<span className="truncate font-semibold text-muted" style={{ fontSize: macPoints(13) }}>
				Statsify
			</span>
		</div>
	);
}

/**
 * Custom title bar for the desktop app (drag to move, double-click to maximise). Hidden while the
 * window is full screen, like any app's title bar; F11 or Esc brings it back (on a Mac, ⌃⌘F or the
 * green button).
 */
export function TitleBar() {
	const closeToTray = useSettings((s) => s.closeToTray);
	const fullscreen = useFullscreen((f) => f.windowFullscreen);
	const [maximized, setMaximized] = useState(false);

	useEffect(() => {
		// The Mac bar has no Maximise button to label.
		if (!IS_DESKTOP || IS_MAC) return;
		let disposed = false;
		let timer = 0;
		let unlisten: (() => void) | undefined;
		void import("@tauri-apps/api/window")
			.then(async ({ getCurrentWindow }) => {
				const win = getCurrentWindow();
				const check = () => void win.isMaximized().then((on) => !disposed && setMaximized(on));
				check();
				// Resizing sends a burst of events: ask once it settles, not once per event.
				const fn = await win.onResized(() => {
					window.clearTimeout(timer);
					timer = window.setTimeout(check, 120);
				});
				if (disposed) fn();
				else unlisten = fn;
			})
			.catch(() => undefined);
		return () => {
			disposed = true;
			window.clearTimeout(timer);
			unlisten?.();
		};
	}, []);

	if (!IS_DESKTOP || fullscreen) return null;
	if (IS_MAC) return <MacTitleBar />;
	// The buttons touch the window's edges, so their focus ring is drawn inside them (outside, the
	// screen edge would cut it off). Close takes Windows' red instead of the grey; cn() doesn't
	// merge classes, so the two colourings are kept apart rather than one overriding the other.
	const btn = "grid h-full w-12 place-items-center text-muted transition-colors focus-visible:-outline-offset-2";
	const grey = "hover:bg-surface-3 hover:text-fg focus-visible:bg-surface-3 focus-visible:text-fg";
	return (
		<div
			data-tauri-drag-region
			className="chrome relative z-50 flex h-9 shrink-0 items-center justify-between border-b border-line"
		>
			<div data-tauri-drag-region className="flex items-center gap-2 pl-3 text-xs font-semibold text-muted">
				<Logo className="size-4" title={null} />
				<span data-tauri-drag-region>Statsify</span>
			</div>
			<div className="flex h-full">
				<button
					type="button"
					aria-label="Minimise"
					data-tip="Minimise"
					className={cn(btn, grey)}
					onClick={() => void windowControl("minimize")}
				>
					<Minus aria-hidden className="size-4" />
				</button>
				<button
					type="button"
					aria-label={maximized ? "Restore" : "Maximise"}
					data-tip={maximized ? "Restore" : "Maximise"}
					className={cn(btn, grey)}
					onClick={() => void windowControl("toggleMaximize")}
				>
					{maximized ? (
						<Copy aria-hidden className="size-3.5 -scale-x-100" />
					) : (
						<Square aria-hidden className="size-3.5" />
					)}
				</button>
				<button
					type="button"
					aria-label={closeToTray ? "Close to tray" : "Close"}
					data-tip={closeToTray ? "Close to tray" : "Close"}
					className={cn(
						btn,
						"hover:bg-close hover:text-close-ink focus-visible:bg-close focus-visible:text-close-ink focus-visible:outline-close-ink",
					)}
					onClick={() => void windowControl(closeToTray ? "hide" : "close")}
				>
					<X aria-hidden className="size-4" />
				</button>
			</div>
		</div>
	);
}
