import { LoaderCircle } from "lucide-react";
import { cn } from "../../lib/cn";
import { cancelLogin, useAuth } from "../../spotify/auth";
import { Button } from "../ui/Button";
import { CopyButton } from "../ui/CopyButton";

/** Desktop sign-in in progress: what to do next, with a copy-link fallback. */
export function SigningIn({ className }: { className?: string }) {
	const manualUrl = useAuth((s) => s.manualUrl);
	return (
		<div role="status" className={cn("card w-full max-w-lg p-5 text-left", className)}>
			<p className="flex items-center gap-2 font-bold">
				<LoaderCircle aria-hidden className="size-5 animate-spin text-accent-text" />
				Finish signing in with Spotify in your browser
			</p>
			<p className="mt-2 text-sm text-muted">
				{manualUrl
					? "Your browser didn't open automatically. Copy this link into your browser to continue:"
					: "Approve access in the browser tab that just opened, then come back here."}
			</p>
			{manualUrl ? (
				<div className="mt-3 flex items-center gap-2 rounded-xl border border-line bg-surface-2 py-1.5 pr-1.5 pl-3">
					<code className="min-w-0 flex-1 truncate text-xs text-muted">{manualUrl}</code>
					<CopyButton value={manualUrl} label="Copy link" className="shrink-0 text-fg" />
				</div>
			) : null}
			<Button variant="ghost" size="sm" className="mt-3" onClick={cancelLogin}>
				Cancel
			</Button>
		</div>
	);
}
