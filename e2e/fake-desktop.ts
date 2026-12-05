/**
 * Run the web build as if it were the Tauri desktop app, and fake Spotify Connect devices
 * coming online, for end-to-end tests of desktop-only features (starting Spotify hidden).
 *
 * - `fakeDesktop(page)` defines `window.__TAURI_INTERNALS__` before the app loads, so
 *   `IS_DESKTOP` is true, and answers every command the app sends over the IPC bridge (history
 *   storage, a real database kept in the test: `fake-history.ts`; the saved-state file, tray, window and webview plugins, the opener, `spotify_launch_hidden`,
 *   `window_set_material`...). Every command is recorded; unknown ones are rejected and listed in
 *   `unknown`. The window's maximised, minimised and full-screen state can be set (`setWindow`);
 *   window events (`tauri://focus`, `tauri://resize`...) are sent with `emit`. It plays the
 *   Windows app unless `os: "macos"` asks for a Mac's (its user agent, and `app_info`).
 * - `fakeConnect(page, desktop, options)` sits in front of `mockSpotify` (call it after) and
 *   decides which devices are online: none or a phone at first, and "this PC" a while after
 *   Spotify was started. Player commands answer 404 NO_ACTIVE_DEVICE until a device is active,
 *   like the real Web API.
 */
import type { Page, Route } from "@playwright/test";
import { FakeHistoryDb, type PlayRow } from "./fake-history";

export type LaunchBehaviour = "ok" | "not_installed" | "error" | "slow";

export interface FakeDesktopOptions {
	/** What `spotify_launch_hidden` does (default "ok"). */
	launch?: LaunchBehaviour;
	/** For "slow": how long the command takes before it succeeds (ms). */
	launchDelayMs?: number;
	/**
	 * The system the app runs on (default "windows"). A real build knows it from the platform it was
	 * built for; the web build the tests serve has none, so the app goes by the user agent (`desktopOs`).
	 */
	os?: "windows" | "macos";
	/**
	 * What the app's saved-state file (`app-state.json`, `state_load` / `state_save`) holds at
	 * first. It is kept in the test, outside the page, so it outlasts reloads and a cleared
	 * localStorage, like the real file outlasts the WebView's storage.
	 */
	savedState?: Record<string, string | null>;
	/** The saved-state file's generation at first (default: 1 if it holds anything, else 0). */
	savedGeneration?: number;
	/** Faults for desktop commands from the start (see `FakeDesktop.setFault`). */
	faults?: Record<string, Fault>;
	/**
	 * What the listening-history database holds at first, per account. It is kept in the test,
	 * outside the page (`FakeDesktop.history`), so it outlasts reloads like the real file.
	 */
	history?: Record<string, PlayRow[]>;
}

/**
 * What a desktop command does instead of answering at once: answer after `delayMs`, fail with
 * `error` (the string a Rust command returns), or never answer (`hang`). `times` limits it to the
 * next so many calls; after that the command answers normally again.
 */
export interface Fault {
	delayMs?: number;
	error?: string;
	hang?: boolean;
	times?: number;
}

interface TauriCall {
	cmd: string;
	args: unknown;
}

interface LaunchRecord {
	/** Node-side time the command was received (ms). */
	at: number;
	behaviour: LaunchBehaviour;
}

