import { ArrowLeft, ExternalLink, KeyRound } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { Logo } from "../components/brand/Logo";
import { TitleBar } from "../components/layout/TitleBar";
import { Button } from "../components/ui/Button";
import { CopyButton } from "../components/ui/CopyButton";
import { Notice } from "../components/ui/Feedback";
import { SignInProblem } from "../components/auth/ClientIdHelp";
import { SigningIn } from "../components/auth/SigningIn";
import { DESKTOP_REDIRECT_URI, envClientId, IS_DESKTOP, isLocalhostOrigin, isValidClientId, maskClientId, SPOTIFY_DASHBOARD_URL, webRedirectUri } from "../lib/env";
import { useDocumentTitle } from "../lib/hooks";
import { toast } from "../lib/notify";
import { openExternal } from "../lib/platform";
import { useSettings } from "../settings/store";
import { beginLogin, useAuth } from "../spotify/auth";

function CopyField({ value, label }: { value: string; label: string }) {
	return (
		<div className="mt-2 flex items-center gap-2 rounded-xl border border-line bg-surface-2 py-1.5 pr-1.5 pl-4">
			<code aria-label={label} className="min-w-0 flex-1 text-sm break-all text-fg">
				{value}
			</code>
			<CopyButton value={value} label="Copy" className="text-muted transition-colors hover:text-fg" />
		</div>
	);
}

/**
 * First-run setup: each user creates their own (free) Spotify developer app and pastes the
 * Client ID. Nothing secret is involved; the ID is stored only on this device. It is also where a
 * wrong Client ID gets fixed: signed-out people can't reach Settings, so the landing page, the
 * sign-in wait and sign-in errors all link here, with the saved ID filled in.
 */
