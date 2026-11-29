/**
 * Thin bridge to the Tauri desktop shell. Every function degrades gracefully in a browser,
 * and the Tauri modules are imported lazily so the web bundle never pays for them.
 */
import { log } from "./devlog";
import { IS_DESKTOP } from "./env";
import { toast } from "./notify";

export { IS_DESKTOP };

/**
 * Only real web links and Spotify app URIs may be opened. URLs can come from API responses,
 * so anything else (javascript:, data:, file:, custom schemes) is refused.
 */
export function isSafeExternalUrl(url: string): boolean {
	if (/^spotify:[a-z]*(:[A-Za-z0-9._-]+)*$/i.test(url)) return true;
	try {
		const parsed = new URL(url);
		return parsed.protocol === "https:";
	} catch {
		return false;
	}
}

/** Open a link in the browser / Spotify app. Never throws; resolves false if it couldn't. */
export async function openExternal(url: string): Promise<boolean> {
	if (!isSafeExternalUrl(url)) {
		toast("That link can't be opened", { tone: "error" });
		return false;
	}
	try {
		if (IS_DESKTOP) {
			const { openUrl } = await import("@tauri-apps/plugin-opener");
			await openUrl(url);
		} else if (url.startsWith("spotify:")) {
			window.location.href = url;
		} else {
			window.open(url, "_blank", "noopener,noreferrer");
		}
		return true;
	} catch {
		return false;
	}
}

/** Desktop-call arguments for the developer log: big payloads summarised, never copied whole. */
function summarizeArgs(cmd: string, args?: Record<string, unknown>): unknown {
	if (!args) return undefined;
	if (cmd === "history_apply") {
		const change = args.change as { replace?: boolean; insert?: unknown[]; delete?: unknown[]; meta?: { extras?: unknown } } | undefined;
		return { owner: "(your account)", replace: change?.replace, insert: `${change?.insert?.length ?? 0} plays`, delete: `${change?.delete?.length ?? 0} plays`, podcastLog: change?.meta?.extras ? "included" : "unchanged" };
	}
	if ("owner" in args) return { ...args, owner: "(your account)" };
	return args;
}

function summarizeResult(result: unknown): unknown {
	if (result instanceof ArrayBuffer) return `[binary, ${result.byteLength} bytes]`;
	if (ArrayBuffer.isView(result)) return `[binary, ${result.byteLength} bytes]`;
	if (Array.isArray(result) && result.length > 20) return `[${result.length} items]`;
	return result;
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
	const core = await import("@tauri-apps/api/core");
	const started = performance.now();
	try {
		const result = await core.invoke<T>(cmd, args);
		log({ kind: "ipc", source: "desktop", message: `${cmd} → ok`, method: cmd, status: "ok", ok: true, ms: Math.round(performance.now() - started), data: { args: summarizeArgs(cmd, args), result: summarizeResult(result) } });
		return result;
	} catch (err) {
		log({ kind: "ipc", source: "desktop", message: `${cmd} → ${typeof err === "string" ? err : "error"}`, method: cmd, status: "error", ok: false, ms: Math.round(performance.now() - started), data: { args: summarizeArgs(cmd, args), error: err } });
		throw err;
	}
}

/** Call one of the desktop app's Rust commands. Rejects in the browser build. */
export function invokeDesktop<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
	if (!IS_DESKTOP) return Promise.reject(new Error("Only available in the desktop app."));
	return invoke<T>(cmd, args);
}

/**
 * Desktop only: start (or reuse) the loopback listener for `expectedState` and resolve with the
 * redirect URL Spotify sends. Rejects with "Sign-in cancelled" or after a five-minute timeout.
 */
