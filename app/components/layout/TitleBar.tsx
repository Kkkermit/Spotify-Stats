import { Copy, Minus, Square, X } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "../../lib/cn";
import { IS_DESKTOP, windowControl } from "../../lib/platform";
import { useSettings } from "../../settings/store";
import { Logo } from "../brand/Logo";

/** Custom title bar for the desktop app (drag to move, double-click to maximise). */
export function TitleBar() {
	const closeToTray = useSettings((s) => s.closeToTray);
	const [maximized, setMaximized] = useState(false);

	useEffect(() => {
		if (!IS_DESKTOP) return;
		let unlisten: (() => void) | undefined;
		void import("@tauri-apps/api/window").then(async ({ getCurrentWindow }) => {
			const win = getCurrentWindow();
			setMaximized(await win.isMaximized());
			unlisten = await win.onResized(async () => setMaximized(await win.isMaximized()));
		});
		return () => unlisten?.();
	}, []);

	if (!IS_DESKTOP) return null;
	const btn = "grid h-full w-12 place-items-center text-muted transition-colors hover:bg-surface-3 hover:text-fg focus-visible:bg-surface-3";
	return (
		<div data-tauri-drag-region className="chrome relative z-50 flex h-9 shrink-0 items-center justify-between border-b border-line">
			<div data-tauri-drag-region className="flex items-center gap-2 pl-3 text-xs font-semibold text-muted">
				<Logo className="size-4" title={null} />
				<span data-tauri-drag-region>Statsify</span>
			</div>
			<div className="flex h-full">
				<button type="button" aria-label="Minimise" data-tip="Minimise" className={btn} onClick={() => void windowControl("minimize")}>
					<Minus aria-hidden className="size-4" />
				</button>
				<button type="button" aria-label={maximized ? "Restore" : "Maximise"} data-tip={maximized ? "Restore" : "Maximise"} className={btn} onClick={() => void windowControl("toggleMaximize")}>
					{maximized ? <Copy aria-hidden className="size-3.5 -scale-x-100" /> : <Square aria-hidden className="size-3.5" />}
				</button>
				<button
					type="button"
					aria-label={closeToTray ? "Close to tray" : "Close"}
					data-tip={closeToTray ? "Close to tray" : "Close"}
					className={cn(btn, "hover:bg-[#c42b1c] hover:text-white focus-visible:bg-[#c42b1c] focus-visible:text-white")}
					onClick={() => void windowControl(closeToTray ? "hide" : "close")}
				>
					<X aria-hidden className="size-4" />
				</button>
			</div>
		</div>
	);
}
