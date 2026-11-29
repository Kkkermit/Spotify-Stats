import { Check, ExternalLink, KeyRound, LogIn, LogOut, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "../components/ui/Button";
import { Segmented, Slider, Switch } from "../components/ui/Controls";
import { Notice } from "../components/ui/Feedback";
import { Dialog } from "../components/ui/Dialog";
import { LYRICS_PRIVACY_NOTE } from "../components/lyrics/LyricsPanel";
import { useHistory } from "../history/store";
import { clearLyricsCache } from "../lyrics/cache";
import { Page, PageHeader } from "../components/ui/Layout";
import { cn } from "../lib/cn";
import { DESKTOP_REDIRECT_URI, envClientId, isValidClientId, REPO_URL, webRedirectUri } from "../lib/env";
import { toast } from "../lib/notify";
import { appInfo, IS_DESKTOP, openExternal } from "../lib/platform";
import { clearArtCache } from "../media/art";
import type { DefaultRange } from "../settings/store";
import { ACCENTS, clampScale, LYRICS_OFFSET_LIMIT_MS, THEMES, UI_SCALE, useSettings } from "../settings/store";
import { signOut, useAuth } from "../spotify/auth";
import { useSignIn } from "../spotify/useSignIn";
import { queryClient, useMe } from "../spotify/queries";
import { TIME_RANGES } from "../spotify/types";

function Group({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
	return (
		<section aria-labelledby={`${title}-h`} className="card p-5 sm:p-7">
			<h2 id={`${title}-h`} className="text-lg font-bold">
				{title}
			</h2>
			{description ? <p className="mt-1 text-sm text-muted">{description}</p> : null}
			<div className="mt-5 divide-y divide-line">{children}</div>
		</section>
	);
}

function lyricsTimingLabel(ms: number): string {
	if (ms === 0) return "In time";
	return `${Math.abs(ms / 1000).toFixed(1)} s ${ms > 0 ? "sooner" : "later"}`;
}

function Row({ label, description, children }: { label: string; description?: ReactNode; children: ReactNode }) {
	return (
		<div className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
			<div className="min-w-0">
				<p className="font-medium">{label}</p>
				{description ? <p className="mt-0.5 text-sm text-muted">{description}</p> : null}
			</div>
			<div className="shrink-0">{children}</div>
		</div>
	);
}

export default function SettingsPage() {
	const s = useSettings();
	const status = useAuth((st) => st.status);
	const { data: me } = useMe();
	const signIn = useSignIn();
	const [clientDraft, setClientDraft] = useState(s.clientId);
	const [version, setVersion] = useState<string | null>(null);
	const [confirmErase, setConfirmErase] = useState(false);
	const [erasing, setErasing] = useState(false);
	const eraseAndSignOut = async () => {
		setErasing(true);
		try {
			await Promise.all([useHistory.getState().clear(), clearLyricsCache()]);
		} finally {
			setErasing(false);
			setConfirmErase(false);
			signOut("You're signed out, and this account's listening history was removed from this device.");
		}
	};

	useEffect(() => {
		void appInfo().then((info) => setVersion(info ? `${info.version} · ${info.os} ${info.arch}` : null));
	}, []);

	return (
		<Page title="Settings">
			<PageHeader eyebrow="Preferences" title="Settings" description="Changes apply instantly and are saved on this device." />
			<div className="grid gap-6 2xl:grid-cols-2">
				<Group title="Appearance" description="Black, green and white, your way.">
					<div className="pb-5">
						<p id="theme-label" className="mb-3 font-medium">
							Theme
						</p>
						<div role="radiogroup" aria-labelledby="theme-label" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
							{THEMES.map((t) => {
								const selected = s.theme === t.id;
								return (
									<button
										key={t.id}
										type="button"
										role="radio"
										aria-checked={selected}
										onClick={() => s.set("theme", t.id)}
										className={cn(
											"group relative rounded-xl border p-3 text-left transition-all duration-200 hover:-translate-y-0.5",
											selected ? "border-accent ring-2 ring-accent/40" : "border-line-strong hover:border-fg",
										)}
									>
										<span aria-hidden className="flex h-14 overflow-hidden rounded-lg border border-line">
											<span className="w-1/2" style={{ background: t.swatch[0] }} />
											<span className="flex w-1/2 items-end p-1.5" style={{ background: t.swatch[1] }}>
												<span className="h-2 w-full rounded-full" style={{ background: t.swatch[2] }} />
											</span>
										</span>
										<span className="mt-2 block text-sm font-semibold">{t.label}</span>
										<span className="block text-xs text-muted">{t.description}</span>
										{selected ? <Check aria-hidden className="absolute top-2 right-2 size-4 rounded-full bg-accent p-0.5 text-accent-ink" /> : null}
									</button>
								);
							})}
						</div>
					</div>
					<Row label="Accent colour">
						<div role="radiogroup" aria-label="Accent colour" className="flex gap-2">
							{ACCENTS.map((a) => (
								<button
									key={a.id}
									type="button"
									role="radio"
									aria-checked={s.accent === a.id}
									aria-label={a.label}
									data-tip={a.label}
									onClick={() => s.set("accent", a.id)}
									className={cn("grid size-10 place-items-center rounded-full border-2 transition-transform hover:scale-110", s.accent === a.id ? "border-fg" : "border-transparent")}
								>
									<span className="grid size-7 place-items-center rounded-full" style={{ background: a.color }}>
										{s.accent === a.id ? <Check aria-hidden className="size-4 text-black" /> : null}
									</span>
								</button>
							))}
						</div>
					</Row>
					<div className="py-4">
						<div className="mb-2 flex items-baseline justify-between gap-3 text-sm">
							<span className="font-medium">Interface size</span>
							<span className="flex items-baseline gap-3">
								<span className="text-muted tabular-nums">{Math.round(s.uiScale * 100)}%</span>
								{s.uiScale !== 1 ? (
									<button type="button" onClick={() => s.set("uiScale", 1)} className="text-xs font-semibold text-accent-text hover:underline">
										Reset
									</button>
								) : null}
							</span>
						</div>
						<Slider
							label="Interface size"
							value={Math.round(s.uiScale * 100)}
							min={Math.round(UI_SCALE.min * 100)}
							max={Math.round(UI_SCALE.max * 100)}
							step={Math.round(UI_SCALE.step * 100)}
							showThumb
							valueText={`${Math.round(s.uiScale * 100)} percent`}
							onChange={(v) => s.set("uiScale", clampScale(v / 100))}
						/>
						<p className="mt-2 text-xs text-subtle">
							Makes text, artwork and controls bigger or smaller.{IS_DESKTOP ? " Ctrl + and Ctrl − work anywhere; Ctrl 0 resets." : " Your browser's zoom (Ctrl + / Ctrl −) works too."}
						</p>
					</div>
					<Switch
						label="Transparent background"
						description={IS_DESKTOP ? "Let your desktop show through the window, with a Windows 11 frosted backdrop." : "Let a soft glow from your current track's artwork show through."}
						checked={s.transparency}
						onChange={(v) => s.set("transparency", v)}
					/>
					<div className="py-4">
						<div className="mb-2 flex items-baseline justify-between text-sm">
							<label htmlFor="transparency" className="font-medium">
								Transparency
							</label>
							<span className="text-muted tabular-nums">{s.transparency ? `${s.transparencyLevel}%` : "Off"}</span>
						</div>
						<Slider
							label="Transparency level"
							value={s.transparencyLevel}
							min={0}
							max={90}
							step={5}
							disabled={!s.transparency}
							className={cn(!s.transparency && "opacity-40")}
							showThumb
							valueText={`${s.transparencyLevel} percent see-through`}
							onChange={(v) => s.set("transparencyLevel", v)}
						/>
						<p className="mt-2 text-xs text-subtle">Panels stay more solid than the background so text remains easy to read.</p>
					</div>
					<Switch label="Frosted glass blur" description="Blurs what's behind panels. Uses a little more GPU." checked={s.blur} disabled={!s.transparency} onChange={(v) => s.set("blur", v)} />
					<Switch
						label="Album colours when see-through"
						description="Tint the see-through background with the playing song's colours, drifting slowly. Your transparency level still applies."
						checked={s.ambient}
						disabled={!s.transparency}
						onChange={(v) => s.set("ambient", v)}
					/>
					<Row
						label="Album colour background"
						description={s.theme === "contrast" ? "Not used with High contrast." : "Flowing, glossy waves in the colours of the song that's playing, behind the app."}
					>
						<Segmented
							size="sm"
							label="Album colour background"
							value={s.albumBackground}
							onChange={(v) => s.set("albumBackground", v)}
							options={[
								{ value: "fullscreen", label: "In full screen" },
								{ value: "always", label: "Always" },
								{ value: "off", label: "Off" },
							]}
						/>
					</Row>
					{IS_DESKTOP ? (
						<Row label="Window material" description="Clear shows the apps behind the window. Acrylic frosts them. Mica tints with your wallpaper instead, so apps behind aren't visible.">
							<Segmented
								size="sm"
								label="Window material"
								value={s.desktopEffect}
								onChange={(v) => s.set("desktopEffect", v)}
								options={[
									{ value: "none", label: "Clear" },
									{ value: "acrylic", label: "Acrylic" },
									{ value: "mica", label: "Mica" },
								]}
							/>
						</Row>
					) : null}
				</Group>

				<div className="grid content-start gap-6">
					<Group title="Motion & performance">
						<Row label="Animations" description="“System” follows your operating system's reduce-motion setting.">
							<Segmented
								size="sm"
								label="Animations"
								value={s.motion}
								onChange={(v) => s.set("motion", v)}
								options={[
									{ value: "system", label: "System" },
									{ value: "full", label: "Full" },
									{ value: "reduced", label: "Reduced" },
								]}
							/>
						</Row>
						<Switch label="Performance mode" description="Turns off blur, glow and decorative effects to save battery, CPU and GPU." checked={s.performance} onChange={(v) => s.set("performance", v)} />
					</Group>

					<Group title="Stats & playback">
						<Row label="Default time range" description="Used when opening Top charts.">
							<Segmented
								size="sm"
								label="Default time range"
								value={s.defaultRange}
								onChange={(v) => s.set("defaultRange", v)}
								options={[...TIME_RANGES.map((r) => ({ value: r.value as DefaultRange, label: r.short })), { value: "all_time" as DefaultRange, label: "All time" }]}
							/>
						</Row>
						<div className="py-4">
							<div className="mb-2 flex items-baseline justify-between text-sm">
								<span className="font-medium">Preview volume</span>
								<span className="text-muted tabular-nums">{Math.round(s.previewVolume * 100)}%</span>
							</div>
							<Slider label="Preview volume" value={Math.round(s.previewVolume * 100)} showThumb valueText={`${Math.round(s.previewVolume * 100)}%`} onChange={(v) => s.set("previewVolume", v / 100)} />
						</div>
						{IS_DESKTOP ? (
							<Switch
								label="Start Spotify in the background"
								description="When you press Play and nothing is playing on this PC, Statsify starts the Spotify app hidden in the tray and plays there. You never need to open Spotify's window. Spotify must be installed and signed in."
								checked={s.startSpotifyHidden}
								onChange={(v) => s.set("startSpotifyHidden", v)}
							/>
						) : null}
						<Switch
							label="Resume songs where they stopped"
							description="If a song stops partway (you skip it, or close Spotify), it picks up from that point the next time it plays, with a Start over button. Play also continues the last song after Spotify was closed."
							checked={s.resumeSongs}
							onChange={(v) => s.set("resumeSongs", v)}
						/>
						{IS_DESKTOP ? <Switch label="Keep running in the tray" description="Closing the window hides it; control playback from the tray icon." checked={s.closeToTray} onChange={(v) => s.set("closeToTray", v)} /> : null}
					</Group>

					<Group title="Lyrics">
						<Switch label="Show lyrics" description={LYRICS_PRIVACY_NOTE} checked={s.lyrics} onChange={(v) => s.set("lyrics", v)} />
						<div className="py-4">
							<div className="mb-2 flex items-baseline justify-between text-sm">
								<span className="font-medium">Timing</span>
								<span className="text-muted tabular-nums">{lyricsTimingLabel(s.lyricsOffsetMs)}</span>
							</div>
							<Slider
								label="Lyrics timing"
								value={s.lyricsOffsetMs / 100}
								min={-LYRICS_OFFSET_LIMIT_MS / 100}
								max={LYRICS_OFFSET_LIMIT_MS / 100}
								step={1}
								showThumb
								disabled={!s.lyrics}
								className={cn(!s.lyrics && "opacity-40")}
								valueText={lyricsTimingLabel(s.lyricsOffsetMs)}
								onChange={(v) => s.set("lyricsOffsetMs", v * 100)}
							/>
							<p className="mt-2 text-xs text-subtle">If lyrics run ahead of or behind the song on your setup, nudge them here or from the lyrics view.</p>
						</div>
					</Group>
				</div>

				<Group title="Account">
					<Row label={status === "demo" ? "Demo mode" : "Spotify account"} description={status === "signed-in" ? `Signed in${me ? ` as ${me.displayName}` : ""}` : "Using generated sample data"}>
						{status === "signed-in" ? (
							<div className="flex flex-wrap gap-2">
								<Button variant="outline" size="sm" icon={<LogOut aria-hidden className="size-4" />} onClick={() => signOut()}>
									Sign out
								</Button>
								<Button variant="danger" size="sm" icon={<Trash2 aria-hidden className="size-4" />} onClick={() => setConfirmErase(true)}>
									Sign out and erase data
								</Button>
							</div>
						) : (
							<Button size="sm" icon={<LogIn aria-hidden className="size-4" />} onClick={signIn}>
								Use my Spotify
							</Button>
						)}
					</Row>
					<form
						className="py-4"
						onSubmit={(e) => {
							e.preventDefault();
							if (!isValidClientId(clientDraft)) return toast("That Client ID doesn't look right", { tone: "error", description: "It should be 32 letters and numbers." });
							s.set("clientId", clientDraft.trim());
							toast("Client ID saved", { tone: "success" });
						}}
					>
						<label htmlFor="settings-client-id" className="font-medium">
							Spotify Client ID
						</label>
						<p className="mt-0.5 text-sm text-muted">
							{envClientId() && !s.clientId ? "Using the Client ID from this build's .env file." : "From your app in the Spotify Developer Dashboard."} Redirect URI:{" "}
							<code className="text-fg">{IS_DESKTOP ? DESKTOP_REDIRECT_URI : webRedirectUri()}</code>
						</p>
						<div className="mt-3 flex flex-col gap-2 sm:flex-row">
							<div className="relative min-w-0 flex-1">
								<KeyRound aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-subtle" />
								<input
									id="settings-client-id"
									value={clientDraft}
									onChange={(e) => setClientDraft(e.target.value)}
									spellCheck={false}
									autoComplete="off"
									placeholder="32-character Client ID"
									className="h-11 w-full rounded-full border border-line-strong bg-surface-2 pr-4 pl-10 font-mono text-sm focus:border-fg focus:outline-none"
								/>
							</div>
							<Button type="submit" variant="outline">
								Save
							</Button>
						</div>
					</form>
				</Group>

				<Group title="Data & about">
					<Row label="Clear cached Spotify data" description="Refetches stats and playlists. Your imported history is kept.">
						<Button
							variant="outline"
							size="sm"
							icon={<Trash2 aria-hidden className="size-4" />}
							onClick={() => {
								queryClient.clear();
								clearArtCache();
								toast("Cache cleared", { tone: "success" });
							}}
						>
							Clear cache
						</Button>
					</Row>
					<Row label="Reset appearance" description="Back to Midnight with lime accents.">
						<Button variant="outline" size="sm" icon={<RotateCcw aria-hidden className="size-4" />} onClick={() => s.reset()}>
							Reset
						</Button>
					</Row>
					<Row label="Statsify" description={version ? `Version ${version}` : "Web version"}>
						<Button variant="ghost" size="sm" icon={<ExternalLink aria-hidden className="size-4" />} onClick={() => void openExternal(REPO_URL)}>
							GitHub
						</Button>
					</Row>
					<div className="pt-4">
						<Notice>Statsify is open source and not affiliated with Spotify AB. Your data never leaves this device except for requests to Spotify itself.</Notice>
					</div>
				</Group>
			</div>
			<Dialog
				open={confirmErase}
				onClose={() => setConfirmErase(false)}
				title="Sign out and erase local data?"
				description="Removes this account's imported and tracked listening history from this device, then signs out. Your Spotify account is not affected."
			>
				<div className="flex justify-end gap-2">
					<Button variant="ghost" onClick={() => setConfirmErase(false)}>
						Cancel
					</Button>
					<Button variant="danger" icon={<Trash2 aria-hidden className="size-4" />} disabled={erasing} onClick={() => void eraseAndSignOut()}>
						{erasing ? "Erasing…" : "Erase and sign out"}
					</Button>
				</div>
			</Dialog>
		</Page>
	);
}