export interface FakeDesktop {
	/** Every `spotify_launch_hidden` call, in order. */
	launches: LaunchRecord[];
	/** Every IPC command the page sent (read from the page). */
	calls: () => Promise<TauriCall[]>;
	/** Commands the fake didn't know (rejected like a missing Tauri command). */
	unknown: () => Promise<string[]>;
	/** Emit a backend event (like `app.emit` in Rust) to the page's listeners. Returns how many ran. */
	emit: (event: string, payload: unknown) => Promise<number>;
	/**
	 * Set what the window reports (is_maximized, is_minimized, is_fullscreen). Like the real
	 * window, it sends no event by itself: emit `tauri://resize` for that.
	 */
	setWindow: (state: { maximized?: boolean; minimized?: boolean; fullscreen?: boolean }) => Promise<void>;
	/** Every `window_set_material` request, in order: "acrylic", or "reassert acrylic". */
	materials: () => Promise<string[]>;
	/**
	 * The saved-state file's entries as they are now (`null` for a removed key). Setting one here
	 * changes the file without counting up its generation, as if the app had saved it.
	 */
	savedState: Map<string, string | null>;
	/** The saved-state file's generation now (it counts up with every write that changes it). */
	savedGeneration: () => number;
	/** Make a desktop command slow, fail or hang from now on, reloads included (null: stop). */
	setFault: (cmd: string, fault: Fault | null) => Promise<void>;
	/** The listening-history database, as the shell keeps it (see `fake-history.ts`). */
	history: FakeHistoryDb;
}

/** The error message the Rust command returns when spawning Spotify fails. */
const LAUNCH_ERROR = "Couldn't start Spotify: Access is denied. (os error 5)";

/** What the Mac app's WebView (WKWebView) says it is. */
const MAC_USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";

