import { Bug, ClipboardCopy, Download, Pause, Play, Search, SquareTerminal, Trash2, X } from "lucide-react";
import { copyText } from "../../lib/clipboard";
import { useDeferredValue, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { downloadText } from "../../history/csv";
import { storageInfo } from "../../history/storage";
import { useHistory } from "../../history/store";
import { cn } from "../../lib/cn";
import { clearDevlog, devlogVersion, getDevlog, redactUrl, subscribeDevlog, useDevlogUI, withoutHome, type DevlogTab, type LogEntry, type LogKind } from "../../lib/devlog";
import { formatNumber } from "../../lib/format";
import { appInfo, IS_DESKTOP } from "../../lib/platform";
import { openDevTools } from "./devtools";
import { usePlayer } from "../../player/store";
import { useSettings } from "../../settings/store";
import { useAuth } from "../../spotify/auth";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Segmented } from "../ui/Controls";

const TABS: { value: DevlogTab; label: string; kinds: LogKind[] | null }[] = [
	{ value: "all", label: "All", kinds: null },
	{ value: "errors", label: "Errors", kinds: ["error", "warn"] },
	{ value: "network", label: "Network", kinds: ["api"] },
	{ value: "desktop", label: "Desktop", kinds: ["ipc"] },
	{ value: "events", label: "Events", kinds: ["event", "nav"] },
	{ value: "console", label: "Console", kinds: ["info", "debug", "warn", "error"] },
	{ value: "system", label: "System", kinds: [] },
];

const PAGE = 300;

const KIND_STYLE: Record<LogKind, string> = {
	error: "bg-danger/15 text-danger",
	warn: "bg-warning/15 text-warning",
	info: "bg-surface-3 text-muted",
	debug: "bg-surface-3 text-subtle",
	api: "bg-accent-soft text-accent-text",
	ipc: "bg-surface-3 text-fg",
	event: "bg-surface-3 text-fg",
	nav: "bg-surface-3 text-muted",
};

const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
const time = (t: number) => `${clock.format(t)}.${String(t % 1000).padStart(3, "0")}`;

function lineOf(e: LogEntry): string {
	const extra = [e.status !== undefined ? `[${e.status}]` : "", e.ms !== undefined ? `${e.ms} ms` : ""].filter(Boolean).join(" ");
	return `${new Date(e.t).toISOString()} ${e.kind.toUpperCase().padEnd(5)} ${e.source}: ${e.message}${extra ? ` ${extra}` : ""}`;
}

function matches(e: LogEntry, kinds: LogKind[] | null, q: string): boolean {
	if (kinds && !kinds.includes(e.kind)) return false;
	if (kinds?.includes("info") && e.kind !== "info" && e.kind !== "debug" && e.source !== "console") return false;
	if (!q) return true;
	return `${e.source} ${e.message} ${e.url ?? ""} ${e.status ?? ""}`.toLowerCase().includes(q);
}

