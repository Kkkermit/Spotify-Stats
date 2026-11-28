import { Check, Copy, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { cancelLogin, useAuth } from "../../spotify/auth";
import { cn } from "../../lib/cn";
import { Button } from "../ui/Button";

/** Desktop sign-in in progress: what to do next, with a copy-link fallback. */
export function SigningIn({ className }: { className?: string }) {
	const manualUrl = useAuth((s) => s.manualUrl);
	const [copied, setCopied] = useState(false);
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
					<button
						type="button"
						onClick={() =>
							void navigator.clipboard?.writeText(manualUrl).then(() => {
								setCopied(true);
								window.setTimeout(() => setCopied(false), 1500);
							})
						}
						className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-fg hover:bg-surface-3"
					>
						{copied ? <Check aria-hidden className="size-4 text-accent-text" /> : <Copy aria-hidden className="size-4" />}
						{copied ? "Copied" : "Copy link"}
					</button>
				</div>
			) : null}
			<Button variant="ghost" size="sm" className="mt-3" onClick={cancelLogin}>
				Cancel
			</Button>
		</div>
	);
}
