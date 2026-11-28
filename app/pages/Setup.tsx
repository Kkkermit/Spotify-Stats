import { ArrowLeft, Check, Copy, ExternalLink, KeyRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { Logo } from "../components/brand/Logo";
import { TitleBar } from "../components/layout/TitleBar";
import { Button } from "../components/ui/Button";
import { Notice } from "../components/ui/Feedback";
import { SigningIn } from "../components/auth/SigningIn";
import { DESKTOP_REDIRECT_URI, IS_DESKTOP, isLocalhostOrigin, isValidClientId, SPOTIFY_DASHBOARD_URL, webRedirectUri } from "../lib/env";
import { useDocumentTitle } from "../lib/hooks";
import { toast } from "../lib/notify";
import { openExternal } from "../lib/platform";
import { useSettings } from "../settings/store";
import { beginLogin, useAuth } from "../spotify/auth";

function CopyField({ value, label }: { value: string; label: string }) {
	const [copied, setCopied] = useState(false);
	return (
		<div className="mt-2 flex items-center gap-2 rounded-xl border border-line bg-surface-2 py-1.5 pr-1.5 pl-4">
			<code aria-label={label} className="min-w-0 flex-1 truncate text-sm text-fg">
				{value}
			</code>
			<button
				type="button"
				onClick={() =>
					void navigator.clipboard?.writeText(value).then(() => {
						setCopied(true);
						window.setTimeout(() => setCopied(false), 1500);
					})
				}
				className="inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-muted transition-colors hover:bg-surface-3 hover:text-fg"
			>
				{copied ? <Check aria-hidden className="size-4 text-accent-text" /> : <Copy aria-hidden className="size-4" />}
				{copied ? "Copied" : "Copy"}
			</button>
		</div>
	);
}

/**
 * First-run setup: each user creates their own (free) Spotify developer app and pastes the
 * Client ID. Nothing secret is involved; the ID is stored only on this device.
 */
export default function Setup() {
	useDocumentTitle("Set up Spotify access");
	const saved = useSettings((s) => s.clientId);
	const set = useSettings((s) => s.set);
	const error = useAuth((s) => s.error);
	const signingIn = useAuth((s) => s.status === "signing-in");
	const navigate = useNavigate();
	const [value, setValue] = useState(saved);
	const [touched, setTouched] = useState(false);
	const valid = isValidClientId(value);
	const redirectUri = IS_DESKTOP ? DESKTOP_REDIRECT_URI : webRedirectUri();

	const submit = (e: FormEvent) => {
		e.preventDefault();
		setTouched(true);
		if (!valid) return;
		set("clientId", value.trim());
		toast("Client ID saved", { tone: "success" });
		beginLogin()
			.then(() => navigate("/", { replace: true }))
			.catch(() => undefined);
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
						<label htmlFor="client-id" className="font-bold">
							Client ID
						</label>
						<div className="mt-3 flex flex-col gap-3 sm:flex-row">
							<div className="relative min-w-0 flex-1">
								<KeyRound aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-subtle" />
								<input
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
									className="h-12 w-full rounded-xl border border-line-strong bg-surface-2 pr-4 pl-10 font-mono text-sm text-fg placeholder:font-sans placeholder:text-subtle focus:border-accent focus:outline-none aria-invalid:border-danger"
								/>
							</div>
							<Button type="submit" size="lg" className="h-12" disabled={signingIn}>
								Save and sign in
							</Button>
						</div>
						<p id="client-id-help" className={touched && !valid ? "mt-2 text-sm text-danger" : "mt-2 text-sm text-subtle"}>
							{touched && !valid ? "That doesn't look right. A Client ID is 32 letters and numbers." : "Stored only on this device. You can change it later in Settings."}
						</p>
						{signingIn ? (
							<div className="mt-4">
								<SigningIn className="!max-w-none" />
							</div>
						) : null}
						{error ? (
							<Notice tone="warning" className="mt-4">
								{error}
							</Notice>
						) : null}
					</form>
				</main>
			</div>
		</div>
	);
}
