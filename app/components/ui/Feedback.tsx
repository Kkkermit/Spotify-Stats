import { Bug, CircleAlert, LoaderCircle, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import { openDevlog } from "../../lib/devlog";
import { errorMessage } from "../../lib/errors";
import { Button } from "./Button";

export function Spinner({ label = "Loading" }: { label?: string }) {
	return (
		<span role="status" className="inline-flex items-center gap-2 text-muted">
			<LoaderCircle aria-hidden className="size-5 animate-spin" />
			<span className="sr-only">{label}</span>
		</span>
	);
}

export function Skeleton({ className }: { className?: string }) {
	return <span aria-hidden className={cn("skeleton block", className)} />;
}

export function SkeletonRows({ rows = 6 }: { rows?: number }) {
	return (
		<div role="status" aria-label="Loading" className="space-y-2">
			{Array.from({ length: rows }, (_, i) => (
				<div key={i} className="flex items-center gap-4 rounded-xl px-3 py-2">
					<Skeleton className="size-12 shrink-0 rounded-lg" />
					<div className="flex-1 space-y-2">
						<Skeleton className="h-3.5 w-2/5" />
						<Skeleton className="h-3 w-1/4" />
					</div>
				</div>
			))}
		</div>
	);
}

/** Placeholder cards laid out exactly like `CardGrid` (same columns and gaps), so nothing jumps when the cards arrive. */
export function SkeletonGrid({ count = 10, round }: { count?: number; round?: boolean }) {
	return (
		<div role="status" aria-label="Loading" className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2 sm:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] sm:gap-3">
			{Array.from({ length: count }, (_, i) => (
				<div key={i} className="space-y-3 p-3">
					<Skeleton className={cn("aspect-square w-full", round ? "rounded-full" : "rounded-xl")} />
					<Skeleton className="h-3.5 w-3/4" />
					<Skeleton className="h-3 w-1/2" />
				</div>
			))}
		</div>
	);
}

export function EmptyState({
	icon,
	title,
	children,
	action,
	className,
}: {
	icon?: ReactNode;
	title: string;
	children?: ReactNode;
	action?: ReactNode;
	className?: string;
}) {
	return (
		<div className={cn("flex flex-col items-center justify-center gap-3 px-6 py-14 text-center", className)}>
			{icon ? (
				<div aria-hidden className="mb-1 grid size-14 place-items-center rounded-2xl bg-surface-2 text-accent-text [&_svg]:size-7">
					{icon}
				</div>
			) : null}
			<h3 className="text-lg font-bold text-fg">{title}</h3>
			{children ? <div className="max-w-md text-sm leading-relaxed text-muted">{children}</div> : null}
			{action ? <div className="mt-3">{action}</div> : null}
		</div>
	);
}

export function ErrorState({
	error,
	onRetry,
	pageHeading,
}: {
	error: unknown;
	onRetry?: () => void;
	/** The error is all the page shows: its title is the page's h1 (and takes focus on navigation). */
	pageHeading?: boolean;
}) {
	const { title, detail } = errorMessage(error);
	return (
		<div role="alert" className="flex flex-col items-center gap-3 px-6 py-12 text-center">
			<div aria-hidden className="grid size-12 place-items-center rounded-2xl bg-danger/10 text-danger">
				<CircleAlert className="size-6" />
			</div>
			{pageHeading ? (
				<h1 tabIndex={-1} data-page-heading className="text-lg font-bold outline-none">
					{title}
				</h1>
			) : (
				<h3 className="text-lg font-bold">{title}</h3>
			)}
			<p className="max-w-md text-sm leading-relaxed text-muted">{detail}</p>
			<div className="flex flex-wrap justify-center gap-2">
				{onRetry ? (
					<Button variant="outline" size="sm" icon={<RefreshCw aria-hidden className="size-4" />} onClick={onRetry}>
						Try again
					</Button>
				) : null}
				<Button variant="ghost" size="sm" icon={<Bug aria-hidden className="size-4" />} onClick={() => openDevlog("errors")}>
					Details
				</Button>
			</div>
		</div>
	);
}

export function Notice({
	children,
	tone = "info",
	icon,
	className,
}: {
	children: ReactNode;
	tone?: "info" | "warning";
	icon?: ReactNode;
	className?: string;
}) {
	return (
		<div
			className={cn(
				"flex items-start gap-3 rounded-xl border px-4 py-3 text-sm leading-relaxed",
				tone === "warning" ? "border-warning/30 bg-warning/10 text-fg" : "border-line bg-surface-2 text-muted",
				className,
			)}
		>
			{icon ? <span aria-hidden className={cn("mt-0.5 shrink-0 [&_svg]:size-4", tone === "warning" ? "text-warning" : "text-accent-text")}>{icon}</span> : null}
			<div className="min-w-0 [overflow-wrap:anywhere]">{children}</div>
		</div>
	);
}
