import { m } from "framer-motion";
import { ChartColumn, FlaskConical, History, Library, LoaderCircle, Lock, Palette, Play, Sparkles, Upload } from "lucide-react";
import { useNavigate } from "react-router";
import { Logo } from "../components/brand/Logo";
import { Button } from "../components/ui/Button";
import { Notice } from "../components/ui/Feedback";
import { REPO_URL } from "../lib/env";
import { useDocumentTitle } from "../lib/hooks";
import { IS_DESKTOP, openExternal } from "../lib/platform";
import { TitleBar } from "../components/layout/TitleBar";
import { beginLogin, cancelLogin, clientId, enterDemo, useAuth } from "../spotify/auth";

const FEATURES = [
	{ icon: ChartColumn, title: "Every stat Spotify shares", body: "Top tracks, artists, albums and genres over 4 weeks, 6 months and a year, with rank changes." },
	{ icon: History, title: "Minutes listened, for real", body: "Import your Spotify data export for lifetime minutes, streaks, skips, devices and listening clocks." },
	{ icon: Library, title: "All your playlists", body: "Browse, search and sort every playlist and liked song, with stats for each one." },
	{ icon: Play, title: "Control Spotify", body: "Play, pause, skip, shuffle, repeat, seek and switch devices. Preview any song in 30 seconds." },
	{ icon: Palette, title: "Make it yours", body: "Five themes, green accents, and adjustable transparency that shows your desktop through the app." },
	{ icon: Lock, title: "Private by design", body: "No servers and no tracking. Your data stays on this computer; only Spotify sees your sign-in." },
];

const STEPS = [
	{ n: 1, title: "Connect Spotify", body: "Sign in securely in your browser. The app never sees your password." },
	{ n: 2, title: "Import your history", body: "Optional: drop in your Spotify data export for lifetime minutes and deep insights." },
	{ n: 3, title: "Explore", body: "Dig into your stats, play music and share-worthy insights." },
];

