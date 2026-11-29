import { Bug, CircleAlert, House, RotateCcw, WifiOff } from "lucide-react";
import { Component, useEffect, type ErrorInfo, type ReactNode } from "react";
import { devlog, openDevlog } from "../lib/devlog";
import { isRouteErrorResponse, useRouteError } from "react-router";

function isChunkError(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error ?? "");
	return /dynamically imported module|Importing a module script failed|Loading chunk|error loading dynamically/i.test(message);
}

function describe(error: unknown): { title: string; detail: string; chunk: boolean; notFound: boolean } {
	if (isRouteErrorResponse(error) && error.status === 404) {
		return { title: "Page not found", detail: "The link may be broken, or the page may have moved.", chunk: false, notFound: true };
	}
	if (isChunkError(error)) {
		return {
			title: "This page couldn't load",
			detail: "Part of the app couldn't be downloaded. Check your connection, then reload. If the app was just updated, reloading fixes this.",
			chunk: true,
			notFound: false,
		};
	}
	return {
		title: "Something went wrong",
		detail: "This screen hit an unexpected problem. Your data is safe. Reload to try again, or go back to the overview.",
		chunk: false,
		notFound: false,
	};
}

/** Friendly, self-contained error screen (no data fetching, so it can't fail itself). */
export function ErrorView({ error, fullScreen }: { error: unknown; fullScreen?: boolean }) {
	const info = describe(error);
	useEffect(() => {
		if (!info.notFound) devlog.error("page", info.title, error);
	}, [error, info.notFound, info.title]);
	const message = error instanceof Error ? error.message : isRouteErrorResponse(error) ? `${error.status} ${error.statusText}` : String(error ?? "");
	return (
		<div role="alert" className={fullScreen ? "grid min-h-dvh place-items-center bg-canvas px-6 text-fg" : "grid min-h-[60vh] place-items-center px-6"}>
			<div className="flex max-w-md flex-col items-center gap-4 text-center">
				<span aria-hidden className="grid size-14 place-items-center rounded-2xl bg-surface-2 text-accent-text">
					{info.chunk ? <WifiOff className="size-7" /> : <CircleAlert className="size-7" />}
				</span>
				<h1 tabIndex={-1} data-page-heading className="text-2xl font-extrabold tracking-tight outline-none">
					{info.title}
				</h1>
				<p className="leading-relaxed text-muted">{info.detail}</p>
				<div className="mt-2 flex flex-wrap justify-center gap-3">
					{!info.notFound ? (
						<button
							type="button"
							onClick={() => window.location.reload()}
							className="inline-flex h-11 items-center gap-2 rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink hover:bg-accent-hover"
						>
							<RotateCcw aria-hidden className="size-4" /> Reload
						</button>
					) : null}
					<a href="/" className="inline-flex h-11 items-center gap-2 rounded-full border border-line-strong px-5 text-sm font-semibold hover:bg-surface-2">
						<House aria-hidden className="size-4" /> Go to overview
					</a>
					{!info.notFound ? (
						<button
							type="button"
							onClick={() => openDevlog("errors")}
							className="inline-flex h-11 items-center gap-2 rounded-full px-4 text-sm font-semibold text-muted hover:bg-surface-2 hover:text-fg"
						>
							<Bug aria-hidden className="size-4" /> Developer log
						</button>
					) : null}
				</div>
				{message && !info.notFound ? (
					<details className="mt-2 w-full text-left text-xs text-subtle">
						<summary className="cursor-pointer">Technical details</summary>
						<pre className="mt-2 max-h-40 overflow-auto rounded-lg bg-surface-2 p-3 whitespace-pre-wrap [overflow-wrap:anywhere]">{message}</pre>
					</details>
				) : null}
			</div>
		</div>
	);
}

/** Route-level error element: keeps the app shell, replaces just the broken page. */
export function RouteError() {
	return <ErrorView error={useRouteError()} />;
}

/** Full-screen variant for errors outside the app shell. */
export function RootRouteError() {
	return <ErrorView error={useRouteError()} fullScreen />;
}

/** Last-resort boundary around the whole app (errors outside the router). */
export class AppErrorBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
	override state: { error: unknown } = { error: null };

	static getDerivedStateFromError(error: unknown) {
		return { error };
	}

	override componentDidCatch(error: unknown, info: ErrorInfo) {
		console.error("Unhandled UI error", error, info.componentStack);
	}

	override render() {
		if (this.state.error) return <ErrorView error={this.state.error} fullScreen />;
		return this.props.children;
	}
}