export async function desktopOAuthListen(
	port: number,
	expectedState: string,
): Promise<{ waitForCallback: Promise<string>; cancel: () => void }> {
	const { listen } = await import("@tauri-apps/api/event");
	let unlisten: (() => void) | undefined;
	let settle: { resolve: (url: string) => void; reject: (err: Error) => void } | undefined;
	const waitForCallback = new Promise<string>((resolve, reject) => {
		settle = { resolve, reject };
	});
	// Subscribe before the listener exists so no callback can be missed.
	unlisten = await listen<{ url: string }>("oauth-callback", (event) => {
		cleanup();
		settle?.resolve(event.payload.url);
	});
	const timer = window.setTimeout(() => {
		cleanup();
		void invoke("oauth_cancel").catch(() => undefined);
		settle?.reject(new Error("Sign-in timed out. Please try again."));
	}, 5 * 60_000);
	const cleanup = () => {
		window.clearTimeout(timer);
		unlisten?.();
		unlisten = undefined;
	};
	try {
		// The listener binds exactly this port or fails, so the redirect URI never depends on its answer.
		await invoke<number>("oauth_listen", { port, expectedState });
	} catch (err) {
		cleanup();
		throw err instanceof Error ? err : new Error(String(err));
	}
	return {
		waitForCallback,
		cancel: () => {
			cleanup();
			void invoke("oauth_cancel").catch(() => undefined);
			settle?.reject(new Error("Sign-in cancelled"));
		},
	};
}

export type TrayAction = "play-pause" | "next" | "previous";

export async function onTrayAction(handler: (action: TrayAction) => void): Promise<() => void> {
	if (!IS_DESKTOP) return () => {};
	const { listen } = await import("@tauri-apps/api/event");
	return listen<TrayAction>("tray-action", (event) => handler(event.payload));
}

let trayTooltip: string | null = null;

export async function setTrayTooltip(text: string): Promise<void> {
	if (!IS_DESKTOP || text === trayTooltip) return;
	trayTooltip = text;
	try {
		await invoke("set_tray_tooltip", { text });
	} catch {
		/* tray not available (e.g. some Linux desktops) */
	}
}

/** Windows 11 backdrop material behind the (transparent) window. */
export type DesktopEffect = "mica" | "acrylic" | "none";

/**
 * The material Windows draws behind the window. "blur" is plain blur-behind: unlike Acrylic and
 * Mica, Windows keeps drawing it while the window isn't active, so it stands in for Acrylic then.
 */
export type WindowEffect = DesktopEffect | "blur";

let appliedEffect: WindowEffect | null = null;

export async function setWindowEffect(effect: WindowEffect): Promise<void> {
	if (!IS_DESKTOP || effect === appliedEffect) return;
	appliedEffect = effect;
	try {
		const { getCurrentWindow, Effect } = await import("@tauri-apps/api/window");
		const win = getCurrentWindow();
		if (effect === "none") await win.clearEffects();
		else await win.setEffects({ effects: [effect === "mica" ? Effect.Mica : effect === "blur" ? Effect.Blur : Effect.Acrylic] });
	} catch {
		/* effects unsupported on this OS version */
	}
}

/** Desktop: calls back with true/false as the window gains and loses focus. */
export async function onWindowFocusChange(cb: (focused: boolean) => void): Promise<() => void> {
	if (!IS_DESKTOP) return () => undefined;
	const { getCurrentWindow } = await import("@tauri-apps/api/window");
	return getCurrentWindow().onFocusChanged(({ payload }) => cb(payload));
}

export type LaunchResult = { ok: true; via: string } | { ok: false; reason: "not_installed" | "failed" | "unsupported"; message?: string };

/**
 * Desktop only: start the Spotify app hidden (minimised to the tray, no window), so there is
 * something to play on. See src-tauri/src/spotify_app.rs.
 */
export async function launchSpotifyHidden(): Promise<LaunchResult> {
	if (!IS_DESKTOP) return { ok: false, reason: "unsupported" };
	try {
		const via = await invoke<string>("spotify_launch_hidden");
		return { ok: true, via };
	} catch (err) {
		const message = typeof err === "string" ? err : err instanceof Error ? err.message : "";
		return message === "not_installed" ? { ok: false, reason: "not_installed" } : { ok: false, reason: "failed", message };
	}
}

/**
 * Zoom the whole desktop webview, like browser zoom: text, images and layout all scale and
 * the layout reflows for the smaller or larger viewport. Returns false on the web.
 */
export async function setWebviewZoom(scale: number): Promise<boolean> {
	if (!IS_DESKTOP) return false;
	try {
		const { getCurrentWebview } = await import("@tauri-apps/api/webview");
		await getCurrentWebview().setZoom(scale);
		return true;
	} catch {
		return false;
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