export default function Landing() {
	useDocumentTitle("Welcome");
	const navigate = useNavigate();
	const status = useAuth((s) => s.status);
	const error = useAuth((s) => s.error);
	const signingIn = status === "signing-in";

	const connect = () => {
		if (!clientId()) navigate("/setup");
		else void beginLogin().catch(() => undefined);
	};
	const demo = () => {
		enterDemo();
		navigate("/");
	};

	return (
		<div className="flex h-dvh flex-col">
			<TitleBar />
			<div className="relative flex-1 overflow-y-auto">
				<div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[42rem] overflow-hidden">
					<div className="absolute -top-40 left-1/2 h-[36rem] w-[60rem] -translate-x-1/2 rounded-full opacity-60 blur-3xl" style={{ background: "radial-gradient(closest-side, var(--accent-glow), transparent)" }} />
				</div>

				<header className="relative mx-auto flex max-w-6xl items-center justify-between px-5 py-5 sm:px-8">
					<span className="inline-flex items-center gap-2.5 text-lg font-extrabold tracking-tight">
						<Logo className="size-9" title={null} />
						Spotify <span className="text-accent-text">Stats</span>
					</span>
					<Button variant="ghost" size="sm" onClick={demo}>
						Try the demo
					</Button>
				</header>

				<main id="main" className="relative">
					<section className="mx-auto flex max-w-4xl flex-col items-center px-5 pt-10 pb-20 text-center sm:px-8 sm:pt-16">
						<m.div initial={{ opacity: 0, scale: 0.85 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}>
							<Logo animated className="size-28 drop-shadow-[0_0_40px_var(--accent-glow)] sm:size-36" />
						</m.div>
						<m.h1
							initial={{ opacity: 0, y: 16 }}
							animate={{ opacity: 1, y: 0 }}
							transition={{ delay: 0.1, duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
							className="mt-8 text-4xl font-extrabold tracking-tight text-balance sm:text-6xl lg:text-7xl"
						>
							Your Spotify, <span className="text-accent-text">by the numbers.</span>
						</m.h1>
						<m.p
							initial={{ opacity: 0, y: 16 }}
							animate={{ opacity: 1, y: 0 }}
							transition={{ delay: 0.2, duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
							className="mt-6 max-w-2xl text-lg leading-relaxed text-muted sm:text-xl"
						>
							Minutes listened, top tracks and artists, every playlist and full playback control, in one fast, private app{IS_DESKTOP ? " on your PC" : ""}.
						</m.p>
						<m.div
							initial={{ opacity: 0, y: 16 }}
							animate={{ opacity: 1, y: 0 }}
							transition={{ delay: 0.3, duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
							className="mt-10 flex w-full flex-col items-center justify-center gap-3 sm:flex-row"
						>
							{signingIn ? (
								<>
									<Button size="lg" disabled icon={<LoaderCircle aria-hidden className="size-5 animate-spin" />} className="w-full sm:w-auto">
										Finish signing in in your browser…
									</Button>
									<Button size="lg" variant="ghost" onClick={cancelLogin}>
										Cancel
									</Button>
								</>
							) : (
								<>
									<Button size="lg" onClick={connect} icon={<Sparkles aria-hidden className="size-5" />} className="w-full sm:w-auto">
										Connect Spotify
									</Button>
									<Button size="lg" variant="outline" onClick={demo} icon={<FlaskConical aria-hidden className="size-5" />} className="w-full sm:w-auto">
										Explore the demo
									</Button>
								</>
							)}
						</m.div>
						{error ? (
							<Notice tone="warning" className="mt-6 max-w-lg text-left">
								{error}
							</Notice>
						) : null}
						<p className="mt-6 text-sm text-subtle">Free and open source · Works with any Spotify account · Playback control needs Premium</p>
					</section>

					<section aria-labelledby="features-heading" className="mx-auto max-w-6xl px-5 pb-20 sm:px-8">
						<h2 id="features-heading" className="sr-only">
							Features
						</h2>
						<ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
							{FEATURES.map(({ icon: Icon, title, body }, i) => (
								<m.li
									key={title}
									initial={{ opacity: 0, y: 20 }}
									whileInView={{ opacity: 1, y: 0 }}
									viewport={{ once: true, margin: "-40px" }}
									transition={{ delay: (i % 3) * 0.08, duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
									className="card card-interactive p-6"
								>
									<span aria-hidden className="grid size-11 place-items-center rounded-xl bg-accent-soft text-accent-text">
										<Icon className="size-5" />
									</span>
									<h3 className="mt-4 text-lg font-bold">{title}</h3>
									<p className="mt-2 text-sm leading-relaxed text-muted">{body}</p>
								</m.li>
							))}
						</ul>
					</section>

					<section aria-labelledby="how-heading" className="mx-auto max-w-6xl px-5 pb-24 sm:px-8">
						<h2 id="how-heading" className="text-center text-3xl font-extrabold tracking-tight sm:text-4xl">
							Up and running in a minute
						</h2>
						<ol className="mt-10 grid gap-4 md:grid-cols-3">
							{STEPS.map((s) => (
								<li key={s.n} className="card p-6">
									<span className="grid size-9 place-items-center rounded-full bg-accent text-sm font-extrabold text-accent-ink">{s.n}</span>
									<h3 className="mt-4 font-bold">{s.title}</h3>
									<p className="mt-2 text-sm leading-relaxed text-muted">{s.body}</p>
								</li>
							))}
						</ol>
						<div className="mt-10 flex justify-center">
							<Button variant="outline" onClick={connect} icon={<Upload aria-hidden className="size-4 rotate-90" />}>
								Get started
							</Button>
						</div>
					</section>
				</main>

				<footer className="border-t border-line">
					<div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-5 py-8 text-sm text-subtle sm:flex-row sm:px-8">
						<p>Spotify Stats is not affiliated with Spotify AB. Spotify is a trademark of Spotify AB.</p>
						<button type="button" onClick={() => void openExternal(REPO_URL)} className="font-semibold text-muted hover:text-fg">
							Source code on GitHub
						</button>
					</div>
				</footer>
			</div>
		</div>
	);
}
