import { X } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { IconButton } from "./Button";

/**
 * Native <dialog>: focus trapping, Esc to close and inert background come from the browser.
 */
export function Dialog({
	open,
	onClose,
	title,
	description,
	children,
	className,
	header,
}: {
	open: boolean;
	onClose: () => void;
	title: string;
	description?: string;
	children: ReactNode;
	className?: string;
	/** Replaces the plain title row (it must still contain an element with `id={titleId}` via the render prop). */
	header?: (titleId: string) => ReactNode;
}) {
	const ref = useRef<HTMLDialogElement>(null);
	const titleId = useId();
	useEffect(() => {
		const el = ref.current;
		if (!el) return;
		if (open && !el.open) el.showModal();
		if (!open && el.open) el.close();
	}, [open]);

	return (
		<dialog
			ref={ref}
			// The browser reports a close a moment later. If the dialog was opened again in the
			// meantime (quick close and reopen), that late report must not close it again.
			onClose={() => {
				if (!ref.current?.open) onClose();
			}}
			onClick={(e) => {
				if (e.target === ref.current) onClose();
			}}
			aria-labelledby={titleId}
			className={cn(
				"m-auto w-[min(32rem,calc(100vw-2rem))] animate-pop rounded-2xl border border-line-strong bg-surface p-0 text-fg shadow-pop backdrop:bg-black/60 backdrop:backdrop-blur-sm",
				className,
			)}
		>
			{open ? (
				<div className="p-6">
					<div className="mb-4 flex items-start justify-between gap-4">
						{header ? (
							<div className="min-w-0 flex-1">{header(titleId)}</div>
						) : (
							<div>
								<h2 id={titleId} className="text-xl font-bold">
									{title}
								</h2>
								{description ? <p className="mt-1 text-sm text-muted">{description}</p> : null}
							</div>
						)}
						<IconButton label="Close" size="sm" onClick={onClose} aria-keyshortcuts="Escape">
							<X aria-hidden className="size-4" />
						</IconButton>
					</div>
					{children}
				</div>
			) : null}
		</dialog>
	);
}
