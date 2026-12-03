import { useEffect } from "react";
import { IS_MAC, onWindowCloseRequested, windowControl } from "../../lib/platform";
import { useSettings } from "../../settings/store";
import { leaveWindowFullscreen } from "../../visuals/fullscreen";

/** A close is being carried out (out of full screen first, then hidden): more requests wait for it. */
let hiding = false;

/**
 * Whether a close request keeps the window, hiding it instead as "Keep running in the menu bar"
 * asks. A full-screen window leaves full screen first and hides once it is out: hidden in its own
 * Space, it would leave that Space behind, empty. Pressing again meanwhile changes nothing.
 */
function keepOpen(): boolean {
	if (hiding) return true;
	if (!useSettings.getState().closeToTray) return false;
	hiding = true;
	void leaveWindowFullscreen()
		.then(() => windowControl("hide"))
		.catch(() => undefined)
		.finally(() => {
			hiding = false;
		});
	return true;
}

/**
 * macOS: the window's own close button (the red traffic light, ⌘W) follows "Keep running in the
 * menu bar", as the title bar's Close does on Windows and Linux. On, the window hides and the app
 * keeps running (the Dock icon or the menu bar icon brings it back); off, the window closes, and
 * with its only window gone the app quits. Called in App, so it covers the landing and set-up
 * pages too.
 */
export function useMacWindowClose(): void {
	useEffect(() => {
		if (!IS_MAC) return;
		let disposed = false;
		let stop: (() => void) | undefined;
		void onWindowCloseRequested(keepOpen)
			.then((fn) => {
				if (disposed) fn();
				else stop = fn;
			})
			.catch(() => undefined);
		return () => {
			disposed = true;
			stop?.();
		};
	}, []);
}
