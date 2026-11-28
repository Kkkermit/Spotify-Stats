import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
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
}: {
	open: boolean;
	onClose: () => void;
	title: string;
	description?: string;
	children: ReactNode;
	className?: string;
}) {
	const ref = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		const el = ref.current;
		if (!el) return;
		if (open && !el.open) el.showModal();
		if (!open && el.open) el.close();
	}, [open]);

	return (
		<dialog
			ref={ref}
			onClose={onClose}
			onClick={(e) => {
				if (e.target === ref.current) onClose();
			}}
			aria-labelledby="dialog-title"
			className={cn(
				"m-auto w-[min(32rem,calc(100vw-2rem))] animate-pop rounded-2xl border border-line-strong bg-surface p-0 text-fg shadow-pop backdrop:bg-black/60 backdrop:backdrop-blur-sm",
				className,
			)}
		>
			{open ? (
				<div className="p-6">
					<div className="mb-4 flex items-start justify-between gap-4">
						<div>
							<h2 id="dialog-title" className="text-xl font-bold">
								{title}
							</h2>
							{description ? <p className="mt-1 text-sm text-muted">{description}</p> : null}
						</div>
						<IconButton label="Close" size="sm" onClick={onClose}>
							<X aria-hidden className="size-4" />
						</IconButton>
					</div>
					{children}
				</div>
			) : null}
		</dialog>
	);
}