function Row({ entry }: { entry: LogEntry }) {
	const [open, setOpen] = useState(false);
	const failed = entry.ok === false || (typeof entry.status === "number" && entry.status >= 400);
	return (
		<li className="border-b border-line last:border-0">
			<details onToggle={(e) => setOpen(e.currentTarget.open)}>
				<summary className="grid cursor-pointer grid-cols-[6.5rem_4.5rem_minmax(0,7rem)_minmax(0,1fr)_auto] items-center gap-2 px-3 py-1.5 font-mono text-xs hover:bg-surface-2 max-md:grid-cols-[4.5rem_minmax(0,1fr)_auto]">
					<span className="text-subtle tabular-nums max-md:hidden">{time(entry.t)}</span>
					<span className={cn("justify-self-start rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wide uppercase", KIND_STYLE[entry.kind], failed && entry.kind === "api" && "bg-danger/15 text-danger")}>{entry.kind}</span>
					<span className="truncate text-muted max-md:hidden">{entry.source}</span>
					<span className={cn("truncate", entry.kind === "error" ? "text-danger" : entry.kind === "warn" ? "text-warning" : "text-fg")}>{entry.message}</span>
					<span className="text-right text-subtle tabular-nums">{entry.ms !== undefined ? `${formatNumber(entry.ms)} ms` : ""}</span>
				</summary>
				{open ? (
					<div className="space-y-2 bg-surface-2/60 px-3 py-2 font-mono text-xs">
						<div className="flex flex-wrap gap-x-4 gap-y-1 text-muted">
							<span>{new Date(entry.t).toISOString()}</span>
							<span>source: {entry.source}</span>
							{entry.method ? <span>method: {entry.method}</span> : null}
							{entry.status !== undefined ? <span>status: {String(entry.status)}</span> : null}
							{entry.url ? <span className="break-all">url: {entry.url}</span> : null}
						</div>
						{entry.data !== undefined ? (
							<pre className="max-h-80 overflow-auto rounded-lg bg-surface-3 p-2 whitespace-pre-wrap text-fg [overflow-wrap:anywhere]">{typeof entry.data === "string" ? entry.data : JSON.stringify(entry.data, null, 2)}</pre>
						) : null}
						<Button
							variant="ghost"
							size="sm"
							icon={<ClipboardCopy aria-hidden className="size-3.5" />}
							onClick={() => void copyText(`${lineOf(entry)}\n${entry.data === undefined ? "" : JSON.stringify(entry.data, null, 2)}`, "Copied")}
						>
							Copy entry
						</Button>
					</div>
				) : null}
			</details>
		</li>
	);
}

/**
 * Facts about this install and session, for bug reports, which get pasted in public: nothing
 * secret (a failed sign-in leaves its code and state in the address) and no account names.
 */
function useSystemInfo() {
	const [info, setInfo] = useState<Record<string, string>>({});
	const auth = useAuth((s) => s.status);
	const dataset = useHistory((s) => s.dataset);
	const historyStatus = useHistory((s) => s.status);
	const playerState = usePlayer((s) => s.state);
	const issue = usePlayer((s) => s.issue);
	const launching = usePlayer((s) => s.launching);
	const loaded = usePlayer((s) => s.loaded);
	const settings = useSettings();
	useEffect(() => {
		let cancelled = false;
		void (async () => {
			const [app, storage, estimate] = await Promise.all([appInfo(), storageInfo().catch(() => null), navigator.storage?.estimate?.().catch(() => null) ?? null]);
			if (cancelled) return;
			const mem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
			setInfo({
				"App version": app?.version ?? (import.meta.env.DEV ? "development" : "web"),
				Platform: IS_DESKTOP ? `Desktop app (${app?.os ?? "?"} ${app?.arch ?? ""})` : "Browser",
				"User agent": navigator.userAgent,
				Language: navigator.language,
				"Time zone": Intl.DateTimeFormat().resolvedOptions().timeZone,
				Screen: `${screen.width}×${screen.height} @${devicePixelRatio}x, window ${innerWidth}×${innerHeight}`,
				Online: String(navigator.onLine),
				"JS memory": mem ? `${Math.round(mem.usedJSHeapSize / 1_048_576)} MB` : "n/a",
				"Browser storage": estimate?.usage != null ? `${Math.round(estimate.usage / 1_048_576)} MB used` : "n/a",
				"History database": storage ? `${withoutHome(storage.path)} ·${formatNumber(storage.plays)} plays · ${Math.round(storage.bytes / 1024)} KB` : IS_DESKTOP ? "unavailable" : "browser storage",
			});
		})();
		return () => {
			cancelled = true;
		};
	}, []);
	const live: Record<string, string> = {
		Session: auth,
		"Listening history": dataset ? `${historyStatus} · ${formatNumber(dataset.ts.length)} plays · ${dataset.sources.map((s) => s.kind).join(", ") || "no sources"}${dataset.podcasts ? ` · ${dataset.podcasts.plays.length} podcast plays` : ""}` : historyStatus,
		// The device's kind, not its name: devices are named after their owners ("Sam's iPhone").
		Player: playerState ? `${playerState.isPlaying ? "playing" : "paused"} · ${playerState.item?.name ?? "nothing"} · ${playerState.device ? `on a ${playerState.device.type.toLowerCase()}` : "no device"}` : loaded ? "nothing playing" : "not loaded",
		"Player problem": issue ?? "none",
		"Starting Spotify": String(launching),
		Route: redactUrl(`${location.pathname}${location.search}`),
		Settings: JSON.stringify({ ...Object.fromEntries(Object.entries(settings).filter(([, v]) => typeof v !== "function")), clientId: settings.clientId ? "(set)" : "(empty)" }),
		"Log entries": formatNumber(getDevlog().length),
	};
	return { ...info, ...live };
}