/** Make the page think it runs inside the Tauri desktop app. Call before page.goto(). */
export async function fakeDesktop(page: Page, options: FakeDesktopOptions = {}): Promise<FakeDesktop> {
	const launches: LaunchRecord[] = [];
	await page.exposeFunction("__fakeDesktopLaunched", (behaviour: LaunchBehaviour) => {
		launches.push({ at: Date.now(), behaviour });
	});
	const savedState = new Map(Object.entries(options.savedState ?? {}));
	let savedGeneration = options.savedGeneration ?? (savedState.size ? 1 : 0);
	await page.exposeFunction("__fakeStateLoad", () => ({ generation: savedGeneration, entries: Object.fromEntries(savedState) }));
	const history = new FakeHistoryDb(options.history);
	// The shell answers a command or refuses it with a sentence (a thrown string in the page).
	const answer = (run: () => unknown) => {
		try {
			return { ok: run() ?? null };
		} catch (error) {
			return { error: String(error) };
		}
	};
	await page.exposeFunction("__fakeHistory", (cmd: string, args: Record<string, never>) =>
		answer(() => {
			if (cmd === "history_load") return history.load(args.owner);
			if (cmd === "history_delete") return history.delete(args.owner);
			if (cmd === "history_info") return history.info();
			const saved = cmd === "history_apply" ? history.apply(args.owner, args.change) : history.stage(args.owner, args.stage);
			if (history.lostAnswers > 0) {
				history.lostAnswers -= 1;
				throw "The history task failed: the answer was lost.";
			}
			return saved;
		}),
	);
	await page.exposeFunction("__fakeStateSave", (changes: Record<string, string | null>) => {
		let changed = false;
		for (const [key, value] of Object.entries(changes)) {
			if (savedState.get(key) !== value || !savedState.has(key)) changed = true;
			savedState.set(key, value);
		}
		if (changed) savedGeneration += 1;
		return savedGeneration;
	});
	// Kept here so they outlast reloads: every change is handed to the page now and to every
	// page load after it (an init script that sets the whole table), and the page reports when it
	// has used up one of a fault's `times`. The page never waits on this side for them.
	const faults = new Map<string, Fault>(Object.entries(options.faults ?? {}));
	const publish = () => page.addInitScript((table) => ((window as unknown as { __fakeFaultTable?: unknown }).__fakeFaultTable = table), Object.fromEntries(faults));
	await page.exposeFunction("__fakeFaultUsed", async (cmd: string) => {
		const fault = faults.get(cmd);
		if (fault?.times === undefined) return;
		if (fault.times <= 1) faults.delete(cmd);
		else faults.set(cmd, { ...fault, times: fault.times - 1 });
		await publish();
	});
	await page.addInitScript(
		({ launch, launchDelayMs, launchError, os, macUserAgent, initialFaults }) => {
			type Callback = (data: unknown) => unknown;
			if (os === "macos") Object.defineProperty(navigator, "userAgent", { get: () => macUserAgent, configurable: true });
			const w = window as unknown as Record<string, unknown> & {
				__fakeDesktopLaunched?: (b: string) => Promise<void>;
				__fakeStateLoad?: () => Promise<unknown>;
				__fakeStateSave?: (changes: unknown) => Promise<number>;
				__fakeFaultTable?: Record<string, PageFault>;
				__fakeFaultUsed?: (cmd: string) => Promise<void>;
				__fakeHistory?: (cmd: string, args: unknown) => Promise<{ ok?: unknown; error?: string }>;
			};
			type PageFault = { delayMs?: number; error?: string; hang?: boolean; times?: number };
			// The faults set at the start; later init scripts (setFault) replace the table.
			w.__fakeFaultTable = initialFaults;
			const calls: { cmd: string; args: unknown }[] = [];
			const unknown: string[] = [];
			const callbacks = new Map<number, Callback>();
			const listeners = new Map<string, { eventId: number; handler: number }[]>();
			let nextCallback = 1;
			// The window is full screen (set_fullscreen), as is_fullscreen reports it.
			let fullscreen = false;
			// Maximised (the title bar's button or a double-click) and minimised (minimize), as
			// is_maximized / is_minimized report them.
			let maximized = false;
			let minimized = false;
			w.__fakeSetWindow = (state: { maximized?: boolean; minimized?: boolean; fullscreen?: boolean }) => {
				if (state.maximized !== undefined) maximized = state.maximized;
				if (state.minimized !== undefined) minimized = state.minimized;
				if (state.fullscreen !== undefined) fullscreen = state.fullscreen;
			};
			let nextEventId = 1;
			w.__tauriCalls = calls;
			w.__tauriUnknown = unknown;

			const record = (cmd: string, args: unknown) => {
				// History writes can carry 50k rows; keep only their name.
				let copy: unknown = null;
				if (cmd !== "history_apply" && cmd !== "history_stage") {
					try {
						copy = JSON.parse(JSON.stringify(args ?? null));
					} catch {
						copy = "[unserialisable]";
					}
				}
				calls.push({ cmd, args: copy });
			};

			const emit = (event: string, payload: unknown) => {
				const list = listeners.get(event) ?? [];
				for (const l of [...list]) callbacks.get(l.handler)?.({ event, id: l.eventId, payload });
				return list.length;
			};
			w.__tauriEmit = emit;

			const unregisterListener = (event: string, eventId: number) => {
				const list = listeners.get(event);
				if (!list) return;
				const i = list.findIndex((l) => l.eventId === eventId);
				if (i !== -1) {
					callbacks.delete(list[i].handler);
					list.splice(i, 1);
				}
			};

			const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

			async function handle(cmd: string, args: Record<string, unknown>): Promise<unknown> {
				switch (cmd) {
					case "spotify_launch_hidden": {
						await w.__fakeDesktopLaunched?.(launch);
						if (launch === "not_installed") throw "not_installed";
						if (launch === "error") throw launchError;
						if (launch === "slow") await sleep(launchDelayMs);
						return "installer";
					}
					case "history_load":
					case "history_apply":
					case "history_stage":
					case "history_delete":
					case "history_info": {
						const result = await w.__fakeHistory!(cmd, args);
						if (result.error !== undefined) throw result.error;
						// A raw response, as the shell sends the history; bytes cross from the test as numbers.
						if (cmd === "history_load") return new Uint8Array(result.ok as number[]).buffer;
						if (cmd !== "history_info") return result.ok;
						return {
							path: os === "macos" ? "/Users/test/Library/Application Support/com.kkkermit.spotifystats/listening-history.sqlite3" : "C:\\Users\\Test\\AppData\\Roaming\\statsify\\listening-history.sqlite3",
							...(result.ok as object),
						};
					}
					case "state_load":
						return w.__fakeStateLoad?.() ?? { generation: 0, entries: {} };
					case "state_save":
						return w.__fakeStateSave?.(args.changes) ?? 0;
					case "app_info":
						return os === "macos" ? { version: "1.0.0", os: "macos", arch: "aarch64" } : { version: "1.0.0", os: "windows", arch: "x86_64" };
					case "set_tray_tooltip":
					case "oauth_cancel":
					case "window_set_material":
						return null;
					case "oauth_listen":
						return args.port;
					case "plugin:event|listen": {
						const event = String(args.event);
						const eventId = nextEventId++;
						const list = listeners.get(event) ?? [];
						list.push({ eventId, handler: Number(args.handler) });
						listeners.set(event, list);
						return eventId;
					}
					case "plugin:event|unlisten":
						unregisterListener(String(args.event), Number(args.eventId));
						return null;
					case "plugin:webview|set_webview_zoom":
					case "plugin:opener|open_url":
						return null;
				}
				if (cmd.startsWith("plugin:window|")) {
					const name = cmd.slice("plugin:window|".length);
					if (name === "set_fullscreen") {
						fullscreen = Boolean(args.value);
						return null;
					}
					if (name === "is_fullscreen") return fullscreen;
					if (["maximize", "unmaximize", "toggle_maximize", "internal_toggle_maximize"].includes(name)) {
						maximized = name === "maximize" || (name !== "unmaximize" && !maximized);
						// The real window reports its new size afterwards.
						setTimeout(() => emit("tauri://resize", { width: innerWidth, height: innerHeight }));
						return null;
					}
					if (name === "minimize") {
						minimized = true;
						return null;
					}
					if (name === "is_maximized") return maximized;
					if (name === "is_minimized") return minimized;
					return null;
				}
				unknown.push(cmd);
				throw `Command ${cmd} not found`;
			}

			w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener };
			w.__TAURI_INTERNALS__ = {
				metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
				transformCallback(callback?: Callback, once = false) {
					const id = nextCallback++;
					callbacks.set(id, (data) => {
						if (once) callbacks.delete(id);
						return callback?.(data);
					});
					return id;
				},
				unregisterCallback(id: number) {
					callbacks.delete(id);
				},
				async invoke(cmd: string, args: Record<string, unknown> = {}) {
					record(cmd, args);
					if (!cmd.startsWith("plugin:")) {
						const table = { ...(w.__fakeFaultTable ?? {}) };
						const fault = table[cmd];
						if (fault?.times !== undefined) {
							if (fault.times <= 1) delete table[cmd];
							else table[cmd] = { ...fault, times: fault.times - 1 };
							w.__fakeFaultTable = table;
							void w.__fakeFaultUsed?.(cmd);
						}
						if (fault?.hang) return new Promise(() => undefined);
						if (fault?.delayMs) await sleep(fault.delayMs);
						if (fault?.error !== undefined) throw fault.error;
					}
					return handle(cmd, args);
				},
			};
		},
		{
			launch: options.launch ?? "ok",
			launchDelayMs: options.launchDelayMs ?? 0,
			launchError: LAUNCH_ERROR,
			os: options.os ?? "windows",
			macUserAgent: MAC_USER_AGENT,
			initialFaults: (options.faults ?? {}) as Record<string, { delayMs?: number; error?: string; hang?: boolean; times?: number }>,
		},
	);

	return {
		history,
		launches,
		calls: () => page.evaluate(() => (window as unknown as { __tauriCalls: TauriCall[] }).__tauriCalls.slice()),
		unknown: () => page.evaluate(() => (window as unknown as { __tauriUnknown: string[] }).__tauriUnknown.slice()),
		emit: (event, payload) =>
			page.evaluate(([e, p]) => (window as unknown as { __tauriEmit: (e: string, p: unknown) => number }).__tauriEmit(e as string, p), [event, payload] as const),
		setWindow: (state) => page.evaluate((s) => (window as unknown as { __fakeSetWindow: (s: unknown) => void }).__fakeSetWindow(s), state),
		savedState,
		savedGeneration: () => savedGeneration,
		setFault: async (cmd, fault) => {
			if (fault) faults.set(cmd, fault);
			else faults.delete(cmd);
			await publish();
			const table = Object.fromEntries(faults);
			await page.evaluate((t) => ((window as unknown as { __fakeFaultTable?: unknown }).__fakeFaultTable = t), table).catch(() => undefined);
		},
		materials: async () =>
			(await page.evaluate(() => (window as unknown as { __tauriCalls: TauriCall[] }).__tauriCalls.slice()))
				.filter((c) => c.cmd === "window_set_material")
				.map((c) => {
					const { material, reassert } = c.args as { material: string; reassert: boolean };
					return reassert ? `reassert ${material}` : material;
				}),
	};
}

