import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Logo } from "../components/brand/Logo";
import { Spinner } from "../components/ui/Feedback";
import { useDocumentTitle } from "../lib/hooks";
import { completeLogin } from "../spotify/auth";

// The authorisation code is single-use; guard against React StrictMode's double effect.
let handledUrl: string | null = null;
let inflight: Promise<void> | null = null;

/** Browser build only: Spotify redirects here after the user approves access. */
export default function Callback() {
	useDocumentTitle("Signing in");
	const navigate = useNavigate();
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		const url = window.location.href;
		if (handledUrl !== url) {
			handledUrl = url;
			inflight = completeLogin(url);
		}
		let active = true;
		inflight
			?.then(() => active && navigate("/", { replace: true }))
			.catch((err: unknown) => active && setError(err instanceof Error ? err.message : String(err)));
		return () => {
			active = false;
		};
	}, [navigate]);

	return (
		<main id="main" className="grid min-h-dvh place-items-center px-6">
			<div className="flex max-w-md flex-col items-center gap-5 text-center">
				<Logo animated={!error} className="size-20" />
				{error ? (
					<>
						<h1 className="text-2xl font-bold">Sign-in didn't finish</h1>
						<p role="alert" className="text-muted">
							{error}
						</p>
						<div className="flex gap-3">
							<Link to="/" className="rounded-full bg-accent px-5 py-2.5 font-semibold text-accent-ink hover:bg-accent-hover">
								Back to start
							</Link>
							<Link to="/setup" className="rounded-full border border-line-strong px-5 py-2.5 font-semibold hover:bg-surface-2">
								Check setup
							</Link>
						</div>
					</>
				) : (
					<>
						<h1 className="text-2xl font-bold">Signing you in…</h1>
						<Spinner label="Completing sign-in" />
					</>
				)}
			</div>
		</main>
	);
}
