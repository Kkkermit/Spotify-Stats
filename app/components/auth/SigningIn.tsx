import { LoaderCircle } from "lucide-react";
import { useEffect, useRef } from "react";
import { useNavigate } from "react-router";
import { cn } from "../../lib/cn";
import { maskClientId } from "../../lib/env";
import { cancelLogin, clientId, useAuth } from "../../spotify/auth";
import { Button } from "../ui/Button";
import { CopyButton } from "../ui/CopyButton";

/**
 * Desktop sign-in in progress: what to do next, with a copy-link fallback. A wrong Client ID or
 * Redirect URI makes Spotify show its own error page and never call back, so the app would wait
 * five minutes: "Wrong Client ID?" stops waiting and goes to the set-up screen at once.
 */
export function SigningIn({ className, onChangeClientId }: { className?: string; onChangeClientId?: () => void }) {
	const manualUrl = useAuth((s) => s.manualUrl);
	const navigate = useNavigate();
	const id = clientId();
	const changeClientId = () => {
		cancelLogin();
		if (onChangeClientId) onChangeClientId();
		else navigate("/setup", { state: { editClientId: true } });
	};
	// It takes the place of the button that started the sign-in, and with it the keyboard focus:
	// focus lands here instead of falling back to the top of the page, which also brings Cancel
	// and Wrong Client ID? into view below the fold.
	const ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const active = document.activeElement;
		if (!active || active === document.body) ref.current?.focus();
	}, []);
	return (
		<div ref={ref} tabIndex={-1} role="status" className={cn("card w-full max-w-lg scroll-my-6 p-5 text-left", className)}>
			<p className="flex items-center gap-2 font-bold">
				<LoaderCircle aria-hidden className="size-5 shrink-0 animate-spin text-accent-text" />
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
			<p className="mt-2 text-sm text-muted">
				Spotify shows “INVALID_CLIENT” instead? The Client ID{id ? <> (<code className="text-fg">{maskClientId(id)}</code>)</> : null} or the Redirect URI doesn't match your Spotify app.
			</p>
			<div className="mt-3 flex flex-wrap gap-2">
				<Button variant="outline" size="sm" onClick={changeClientId}>
					Wrong Client ID?
				</Button>
				<Button variant="ghost" size="sm" onClick={cancelLogin}>
					Cancel
				</Button>
			</div>
		</div>
	);
}
