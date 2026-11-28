import { AnimatePresence, m } from "framer-motion";
import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { pickImage } from "../../lib/images";
import { useAnnouncer, useToasts } from "../../lib/notify";
import { usePlayer } from "../../player/store";
import { useSettings } from "../../settings/store";
import { Kbd } from "../ui/Controls";
import { Dialog } from "../ui/Dialog";

/** Soft glow from the current artwork behind the (transparent) app background. */
export function AmbientBackdrop() {
	const transparency = useSettings((s) => s.transparency);
	const ambient = useSettings((s) => s.ambient);
	const perf = useSettings((s) => s.performance);
	const art = usePlayer((s) => pickImage(s.state?.item?.album.images, 64));
	if (!transparency || !ambient || perf) return null;
	return (
		<div aria-hidden className="ambient-layer pointer-events-none fixed inset-0 -z-10 overflow-hidden">
			<div
				className="absolute inset-0"
				style={{
					background:
						"radial-gradient(60% 50% at 15% 10%, rgb(126 217 87 / 0.28), transparent 70%), radial-gradient(50% 45% at 85% 85%, rgb(52 211 153 / 0.2), transparent 70%), var(--bg)",
				}}
			/>
			<AnimatePresence>
				{art ? (
					<m.img
						key={art}
						src={art}
						alt=""
						initial={{ opacity: 0 }}
						animate={{ opacity: 0.55 }}
						exit={{ opacity: 0 }}
						transition={{ duration: 1.2 }}
						className="absolute inset-0 size-full scale-125 object-cover blur-[60px] saturate-150"
					/>
				) : null}
			</AnimatePresence>
		</div>
	);
}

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
	[["/"], "Search"],
	[["Ctrl", "K"], "Search"],
	[["G", "then O / T / R / I / L"], "Go to Overview, Top, Recent, Insights, Library"],
	[["?"], "Show this list"],
];

export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
	return (
		<Dialog open={open} onClose={onClose} title="Keyboard shortcuts" description="Shortcuts work anywhere except while typing.">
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
