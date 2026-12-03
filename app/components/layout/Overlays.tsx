import { AnimatePresence, m } from "framer-motion";
import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useAnnouncer, useToasts } from "../../lib/notify";
import { useSettings } from "../../settings/store";
import { WINDOW_FULLSCREEN_KEYS } from "../../visuals/fullscreen";
import { Kbd } from "../ui/Controls";
import { Dialog } from "../ui/Dialog";
import { useTopDialog } from "../ui/openDialogs";
import { keyLabel, MOD_KEY } from "../ui/tips";

export function Toasts() {
	const toasts = useToasts((s) => s.toasts);
	const dismiss = useToasts((s) => s.dismiss);
	const hold = useToasts((s) => s.hold);
	// While a dialog is open the toasts show inside it: anywhere else they would be under it, and
	// inert, so neither seen nor read out ("Copied" in the developer log, say).
	const dialog = useTopDialog();
	const stackRef = useRef<HTMLDivElement>(null);
	const focusInside = () => Boolean(stackRef.current?.contains(document.activeElement));
	// A toast removed under the pointer sends no pointerleave: let go unless focus is still in
	// one. Moving over a toast takes hold again.
	useEffect(() => {
		hold(focusInside());
	}, [toasts.length, hold]);
	// Toasts sit over the top bar's buttons. Esc clears them without moving focus, so a control
	// they cover can always be seen (WCAG 2.4.11), unless Esc is closing a menu or dialog.
	useEffect(() => {
		if (!toasts.length) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Escape" || e.defaultPrevented || document.querySelector('dialog[open], [role="dialog"], [role="menu"]')) return;
			if (focusInside()) document.getElementById("main")?.focus({ preventScroll: true });
			for (const t of useToasts.getState().toasts) dismiss(t.id);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [toasts.length, dismiss]);

	/** Close a toast from its own button; keyboard focus goes to the next toast, or the page (or dialog). */
	const close = (id: number) => {
		if (stackRef.current?.querySelector(`[data-toast="${id}"]`)?.contains(document.activeElement)) {
			const next = toasts.find((x) => x.id !== id);
			const target = next ? stackRef.current.querySelector<HTMLElement>(`[data-toast="${next.id}"] button`) : null;
			const back = dialog ? dialog.querySelector<HTMLElement>("button, [href], input, select, textarea") : document.getElementById("main");
			(target ?? back)?.focus({ preventScroll: true });
		}
		dismiss(id);
	};

	const stack = (
		// One polite live region for the stack. The toasts inside carry no live role of their own:
		// nested live regions get a toast (an error especially) read out twice.
		<div
			ref={stackRef}
			aria-live="polite"
			aria-relevant="additions"
			onPointerLeave={() => hold(focusInside())}
			onFocus={() => hold(true)}
			onBlur={(e) => {
				if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hold(e.currentTarget.matches(":hover"));
			}}
			className="pointer-events-none fixed top-4 right-4 left-4 z-[80] flex flex-col items-center gap-2 sm:left-auto sm:items-end"
		>
			<AnimatePresence initial={false}>
				{toasts.map((t) => (
					<m.div
						key={t.id}
						data-toast={t.id}
						onPointerMove={() => hold(true)}
						initial={{ opacity: 0, y: -12, scale: 0.97 }}
						animate={{ opacity: 1, y: 0, scale: 1 }}
						exit={{ opacity: 0, scale: 0.95 }}
						transition={{ duration: 0.2 }}
						className="pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-xl border border-line-strong bg-surface-2 p-3.5 shadow-pop"
					>
						{/* The icon and the close button sit centred on the title's line (20 px high). */}
						<span aria-hidden className="shrink-0">
							{t.tone === "success" ? (
								<CircleCheck className="size-5 text-accent-text" />
							) : t.tone === "error" ? (
								<CircleAlert className="size-5 text-danger" />
							) : (
								<Info className="size-5 text-muted" />
							)}
						</span>
						{/* Toasts quote names from Spotify, which can be one long word. */}
						<div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
							<p className="text-sm font-semibold text-fg">
								{t.tone === "error" ? <span className="sr-only">Error: </span> : null}
								{t.title}
							</p>
							{t.description ? <p className="mt-0.5 text-sm text-muted">{t.description}</p> : null}
							{t.action ? (
								<button
									type="button"
									onClick={() => {
										t.action?.run();
										close(t.id);
									}}
									className="mt-1.5 inline-flex min-h-6 items-center text-sm font-bold text-accent-text hover:underline"
								>
									{t.action.label}
								</button>
							) : null}
						</div>
						{/* In a dialog, Esc closes the dialog instead. */}
						<button type="button" aria-label="Dismiss notification" data-tip="Dismiss" aria-keyshortcuts={dialog ? undefined : "Escape"} onClick={() => close(t.id)} className="-my-1 -mr-1 grid size-7 shrink-0 place-items-center rounded-full text-muted hover:bg-surface-3 hover:text-fg">
							<X aria-hidden className="size-4" />
						</button>
					</m.div>
				))}
			</AnimatePresence>
		</div>
	);
	return dialog ? createPortal(stack, dialog) : stack;
}

export function LiveAnnouncer() {
	const message = useAnnouncer((s) => s.message);
	return (
		<div aria-live="polite" aria-atomic="true" className="sr-only">
			{message}
		</div>
	);
}

/**
 * `keys`: what to press (entries with a space are words between the keys). `withoutSingle`: what
 * still works while single-key shortcuts are off; `null` for nothing, left out when all of it does.
 */
/** Ctrl, or on a Mac ⌘, which the handlers take there too. */
const MOD = keyLabel(MOD_KEY);

const SHORTCUTS: { keys: string[]; what: string; withoutSingle?: string[] | null }[] = [
	{ keys: ["Space"], what: "Play / pause", withoutSingle: null },
	{ keys: ["Shift", "→"], what: "Next track" },
	{ keys: ["Shift", "←"], what: "Previous track" },
	{ keys: ["S"], what: "Toggle shuffle", withoutSingle: null },
	{ keys: ["R"], what: "Cycle repeat", withoutSingle: null },
	{ keys: ["L"], what: "Show or hide lyrics", withoutSingle: null },
	{ keys: ["F"], what: "Full-screen player (C / L / B: cover, lyrics, both)", withoutSingle: null },
	{ keys: WINDOW_FULLSCREEN_KEYS.split("+").map(keyLabel), what: "Full-screen window (desktop app)" },
	{ keys: ["["], what: "Collapse or expand the sidebar", withoutSingle: null },
	{ keys: [MOD, "+ / −"], what: `Bigger or smaller interface (desktop app; ${MOD} 0 resets)` },
	// One row with both keys: two rows both called "Search" read like a mistake.
	{ keys: ["/", " or ", MOD, "K"], what: "Search", withoutSingle: [MOD, "K"] },
	{ keys: ["G", "then O / T / R / I / L / S"], what: "Go to Overview, Top, Recent, Insights, Library, Settings", withoutSingle: null },
	{ keys: ["?"], what: "Show this list", withoutSingle: null },
];

export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
	const singleKeys = useSettings((s) => s.singleKeyShortcuts);
	return (
		<Dialog
			open={open}
			onClose={onClose}
			title="Keyboard shortcuts"
			description={
				singleKeys
					? "Shortcuts work anywhere except while typing. Single-key ones can be turned off in Settings, under Keyboard."
					: `Single-key shortcuts are turned off (Settings, Keyboard). Those with Shift, ${MOD} or Esc still work.`
			}
		>
			<dl className="divide-y divide-line">
				{SHORTCUTS.map(({ keys: all, what, withoutSingle }) => {
					// While single-key shortcuts are off, the list shows what still works: keys that do
					// nothing would read as a promise (tooltips and aria-keyshortcuts leave them out too).
					const keys = singleKeys || withoutSingle === undefined ? all : withoutSingle;
					return (
						<div key={what} className="flex items-center justify-between gap-4 py-2.5">
							<dt className="text-sm text-muted">{what}</dt>
							<dd className="flex shrink-0 items-center gap-1">
								{keys ? keys.map((k) => (k.includes(" ") ? <span key={k} className="text-xs text-subtle">{k}</span> : <Kbd key={k}>{k}</Kbd>)) : <span className="text-xs text-subtle">Off</span>}
							</dd>
						</div>
					);
				})}
			</dl>
		</Dialog>
	);
}
