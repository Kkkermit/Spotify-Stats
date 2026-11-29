import { ExternalLink } from "lucide-react";
import { Logo } from "../components/brand/Logo";

/**
 * Shown instead of the app inside another page's frame (see main.tsx): nothing of the account
 * loads, and the only thing to click opens Statsify in a tab of its own.
 */
export function Framed() {
	return (
		<main id="main" className="grid min-h-dvh place-items-center px-6">
			<div className="flex max-w-md flex-col items-center gap-4 text-center">
				<Logo className="size-14" title={null} />
				<h1 className="text-2xl font-extrabold tracking-tight">Statsify only runs in its own tab</h1>
				<p className="leading-relaxed text-muted">
					Another page tried to show Statsify inside it. To keep your Spotify account safe, open it on its own.
				</p>
				<a
					href={window.location.href}
					target="_blank"
					rel="noopener noreferrer"
					className="inline-flex h-11 items-center gap-2 rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink hover:bg-accent-hover"
				>
					<ExternalLink aria-hidden className="size-4" /> Open Statsify
				</a>
			</div>
		</main>
	);
}
