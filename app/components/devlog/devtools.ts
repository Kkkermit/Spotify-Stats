import { toast } from "../../lib/notify";
import { IS_DESKTOP, invokeDesktop } from "../../lib/platform";

/** Open the desktop app's real developer tools (WebView inspector). */
export function openDevTools(): void {
	if (!IS_DESKTOP) {
		toast("Use your browser's developer tools", { description: "Press F12 (or Ctrl + Shift + I). The developer log has everything this app records." });
		return;
	}
	void invokeDesktop("open_devtools").catch(() => toast("Developer tools aren't available in this build", { tone: "error" }));
}
