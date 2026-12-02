import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { Logo } from "../components/brand/Logo";
import { ButtonLink } from "../components/ui/Button";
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
						<div className="flex flex-wrap justify-center gap-3">
							<ButtonLink to="/">Back to start</ButtonLink>
							<ButtonLink to="/setup" state={{ editClientId: true }} variant="outline">
								Check your Client ID
							</ButtonLink>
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