export interface ConnectDevice {
	id: string;
	name: string;
	type: string;
}

/** The Spotify app on this PC (what `spotify_launch_hidden` starts). */
export const THIS_PC: ConnectDevice = { id: "pc-this", name: "DESKTOP-TEST", type: "Computer" };
export const PHONE: ConnectDevice = { id: "phone-1", name: "Pixel Phone", type: "Smartphone" };

/** Pass to `mockSpotify(page, { devices })` so its player knows every device that may appear. */
export const allDevices = (...extra: ConnectDevice[]) => [THIS_PC, PHONE, ...extra].map((d) => ({ ...d, is_active: false }));

export interface ConnectOptions {
	/** Devices online from the start (default none). */
	online?: ConnectDevice[];
	/** This PC comes online this long after a successful launch (ms); null: never (default 3000). */
	pcOnlineAfterMs?: number | null;
	/** The first `count` GET /me/player/devices requests after a launch take `ms` to answer. */
	slowDevicesAfterLaunch?: { ms: number; count: number };
}

interface ConnectRequest {
	at: number;
	method: string;
	path: string;
	params: Record<string, string>;
	body: unknown;
	/** The status this fake answered with, or "mock" when mockSpotify answered. */
	status: number | "mock";
}

export interface FakeConnect {
	requests: ConnectRequest[];
	/** PUT /me/player bodies (transfers), in order. */
	transfers: () => { device_ids: string[]; play?: boolean }[];
	/** Requests to PUT /me/player/play. */
	plays: () => ConnectRequest[];
	/**
	 * Bring a device online or take it offline now. For this PC, offline means Spotify quit:
	 * it comes back `pcOnlineAfterMs` after the next successful launch.
	 */
	setOnline: (device: ConnectDevice, online: boolean) => void;
}

