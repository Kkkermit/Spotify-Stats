import { AnimatePresence, m } from "framer-motion";
import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { useAnnouncer, useToasts } from "../../lib/notify";
import { useSettings } from "../../settings/store";
import { Kbd } from "../ui/Controls";
import { Dialog } from "../ui/Dialog";

export function Toasts() {
	const toasts = useToasts((s) => s.toasts);
	const dismiss = useToasts((s) => s.dismiss);
	return (
		<div aria-live="polite" aria-relevant="additions" className="pointer-events-none fixed top-4 right-4 left-4 z-[80] flex flex-col items-center gap-2 sm:left-auto sm:items-end">
			<AnimatePresence initial={false}>
				{toasts.map((t) => (
					<m.div
						key={t.id}
						initial={{ opacity: 0, y: -12, scale: 0.97 }}
						animate={{ opacity: 1, y: 0, scale: 1 }}
						exit={{ opacity: 0, scale: 0.95 }}
						transition={{ duration: 0.2 }}
						role={t.tone === "error" ? "alert" : "status"}
						className="pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-xl border border-line-strong bg-surface-2 p-3.5 shadow-pop"
					>
						<span aria-hidden className="mt-0.5 shrink-0">
							{t.tone === "success" ? (
								<CircleCheck className="size-5 text-accent-text" />
							) : t.tone === "error" ? (
								<CircleAlert className="size-5 text-danger" />
							) : (
								<Info className="size-5 text-muted" />
							)}
						</span>
						<div className="min-w-0 flex-1">
							<p className="text-sm font-semibold text-fg">{t.title}</p>
							{t.description ? <p className="mt-0.5 text-sm text-muted">{t.description}</p> : null}
							{t.action ? (
								<button
									type="button"
									onClick={() => {
										t.action?.run();
										dismiss(t.id);
									}}
									className="mt-2 text-sm font-bold text-accent-text hover:underline"
								>
									{t.action.label}
								</button>
							) : null}
						</div>
						<button type="button" aria-label="Dismiss notification" onClick={() => dismiss(t.id)} className="grid size-7 shrink-0 place-items-center rounded-full text-muted hover:bg-surface-3 hover:text-fg">
							<X aria-hidden className="size-4" />
						</button>
					</m.div>
				))}
			</AnimatePresence>
		</div>
	);
}

export function LiveAnnouncer() {
	const message = useAnnouncer((s) => s.message);
	return (
		<div aria-live="polite" aria-atomic="true" className="sr-only">
			{message}
		</div>
	);
}

const SHORTCUTS: [string[], string][] = [
	[["Space"], "Play / pause"],
	[["Shift", "→"], "Next track"],
	[["Shift", "←"], "Previous track"],
	[["S"], "Toggle shuffle"],
	[["R"], "Cycle repeat"],
	[["L"], "Show or hide lyrics"],
	[["F"], "Full-screen player (C / L / B: cover, lyrics, both)"],
	[["F11"], "Full-screen window (desktop app)"],
	[["["], "Collapse or expand the sidebar"],
	[["Ctrl", "+ / −"], "Bigger or smaller interface (desktop app; Ctrl 0 resets)"],
	// One row with both keys: two rows both called "Search" read like a mistake.
	[["/", " or ", "Ctrl", "K"], "Search"],
	[["G", "then O / T / R / I / L"], "Go to Overview, Top, Recent, Insights, Library"],
	[["?"], "Show this list"],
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
					: "Single-key shortcuts are turned off (Settings, Keyboard). Those with Shift, Ctrl or Esc still work."
			}
		>
			<dl className="divide-y divide-line">
				{SHORTCUTS.map(([keys, what]) => (
					<div key={what + keys.join()} className="flex items-center justify-between gap-4 py-2.5">
						<dt className="text-sm text-muted">{what}</dt>
						<dd className="flex shrink-0 items-center gap-1">
							{keys.map((k) => (k.includes(" ") ? <span key={k} className="text-xs text-subtle">{k}</span> : <Kbd key={k}>{k}</Kbd>))}
						</dd>
					</div>
				))}
			</dl>
		</Dialog>
	);
}
