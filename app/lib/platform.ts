/**
 * Thin bridge to the Tauri desktop shell. Every function degrades gracefully in a browser,
 * and the Tauri modules are imported lazily so the web bundle never pays for them.
 */
import { IS_DESKTOP } from "./env";

export { IS_DESKTOP };

export async function openExternal(url: string): Promise<void> {
	if (IS_DESKTOP) {
		const { openUrl } = await import("@tauri-apps/plugin-opener");
		await openUrl(url);
		return;
	}
	if (url.startsWith("spotify:")) {
		window.location.href = url;
		return;
	}
	window.open(url, "_blank", "noopener,noreferrer");
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
	const core = await import("@tauri-apps/api/core");
	return core.invoke<T>(cmd, args);
}

/** Desktop only: start the loopback listener and resolve with the redirect URL Spotify sends. */
export async function desktopOAuthListen(port: number): Promise<{ port: number; waitForCallback: Promise<string>; cancel: () => void }> {
	const { listen } = await import("@tauri-apps/api/event");
	const boundPort = await invoke<number>("oauth_listen", { port });
	let unlisten: (() => void) | undefined;
	let rejectWait: ((err: Error) => void) | undefined;
	const waitForCallback = new Promise<string>((resolve, reject) => {
		rejectWait = reject;
		void listen<{ url: string }>("oauth-callback", (event) => {
			unlisten?.();
			resolve(event.payload.url);
		}).then((fn) => {
			unlisten = fn;
		});
	});
	return {
		port: boundPort,
		waitForCallback,
		cancel: () => {
			unlisten?.();
			void invoke("oauth_cancel");
			rejectWait?.(new Error("Sign-in cancelled"));
		},
	};
}

export type TrayAction = "play-pause" | "next" | "previous";

export async function onTrayAction(handler: (action: TrayAction) => void): Promise<() => void> {
	if (!IS_DESKTOP) return () => {};
	const { listen } = await import("@tauri-apps/api/event");
	return listen<string>("tray-action", (event) => handler(event.payload as TrayAction));
}

export async function setTrayTooltip(text: string): Promise<void> {
	if (!IS_DESKTOP) return;
	try {
		await invoke("set_tray_tooltip", { text });
	} catch {
		/* tray not available (e.g. some Linux desktops) */
	}
}

export type DesktopEffect = "mica" | "acrylic" | "none";

/** Windows 11 backdrop material behind the (transparent) window. */
export async function setWindowEffect(effect: DesktopEffect): Promise<void> {
	if (!IS_DESKTOP) return;
	try {
		const { getCurrentWindow, Effect } = await import("@tauri-apps/api/window");
		const win = getCurrentWindow();
		if (effect === "none") await win.clearEffects();
		else await win.setEffects({ effects: [effect === "mica" ? Effect.Mica : Effect.Acrylic] });
	} catch {
		/* effects unsupported on this OS version */
	}
}

export async function windowControl(action: "minimize" | "toggleMaximize" | "close" | "hide"): Promise<void> {
	if (!IS_DESKTOP) return;
	const { getCurrentWindow } = await import("@tauri-apps/api/window");
	const win = getCurrentWindow();
	if (action === "minimize") await win.minimize();
	else if (action === "toggleMaximize") await win.toggleMaximize();
	else if (action === "hide") await win.hide();
	else await win.close();
}

export async function appInfo(): Promise<{ version: string; os: string; arch: string } | null> {
	if (!IS_DESKTOP) return null;
	try {
		return await invoke("app_info");
	} catch {
		return null;
	}
}