function SystemTab() {
	const info = useSystemInfo();
	const text = Object.entries(info)
		.map(([k, v]) => `${k}: ${v}`)
		.join("\n");
	return (
		<div className="space-y-3">
			<dl className="grid gap-x-4 gap-y-2 rounded-xl border border-line p-3 text-xs sm:grid-cols-[10rem_minmax(0,1fr)]">
				{Object.entries(info).map(([k, v]) => (
					<div key={k} className="contents">
						<dt className="font-semibold text-muted">{k}</dt>
						<dd className="font-mono break-all text-fg">{v}</dd>
					</div>
				))}
			</dl>
			<Button variant="outline" size="sm" icon={<ClipboardCopy aria-hidden className="size-4" />} onClick={() => void copyText(text, "System info copied")}>
				Copy system info
			</Button>
		</div>
	);
}

/**
 * Developer log: errors, console, network calls, desktop calls and app events as they happen.
 * Opened from the right-click menu, error toasts, or Ctrl + Shift + L.
 */
export function DevlogPanel() {
	const { open, tab, hide, setTab, show } = useDevlogUI();
	const [query, setQuery] = useState("");
	const [paused, setPaused] = useState<readonly LogEntry[] | null>(null);
	const [limit, setLimit] = useState(PAGE);
	const version = useSyncExternalStore(subscribeDevlog, devlogVersion, devlogVersion);
	const live = getDevlog();
	const all = paused ?? live;
	const q = useDeferredValue(query.trim().toLowerCase());
	const kinds = TABS.find((t) => t.value === tab)?.kinds ?? null;
	const filtered = useMemo(() => {
		const out: LogEntry[] = [];
		for (let i = all.length - 1; i >= 0; i--) if (matches(all[i], kinds, q)) out.push(all[i]);
		return out;
		// `all` is the same array changed in place: the log's version marks changes.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [all, kinds, q, version]);
	const counts = useMemo(() => {
		let errors = 0;
		let network = 0;
		let desktop = 0;
		for (const e of all) {
			if (e.kind === "error" || e.kind === "warn") errors++;
			else if (e.kind === "api") network++;
			else if (e.kind === "ipc") desktop++;
		}
		return { errors, network, desktop };
		// As above: `version` marks the in-place changes to `all`.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [all, version]);

	// Ctrl + Shift + L anywhere toggles the log; F12 opens the desktop app's developer tools.
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "l") {
				e.preventDefault();
				if (useDevlogUI.getState().open) hide();
				else show();
			} else if (e.key === "F12" && IS_DESKTOP) {
				e.preventDefault();
				openDevTools();
			}
		};
		window.addEventListener("keydown", onKey, true);
		return () => window.removeEventListener("keydown", onKey, true);
	}, [hide, show]);

	const exportLog = () => {
		const name = `statsify-log-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.json`;
		downloadText(name, JSON.stringify({ exportedAt: new Date().toISOString(), userAgent: navigator.userAgent, route: location.pathname, entries: getDevlog() }, null, 2), "application/json");
	};
	const label = (t: (typeof TABS)[number]) =>
		t.value === "errors" && counts.errors ? `Errors (${counts.errors})` : t.value === "network" && counts.network ? `Network (${counts.network})` : t.value === "desktop" && counts.desktop ? `Desktop (${counts.desktop})` : t.label;
	const visible = filtered.slice(0, limit);

	return (
		<Dialog
			open={open}
			onClose={hide}
			title="Developer log"
			className="w-[min(80rem,calc(100vw-1.5rem))]"
			header={(titleId) => (
				<div>
					<h2 id={titleId} className="flex items-center gap-2 text-xl font-bold">
						<Bug aria-hidden className="size-5 text-accent-text" /> Developer log
					</h2>
					<p className="mt-1 text-sm text-muted">
						Everything the app does: errors, console, network calls, {IS_DESKTOP ? "desktop calls, " : ""}events. Kept in memory on this device only; secrets are masked.
					</p>
				</div>
			)}
		>
			<div className="space-y-3">
				<Segmented label="Show" size="sm" value={tab} onChange={setTab} options={TABS.filter((t) => t.value !== "desktop" || IS_DESKTOP).map((t) => ({ value: t.value, label: label(t) }))} />
				{tab === "system" ? (
					<SystemTab />
				) : (
					<>
						<div className="flex flex-wrap items-center gap-2">
							<label className="relative min-w-0 flex-1 basis-60">
								<span className="sr-only">Filter the log</span>
								<Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" />
								<input
									type="search"
									value={query}
									onChange={(e) => setQuery(e.target.value)}
									placeholder="Filter: endpoint, status, message…"
									className="h-9 w-full rounded-full border border-line bg-surface-2 pr-3 pl-9 text-sm text-fg placeholder:text-subtle focus:border-fg focus:outline-none"
								/>
							</label>
							<Button variant="outline" size="sm" icon={paused ? <Play aria-hidden className="size-4" /> : <Pause aria-hidden className="size-4" />} onClick={() => setPaused(paused ? null : [...getDevlog()])}>
								{paused ? "Resume" : "Pause"}
							</Button>
							<Button
								variant="outline"
								size="sm"
								icon={<Trash2 aria-hidden className="size-4" />}
								onClick={() => {
									setPaused(null);
									clearDevlog();
								}}
							>
								Clear
							</Button>
							<Button
								variant="outline"
								size="sm"
								icon={<ClipboardCopy aria-hidden className="size-4" />}
								onClick={() => void copyText(filtered.map(lineOf).join("\n"), `Copied ${filtered.length} lines`)}
							>
								Copy
							</Button>
							<Button variant="outline" size="sm" icon={<Download aria-hidden className="size-4" />} onClick={exportLog}>
								Export
							</Button>
							<Button variant="outline" size="sm" icon={<SquareTerminal aria-hidden className="size-4" />} onClick={openDevTools}>
								Developer tools
							</Button>
						</div>
						<p className="text-xs text-subtle" aria-live="polite">
							{paused ? "Paused · " : ""}
							{formatNumber(filtered.length)} {filtered.length === 1 ? "entry" : "entries"}, newest first. Select one for its details.
						</p>
						<div className="h-[min(56vh,40rem)] overflow-auto rounded-xl border border-line">
							{visible.length ? (
								<ol aria-label="Log entries">
									{visible.map((e) => (
										<Row key={e.id} entry={e} />
									))}
								</ol>
							) : (
								<p className="grid h-full place-items-center p-6 text-center text-sm text-muted">{q ? "Nothing matches that filter." : "Nothing logged here yet."}</p>
							)}
							{filtered.length > visible.length ? (
								<div className="flex justify-center p-3">
									<Button variant="ghost" size="sm" onClick={() => setLimit((n) => n + PAGE)}>
										Show older ({formatNumber(filtered.length - visible.length)})
									</Button>
								</div>
							) : null}
						</div>
					</>
				)}
				<div className="flex justify-end">
					<Button variant="ghost" size="sm" icon={<X aria-hidden className="size-4" />} onClick={hide}>
						Close
					</Button>
				</div>
			</div>
		</Dialog>
	);
}
