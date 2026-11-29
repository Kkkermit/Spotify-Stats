import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import { ButtonLink } from "../ui/Button";

/** A card that explains what an imported history adds, with a link to the import page. */
export function ImportPrompt({ icon, buttonIcon, className, children }: { icon: ReactNode; buttonIcon?: ReactNode; className?: string; children: ReactNode }) {
	return (
		<div className={cn("card flex flex-col items-start gap-4 p-5 sm:flex-row sm:items-center", className)}>
			<span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text [&_svg]:size-5">
				{icon}
			</span>
			<p className="flex-1 text-sm leading-relaxed text-muted">{children}</p>
			<ButtonLink to="/import" size="sm" icon={buttonIcon}>
				Import history
			</ButtonLink>
		</div>
	);
}
