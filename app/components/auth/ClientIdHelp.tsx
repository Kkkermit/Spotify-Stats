import { KeyRound, RotateCcw, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { cn } from "../../lib/cn";
import { DESKTOP_REDIRECT_URI, envClientId, IS_DESKTOP, maskClientId, webRedirectUri } from "../../lib/env";
import { prefetchOnIntent } from "../../routes";
import { useSettings } from "../../settings/store";
import { forgetAbandonedSignIn, hasAbandonedSignIn, useAuth } from "../../spotify/auth";
import { Button, IconButton } from "../ui/Button";
import { Notice } from "../ui/Feedback";

/** Where to go to fix the Client ID: the set-up screen, with its field focused and selected. */
const EDIT_CLIENT_ID = { pathname: "/setup", state: { editClientId: true } } as const;

/**
 * The Client ID sign-in will use, shortened, with a way to change it. Signed-out people can't
 * reach Settings, so this is how someone who pasted the wrong one gets back to fix it.
 */
export function ClientIdInUse({ className }: { className?: string }) {
	const saved = useSettings((s) => s.clientId.trim());
	const id = saved || envClientId();
	if (!id) return null;
	return (
		<p className={cn("flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-sm text-muted", className)}>
			<KeyRound aria-hidden className="size-4 text-subtle" />
			<span>
				{saved ? "Client ID" : "This build's Client ID"} <code className="font-mono text-fg">{maskClientId(id)}</code>
			</span>
			<Link
				to={EDIT_CLIENT_ID.pathname}
				state={EDIT_CLIENT_ID.state}
				{...prefetchOnIntent(EDIT_CLIENT_ID.pathname)}
				aria-label="Change Client ID"
				className="inline-flex min-h-6 items-center font-semibold text-accent-text underline underline-offset-2 hover:no-underline"
			>
				Change
			</Link>
		</p>
	);
}

function RedirectHint() {
	return (
		<p className="mt-1 text-muted">
			A wrong Client ID makes Spotify answer “INVALID_CLIENT: Invalid client”. “Invalid redirect URI” means your Spotify app's Redirect URIs need{" "}
			<code className="text-fg [overflow-wrap:anywhere]">{IS_DESKTOP ? DESKTOP_REDIRECT_URI : webRedirectUri()}</code>, exactly.
		</p>
	);
}

/**
 * Why the last sign-in didn't work, next to the sign-in buttons: a failed sign-in offers to check
 * the Client ID as well as to try again. A browser sign-in that went to Spotify and never came back
 * (Spotify shows a wrong Client ID on its own page) gets the same help.
 */
export function SignInProblem({ onRetry, onCheckClientId, className }: { onRetry: () => void; onCheckClientId?: () => void; className?: string }) {
	const error = useAuth((s) => s.error);
	const signInFailed = useAuth((s) => s.signInFailed);
	const signingIn = useAuth((s) => s.status === "signing-in");
	const navigate = useNavigate();
	const [abandoned, setAbandoned] = useState(hasAbandonedSignIn);
	useEffect(() => {
		// Back from Spotify's error page, the browser may restore this page as it was left.
		const check = () => setAbandoned(hasAbandonedSignIn());
		window.addEventListener("pageshow", check);
		return () => window.removeEventListener("pageshow", check);
	}, []);

	const actions = (
		<div className="mt-3 flex flex-wrap gap-2">
			<Button
				size="sm"
				variant="outline"
				icon={<KeyRound aria-hidden className="size-4" />}
				onClick={onCheckClientId ?? (() => navigate(EDIT_CLIENT_ID.pathname, { state: EDIT_CLIENT_ID.state }))}
			>
				Check your Client ID
			</Button>
			<Button size="sm" variant="ghost" icon={<RotateCcw aria-hidden className="size-4" />} onClick={onRetry}>
				Try again
			</Button>
		</div>
	);

	if (signingIn) return null;
	if (error) {
		return (
			<div role="alert" className={cn("w-full max-w-lg", className)}>
				<Notice tone="warning" className="text-left">
					<p>{error}</p>
					{signInFailed ? (
						<>
							<RedirectHint />
							{actions}
						</>
					) : null}
				</Notice>
			</div>
		);
	}
	if (!abandoned) return null;
	return (
		<div role="status" className={cn("w-full max-w-lg", className)}>
			<Notice className="relative pr-12 text-left">
				<p className="font-semibold text-fg">Sign-in didn't finish</p>
				<RedirectHint />
				{actions}
				{/* `!absolute`: cn() doesn't merge, and the button's own `relative` would win. */}
				<IconButton
					label="Dismiss"
					size="sm"
					className="!absolute top-2 right-2"
					onClick={() => {
						forgetAbandonedSignIn();
						setAbandoned(false);
					}}
				>
					<X aria-hidden className="size-4" />
				</IconButton>
			</Notice>
		</div>
	);
}
