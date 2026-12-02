import { X } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { IconButton } from "./Button";
import { dialogOpened } from "./openDialogs";

/**
 * A dialog's buttons, at its end, the main action last. They wrap onto another line rather than
 * run out of a narrow dialog (two buttons don't fit side by side on a 320 px phone). 24 px below
 * the dialog's content, or below its title and description when there is nothing else.
 */
export function DialogActions({ children }: { children: ReactNode }) {
	return <div className="mt-6 flex flex-wrap justify-end gap-2 [*:first-child+&]:mt-2">{children}</div>;
}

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
	/** The last press began on the backdrop (outside the box), not inside it. */
	const pressedBackdrop = useRef(false);
	const titleId = useId();
	useEffect(() => {
		const el = ref.current;
		if (!el) return;
		if (open && !el.open) {
			el.showModal();
			// Opening focuses the dialog's first control, its Close button. React's autoFocus can't
			// help: it runs before the dialog opens, while nothing in it can take focus. A control
			// marked data-autofocus (a name field) takes focus instead.
			el.querySelector<HTMLElement>("[data-autofocus]")?.focus();
		}
		if (!open && el.open) el.close();
	}, [open]);
	// Listed as open (openDialogs.ts) until it closes or unmounts.
	useEffect(() => (open && ref.current ? dialogOpened(ref.current) : undefined), [open]);

	return (
		<dialog
			ref={ref}
			// The browser reports a close a moment later. If the dialog was opened again in the
			// meantime (quick close and reopen), that late report must not close it again.
			onClose={() => {
				if (!ref.current?.open) onClose();
			}}
			onPointerDown={(e) => {
				pressedBackdrop.current = e.target === ref.current;
			}}
			// A click on the backdrop closes, but only when the press began there too: selecting
			// text in a field by dragging past the box's edge ends with a click on the dialog itself,
			// and must not throw away what was typed.
			onClick={(e) => {
				const outside = e.target === ref.current && pressedBackdrop.current;
				pressedBackdrop.current = false;
				if (outside) onClose();
			}}
			aria-labelledby={titleId}
			className={cn(
				"m-auto w-[min(32rem,calc(100vw-2rem))] animate-pop rounded-2xl border border-line-strong bg-surface p-0 text-fg shadow-pop backdrop:bg-black/60 backdrop:backdrop-blur-sm",
				className,
			)}
		>
			{open ? (
				// Its header is the first child: DialogActions sits closer to it than to body content.
				<div className="p-6">
					<div className="mb-4 flex items-start justify-between gap-4">
						{header ? (
							<div className="min-w-0 flex-1">{header(titleId)}</div>
						) : (
							<div className="min-w-0 flex-1">
								<h2 id={titleId} className="text-xl font-bold [overflow-wrap:anywhere]">
									{title}
								</h2>
								{description ? <p className="mt-1 text-sm text-muted [overflow-wrap:anywhere]">{description}</p> : null}
							</div>
						)}
						{/* Never squeezed by a long title or description: it stays a round 32 px target. */}
						<IconButton label="Close" size="sm" onClick={onClose} aria-keyshortcuts="Escape" className="shrink-0">
							<X aria-hidden className="size-4" />
						</IconButton>
					</div>
					{children}
				</div>
			) : null}
		</dialog>
	);
}