function json(route: Route, body: unknown, status = 200) {
	return route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
}

/** What the Web API answers for a player command when no device is active. */
const NO_ACTIVE_DEVICE = { error: { status: 404, message: "Player command failed: No active device found", reason: "NO_ACTIVE_DEVICE" } };
const DEVICE_NOT_FOUND = { error: { status: 404, message: "Device not found" } };

/**
 * Spotify Connect in front of mockSpotify: which devices are online, which one is active.
 * Register after mockSpotify (the most recently registered route runs first).
 */
export async function fakeConnect(page: Page, desktop: FakeDesktop | null, options: ConnectOptions = {}): Promise<FakeConnect> {
	const pcAfter = options.pcOnlineAfterMs === undefined ? 3_000 : options.pcOnlineAfterMs;
	const online = new Map<string, ConnectDevice>((options.online ?? []).filter((d) => d.id !== THIS_PC.id).map((d) => [d.id, d]));
	const requests: ConnectRequest[] = [];
	let active: string | null = null;
	let slowLeft = options.slowDevicesAfterLaunch?.count ?? 0;
	const okLaunches = () => desktop?.launches.filter((l) => l.behaviour === "ok" || l.behaviour === "slow") ?? [];
	/** Set by setOnline (or `online`) for this PC: forced state, until the next launch. */
	let pcOverride: { online: boolean; launches: number } | null = options.online?.some((d) => d.id === THIS_PC.id) ? { online: true, launches: 0 } : null;

	const pcOnline = () => {
		const ok = okLaunches();
		if (pcOverride?.online) return true;
		if (pcOverride && ok.length <= pcOverride.launches) return false;
		const launched = ok[pcOverride?.launches ?? 0];
		return Boolean(launched) && pcAfter !== null && Date.now() - launched.at >= pcAfter;
	};
	const isOnline = (id: string | null | undefined) => Boolean(id) && (id === THIS_PC.id ? pcOnline() : online.has(id!));
	const list = () => {
		const devices = [...(pcOnline() ? [THIS_PC] : []), ...online.values()];
		return devices.map((d) => ({ ...d, is_active: d.id === active, is_private_session: false, is_restricted: false, volume_percent: 50, supports_volume: true }));
	};
	let closed = false;
	page.once("close", () => (closed = true));
	const delay = (ms: number) =>
		new Promise<void>((resolve) => {
			const t = setTimeout(resolve, ms);
			page.once("close", () => {
				clearTimeout(t);
				resolve();
			});
		});

	await page.route(
		(url) => url.hostname === "api.spotify.com" && url.pathname.startsWith("/v1/me/player"),
		async (route) => {
			const req = route.request();
			const url = new URL(req.url());
			const path = url.pathname.replace(/^\/v1/, "");
			const method = req.method();
			let body: unknown;
			try {
				body = req.postData() ? req.postDataJSON() : null;
			} catch {
				body = req.postData();
			}
			const entry: ConnectRequest = { at: Date.now(), method, path, params: Object.fromEntries(url.searchParams), body, status: "mock" };
			requests.push(entry);
			if (active && !isOnline(active)) active = null;
			const answer = async (status: number, payload?: unknown) => {
				entry.status = status;
				if (closed) return;
				try {
					if (payload === undefined) await route.fulfill({ status, headers: { "access-control-allow-origin": "*" } });
					else await json(route, payload, status);
				} catch {
					/* the page closed while this answer was delayed */
				}
			};

			if (method === "GET") {
				if (path === "/me/player/devices") {
					if (slowLeft > 0 && okLaunches().length > 0) {
						slowLeft -= 1;
						await delay(options.slowDevicesAfterLaunch!.ms);
					}
					return answer(200, { devices: list() });
				}
				// Nothing active: Spotify answers 204 No Content.
				if (path === "/me/player" && !active) return answer(204);
				return route.fallback();
			}
			if (path === "/me/player" && method === "PUT") {
				const id = (body as { device_ids?: string[] } | null)?.device_ids?.[0];
				if (!isOnline(id)) return answer(404, DEVICE_NOT_FOUND);
				active = id!;
				return route.fallback();
			}
			const deviceId = url.searchParams.get("device_id");
			if (deviceId) {
				if (!isOnline(deviceId)) return answer(404, DEVICE_NOT_FOUND);
				active = deviceId;
				return route.fallback();
			}
			if (!active) return answer(404, NO_ACTIVE_DEVICE);
			return route.fallback();
		},
	);

	return {
		requests,
		transfers: () => requests.filter((r) => r.method === "PUT" && r.path === "/me/player").map((r) => r.body as { device_ids: string[]; play?: boolean }),
		plays: () => requests.filter((r) => r.method === "PUT" && r.path === "/me/player/play"),
		setOnline: (device, on) => {
			if (device.id === THIS_PC.id) pcOverride = { online: on, launches: okLaunches().length };
			else if (on) online.set(device.id, device);
			else online.delete(device.id);
			if (!on && active === device.id) active = null;
		},
	};
}