export default function Setup() {
	useDocumentTitle("Set up Spotify access");
	const saved = useSettings((s) => s.clientId);
	const set = useSettings((s) => s.set);
	const status = useAuth((s) => s.status);
	const signingIn = status === "signing-in";
	const navigate = useNavigate();
	const location = useLocation();
	const [value, setValue] = useState(saved);
	const [touched, setTouched] = useState(false);
	const fieldRef = useRef<HTMLInputElement>(null);
	const buildId = envClientId();
	// Empty is fine when the build has a Client ID of its own: sign-in falls back to it.
	const valid = isValidClientId(value) || (!value.trim() && Boolean(buildId));
	const redirectUri = IS_DESKTOP ? DESKTOP_REDIRECT_URI : webRedirectUri();

	/** Ready to type over: a wrong ID is usually replaced with a fresh paste. */
	const editField = () => {
		fieldRef.current?.focus();
		fieldRef.current?.select();
	};
	const editRequested = Boolean((location.state as { editClientId?: unknown } | null)?.editClientId);
	useEffect(() => {
		if (!editRequested) return;
		fieldRef.current?.focus();
		fieldRef.current?.select();
	}, [editRequested]);

	const signIn = () =>
		beginLogin()
			.then(() => navigate("/", { replace: true }))
			.catch(() => undefined);

	const submit = (e: FormEvent) => {
		e.preventDefault();
		setTouched(true);
		if (!valid) {
			// Back to the field: screen readers then read it as invalid, with the message below it.
			fieldRef.current?.focus();
			return;
		}
		set("clientId", value.trim());
		toast("Client ID saved", { tone: "success" });
		void signIn();
	};

	const clear = () => {
		set("clientId", "");
		setValue("");
		setTouched(false);
		toast("Client ID removed", { tone: "success" });
		fieldRef.current?.focus();
	};

	const steps = [
		{
			title: "Create a free Spotify app",
			body: (
				<>
					Open the Spotify Developer Dashboard, sign in with your Spotify account and choose <strong className="text-fg">Create app</strong>. Any name works, for example “My Stats”.
					<div className="mt-3">
						<Button variant="outline" size="sm" icon={<ExternalLink aria-hidden className="size-4" />} onClick={() => void openExternal(SPOTIFY_DASHBOARD_URL)}>
							Open the dashboard
						</Button>
					</div>
				</>
			),
		},
		{
			title: "Add this Redirect URI",
			body: (
				<>
					Paste it exactly into <strong className="text-fg">Redirect URIs</strong>, then tick <strong className="text-fg">Web API</strong> and{" "}
					<strong className="text-fg">Web Playback SDK</strong>.
					<CopyField value={redirectUri} label="Redirect URI" />
					{isLocalhostOrigin() ? (
						<Notice tone="warning" className="mt-3">
							Spotify doesn't accept “localhost”. Open this app at http://127.0.0.1:5173 instead.
						</Notice>
					) : null}
				</>
			),
		},
		{
			title: "Allow your account",
			body: (
				<>
					New apps run in Development Mode. Under <strong className="text-fg">User Management</strong>, add the email of each Spotify account that will use the app (up to 5). The app owner needs Spotify Premium.
				</>
			),
		},
		{
			title: "Paste your Client ID",
			body: <>Copy the Client ID from your app's Basic Information page. It's a public identifier, not a password; there is no secret to paste.</>,
		},
	];

	return (
		<div className="flex h-dvh flex-col">
			<TitleBar />
			<div className="flex-1 overflow-y-auto">
				<main id="main" className="mx-auto max-w-2xl animate-rise px-5 py-10 sm:px-8 sm:py-14">
					<Link to="/" className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-fg">
						<ArrowLeft aria-hidden className="size-4" /> Back
					</Link>
					<div className="mt-6 flex items-center gap-4">
						<Logo className="size-14" title={null} />
						<div>
							<p className="eyebrow">One-time setup · about 2 minutes</p>
							<h1 className="mt-1 text-3xl font-extrabold tracking-tight sm:text-4xl">Connect to Spotify</h1>
						</div>
					</div>
					<p className="mt-5 leading-relaxed text-muted">
						Spotify requires every app to have its own Client ID. Because this app runs entirely on your device with no server, you create a free one in your own Spotify account.
					</p>

					<ol className="mt-8 space-y-4">
						{steps.map((step, i) => (
							<li key={step.title} className="card flex gap-4 p-5 sm:p-6">
								<span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-sm font-extrabold text-accent-ink">{i + 1}</span>
								<div className="min-w-0 flex-1">
									<h2 className="font-bold">{step.title}</h2>
									<div className="mt-1.5 text-sm leading-relaxed text-muted">{step.body}</div>
								</div>
							</li>
						))}
					</ol>

					<form onSubmit={submit} className="card mt-4 p-5 sm:p-6" noValidate>
						{/* As tall as the button, so the field doesn't move when the button comes and goes. */}
						<div className="flex min-h-9 items-center justify-between gap-3">
							<label htmlFor="client-id" className="font-bold">
								Client ID
							</label>
							{/* Signed in, the session needs this ID to stay valid: it changes in Settings instead. */}
							{saved && status !== "signed-in" && !signingIn ? (
								// Its text lines up with the field's right edge, as the label does on the left.
								<Button variant="ghost" size="sm" className="-mr-4" onClick={clear}>
									Clear saved ID
								</Button>
							) : null}
						</div>
						{/* The message sits right under the field, above the button when they stack on a phone. */}
						<div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-start">
							<div className="min-w-0 flex-1">
								<div className="relative">
									<KeyRound aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-subtle" />
									<input
										ref={fieldRef}
										id="client-id"
										value={value}
										onChange={(e) => setValue(e.target.value)}
										onBlur={() => setTouched(true)}
										autoComplete="off"
										spellCheck={false}
										inputMode="text"
										placeholder="32 characters, e.g. 1a2b3c…"
										aria-invalid={touched && !valid}
										aria-describedby="client-id-help"
										className="h-12 w-full rounded-xl border border-line-strong bg-surface-2 pr-4 pl-10 font-mono text-sm text-fg placeholder:font-sans placeholder:text-subtle focus:border-accent-text focus:outline-none aria-invalid:border-danger"
									/>
								</div>
								<p id="client-id-help" className={touched && !valid ? "mt-2 text-sm text-danger" : "mt-2 text-sm text-subtle"}>
									{touched && !valid
										? "That doesn't look right. A Client ID is 32 letters and numbers."
										: buildId && !value.trim()
											? `Leave it empty to use this build's Client ID (${maskClientId(buildId)}).`
											: "Stored only on this device. You can change it here, or in Settings once you're signed in."}
								</p>
							</div>
							{/* As tall as the field beside it: `!` because cn() doesn't merge, and size's own height would win. */}
							<Button type="submit" size="lg" className="!h-12" disabled={signingIn}>
								Save and sign in
							</Button>
						</div>
						{signingIn ? (
							<div className="mt-4">
								<SigningIn className="!max-w-none" onChangeClientId={editField} />
							</div>
						) : null}
						<SignInProblem onRetry={() => void signIn()} onCheckClientId={editField} className="mt-4 !max-w-none" />
					</form>
				</main>
			</div>
		</div>
	);
}
