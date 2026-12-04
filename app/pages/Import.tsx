import { CircleCheck, CircleMinus, Download, ExternalLink, FileArchive, LoaderCircle, RefreshCw, ShieldCheck, Trash2, Upload } from "lucide-react";
import { useMemo, useRef, useState, type DragEvent } from "react";
import { SaveStatus } from "../components/history/SaveStatus";
import { Button, ButtonLink } from "../components/ui/Button";
import { Badge } from "../components/ui/Controls";
import { Dialog, DialogActions } from "../components/ui/Dialog";
import { Notice } from "../components/ui/Feedback";
import { Page, PageHeader, Section } from "../components/ui/Layout";
import { downloadText, toCsv } from "../history/csv";
import { FLAG, hasListening, UNKNOWN, type Dataset } from "../history/dataset";
import { datasetBytes } from "../history/storage";
import type { FileResult } from "../history/parse";
import { kindLabel, sourceSummary } from "../history/parse";
import { cancelImport, importFiles, useHistory, type ImportProgress } from "../history/store";
import { cn } from "../lib/cn";
import { SPOTIFY_DATA_REQUEST_URL } from "../lib/env";
import { formatDate, formatListening, formatNumber, formatRelative, pluralize } from "../lib/format";
import { toast } from "../lib/notify";
import { openExternal } from "../lib/platform";
import { useAuth } from "../spotify/auth";
import { useAccountId, useMe } from "../spotify/queries";

export default function Import() {
	const dataset = useHistory((s) => s.dataset);
	const clear = useHistory((s) => s.clear);
	const status = useAuth((s) => s.status);
	const me = useMe();
	const account = useAccountId();
	const owner = status === "demo" ? "demo" : account;
	const [dragging, setDragging] = useState(false);
	const [progress, setProgress] = useState<ImportProgress | null>(null);
	const [busy, setBusy] = useState(false);
	const [results, setResults] = useState<FileResult[] | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [confirmDelete, setConfirmDelete] = useState(false);
	const inputRef = useRef<HTMLInputElement>(null);

	const busyRef = useRef(false);
	const run = async (files: File[]) => {
		// One import at a time: a second drop while busy is ignored.
		if (!files.length || busyRef.current) return;
		if (!owner) {
			// Dropped before Spotify said who is signed in (Choose files waits for it; a drop can't).
			setError("Statsify can't tell yet which account to add this to: Spotify hasn't said who you are. Check your connection, then try again.");
			return;
		}
		busyRef.current = true;
		setBusy(true);
		setError(null);
		setResults(null);
		try {
			const { results: res, dataset: ds } = await importFiles(files, owner, setProgress);
			setResults(res);
			const added = res.reduce((n, r) => n + r.added, 0);
			toast(added ? `Imported ${formatNumber(added)} plays` : "No new plays found", { tone: added ? "success" : "info", description: `${formatNumber(ds.ts.length)} plays in your history` });
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			if (message === "Import cancelled.") toast("Import cancelled", { description: "Your history wasn't changed." });
			else setError(message);
		} finally {
			busyRef.current = false;
			setBusy(false);
			setProgress(null);
		}
	};

	const onDrop = (e: DragEvent) => {
		e.preventDefault();
		setDragging(false);
		if (busy) return;
		void run(Array.from(e.dataTransfer.files));
	};

	const first = dataset?.ts.length ? dataset.ts[0] : null;
	const last = dataset?.ts.length ? dataset.ts[dataset.ts.length - 1] : null;
	const total = dataset ? dataset.ms.reduce((n, v) => n + v, 0) : 0;
	const contents = useMemo(() => (dataset ? historyContents(dataset) : { songs: 0, artists: 0, albums: 0, checks: [] }), [dataset]);

	return (
		<Page title="Import history">
			<PageHeader
				eyebrow="Your data"
				title="Import your listening history"
				description="Spotify's API only shows your last 50 plays. Your Spotify data export contains every play, so lifetime minutes and deep insights become possible."
			>
				<SaveStatus />
			</PageHeader>

			{status === "demo" ? <Notice className="mb-6">You're in demo mode with generated sample history. Imports here are merged into the sample, so sign in to keep your own history separate.</Notice> : null}

			<div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
				<div className="space-y-6">
					<div
						onDragOver={(e) => {
							e.preventDefault();
							setDragging(true);
						}}
						onDragLeave={() => setDragging(false)}
						onDrop={onDrop}
						className={cn(
							"card relative flex flex-col items-center justify-center gap-4 border-2 border-dashed px-6 py-14 text-center transition-colors",
							dragging ? "border-accent bg-accent-soft" : "border-line-strong",
						)}
					>
						<span aria-hidden className={cn("grid size-16 place-items-center rounded-2xl bg-surface-2 text-accent-text transition-transform", dragging && "scale-110")}>
							{busy ? <LoaderCircle className="size-8 animate-spin" /> : <FileArchive className="size-8" />}
						</span>
						{busy ? (
							<div role="status" aria-live="polite" className="w-full max-w-sm">
								<p className="font-bold">Reading your history…</p>
								<p className="mt-1 truncate text-sm text-muted">
									{progress ? `${progress.file} (${progress.index + 1} of ${progress.count}) · ${formatNumber(progress.plays)} plays so far` : "Preparing…"}
								</p>
								<div className="mt-4 h-1.5 overflow-hidden rounded-full bg-surface-3">
									<div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${progress ? ((progress.index + 1) / progress.count) * 100 : 5}%` }} />
								</div>
								<Button variant="ghost" size="sm" className="mt-4" onClick={cancelImport}>
									Cancel import
								</Button>
							</div>
						) : (
							<>
								<div>
									<p className="text-lg font-bold">Drop your Spotify data here</p>
									<p className="mt-1 text-sm text-muted">The .zip from Spotify, or the StreamingHistory / Streaming_History_Audio .json files</p>
								</div>
								<Button
									icon={<Upload aria-hidden className="size-4" />}
									onClick={() => inputRef.current?.click()}
									disabled={!owner}
									aria-describedby={owner ? undefined : "import-waiting"}
								>
									Choose files
								</Button>
								{/* A history is kept per account: until Spotify says which one this is, say why the
								    button waits instead of leaving it dimmed without a word. */}
								{owner ? null : me.isError && !me.isFetching ? (
									<div id="import-waiting" role="alert" className="flex max-w-sm flex-col items-center gap-2 text-sm text-muted">
										<p>Statsify can't reach Spotify to check which account you're signed in to, so it can't import yet.</p>
										<Button variant="outline" size="sm" icon={<RefreshCw aria-hidden className="size-4" />} onClick={() => void me.refetch()}>
											Try again
										</Button>
									</div>
								) : (
									<p id="import-waiting" role="status" className="inline-flex items-center gap-2 text-sm text-muted">
										<LoaderCircle aria-hidden className="size-4 animate-spin" />
										Checking which Spotify account you're signed in to…
									</p>
								)}
								<input
									ref={inputRef}
									type="file"
									accept=".zip,.json,application/zip,application/json"
									multiple
									className="sr-only"
									tabIndex={-1}
									aria-hidden
									onChange={(e) => {
										void run(Array.from(e.target.files ?? []));
										e.target.value = "";
									}}
								/>
							</>
						)}
						<p className="text-xs text-subtle">
							<ShieldCheck aria-hidden className="mr-1.5 inline size-3.5 align-[-0.2em]" />
							Processed on this device. Nothing is uploaded anywhere.
						</p>
					</div>

					{error ? (
						<div role="alert">
							<Notice tone="warning">{error}</Notice>
						</div>
					) : null}

					{results ? (
						<div className="card p-5 sm:p-6">
							<h2 className="flex items-center gap-2 font-bold">
								<CircleCheck aria-hidden className="size-5 text-accent-text" /> Import complete
							</h2>
							<div className="mt-4 overflow-x-auto">
								<table className="w-full text-left text-sm">
									<caption className="sr-only">What was imported from each file</caption>
									<thead className="text-muted">
										<tr>
											<th scope="col" className="py-2 pr-4 font-semibold">File</th>
											<th scope="col" className="py-2 pr-4 font-semibold">Type</th>
											<th scope="col" className="py-2 pr-4 text-right font-semibold">New plays</th>
											<th scope="col" className="py-2 pr-4 text-right font-semibold">Podcasts</th>
											<th scope="col" className="py-2 pr-4 text-right font-semibold">Already had</th>
											<th scope="col" className="py-2 text-right font-semibold" data-tip="Entries with no song or episode (e.g. ads or unknown items)">Skipped</th>
										</tr>
									</thead>
									<tbody>
										{results.map((r, i) => (
											// By position: two files can share a name (a zip and a file from inside it, or two exports).
											<tr key={i} className="border-t border-line">
												<td className="max-w-48 py-2 pr-4 font-medium break-all">{r.name}</td>
												<td className="py-2 pr-4 text-muted">{r.error ?? kindLabel(r.kind)}</td>
												<td className="py-2 pr-4 text-right tabular-nums">{formatNumber(r.added)}</td>
												<td className="py-2 pr-4 text-right text-muted tabular-nums">{formatNumber(r.podcasts)}</td>
												<td className="py-2 pr-4 text-right text-muted tabular-nums">{formatNumber(r.duplicates)}</td>
												<td className="py-2 text-right text-muted tabular-nums">{formatNumber(r.ignored)}</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
							<div className="mt-5 flex flex-wrap gap-2">
								<ButtonLink to="/insights">See your insights</ButtonLink>
							</div>
						</div>
					) : null}

					{dataset && hasListening(dataset) ? (
						<div className="card p-5 sm:p-6">
							<h2 className="font-bold">Your saved history</h2>
							<dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
								{[
									["Plays", formatNumber(dataset.ts.length)],
									["Listening", formatListening(total)],
									["From", first ? formatDate(first) : "–"],
									["To", last ? formatDate(last) : "–"],
									["Songs", formatNumber(contents.songs)],
									["Artists", formatNumber(contents.artists)],
									["Albums", formatNumber(contents.albums)],
									["Podcasts & audiobooks", dataset.podcastMs ? formatListening(dataset.podcastMs) : "–"],
								].map(([k, v]) => (
									// Values sit at the bottom of each cell, so a row's figures line up when a label
									// ("Podcasts & audiobooks") takes two lines.
									<div key={k} className="flex flex-col">
										<dt className="text-xs text-muted">{k}</dt>
										<dd className="mt-auto pt-1 font-bold">{v}</dd>
									</div>
								))}
							</dl>
							<ul className="mt-5 flex flex-wrap gap-2">
								{sourceSummary(dataset.sources).map((s) => (
									<li key={s.kind}>
										<Badge tone={s.kind === "extended" ? "accent" : "default"}>
											{s.label} · {pluralize(s.plays, "play")} · {s.kind === "api" ? "last saved" : s.kind === "demo" ? "made" : "imported"} {formatRelative(s.importedAt)}
										</Badge>
									</li>
								))}
							</ul>
							<h3 className="mt-6 text-sm font-bold">What your history includes</h3>
							<ul className="mt-2 grid grid-cols-1 gap-1.5 text-sm sm:grid-cols-2">
								{contents.checks.map((c) => (
									<li key={c.label} className="flex items-start gap-2">
										{c.ok ? <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-accent-text" /> : <CircleMinus aria-hidden className="mt-0.5 size-4 shrink-0 text-subtle" />}
										<span className={c.ok ? "text-fg" : "text-muted"}>
											<span className="sr-only">{c.ok ? "Included: " : "Not included: "}</span>
											{c.label}
											{c.note ? <span className="block text-xs text-subtle">{c.note}</span> : null}
										</span>
									</li>
								))}
							</ul>
							<p className="mt-4 text-xs text-subtle">About {Math.max(1, Math.round(datasetBytes(dataset) / 1_048_576))} MB on disk.</p>
							<div className="mt-5 flex flex-wrap gap-2">
								<Button variant="outline" size="sm" icon={<Download aria-hidden className="size-4" />} onClick={() => downloadText(`spotify-history-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(dataset))}>
									Export as CSV
								</Button>
								<Button variant="danger" size="sm" icon={<Trash2 aria-hidden className="size-4" />} onClick={() => setConfirmDelete(true)}>
									Delete history
								</Button>
							</div>
						</div>
					) : null}
				</div>

				<Section id="how" title="How to get your data" className="!mt-0">
					<ol className="space-y-3">
						{[
							{
								t: "Open Spotify's privacy page",
								b: (
									<Button variant="outline" size="sm" className="mt-3" icon={<ExternalLink aria-hidden className="size-4" />} onClick={() => void openExternal(SPOTIFY_DATA_REQUEST_URL)}>
										Account privacy settings
									</Button>
								),
							},
							{ t: "Request “Extended streaming history”", b: <>Recommended: every play since you joined, with skips, devices and countries. Takes up to 30 days. “Account data” (last year) arrives within about 5 days.</> },
							{ t: "Confirm the email from Spotify", b: <>Spotify emails you a link when your data is ready.</> },
							{ t: "Download the .zip and drop it here", b: <>You can import both exports; duplicates are removed automatically.</> },
						].map((s, i) => (
							<li key={s.t} className="card flex gap-4 p-5">
								<span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-sm font-extrabold text-accent-ink">{i + 1}</span>
								<div className="min-w-0">
									<h3 className="font-bold">{s.t}</h3>
									<div className="mt-1 text-sm leading-relaxed text-muted">{s.b}</div>
								</div>
							</li>
						))}
					</ol>
				</Section>
			</div>

			<Dialog open={confirmDelete} onClose={() => setConfirmDelete(false)} title="Delete your saved history?" description="This removes imported and tracked plays from this device. Your Spotify account is not affected.">
				<DialogActions>
					<Button variant="ghost" onClick={() => setConfirmDelete(false)}>
						Cancel
					</Button>
					<Button
						variant="danger"
						icon={<Trash2 aria-hidden className="size-4" />}
						onClick={() => {
							void clear().then(
								() => toast("History deleted", { tone: "success" }),
								(err: unknown) => toast("Couldn't delete your history", { tone: "error", description: err instanceof Error ? err.message : String(err) }),
							);
							setConfirmDelete(false);
						}}
					>
						Delete
						</Button>
						</DialogActions>
						</Dialog>
		</Page>
	);
}

/** What a history holds, so it's clear which insights it can power. */
function historyContents(ds: Dataset): { songs: number; artists: number; albums: number; checks: { label: string; ok: boolean; note?: string }[] } {
	const n = ds.ts.length;
	let detailed = 0;
	let withCountry = 0;
	let estimated = 0;
	const usedTracks = new Uint8Array(ds.tracks.length);
	for (let i = 0; i < n; i++) {
		if (ds.platform[i] !== UNKNOWN) detailed++;
		if (ds.country[i] !== UNKNOWN) withCountry++;
		if (ds.flags[i] & FLAG.estimated) estimated++;
		usedTracks[ds.track[i]] = 1;
	}
	const artists = new Set<number>();
	const albums = new Set<number>();
	let songs = 0;
	let withLinks = 0;
	ds.tracks.forEach((t, i) => {
		if (!usedTracks[i]) return;
		songs++;
		artists.add(t.a);
		if (ds.albums[t.al] !== "Unknown album") albums.add(t.al);
		if (t.u) withLinks++;
	});
	const kinds = new Set(ds.sources.map((s) => s.kind));
	const pct = (k: number, of: number) => (of ? `${Math.round((k / of) * 100)}%` : "0%");
	return {
		songs,
		artists: artists.size,
		albums: albums.size,
		checks: [
			{ label: "Every play, with the time it ended", ok: n > 0, note: kinds.has("account") && !kinds.has("extended") ? "Account data is to the minute and covers about a year." : undefined },
			{ label: "Albums and song links", ok: albums.size > 0, note: albums.size ? `${pct(withLinks, songs)} of songs have a Spotify link (for pictures and playing).` : "Comes with the extended streaming history." },
			{ label: "Skips, shuffle and offline plays", ok: detailed > 0, note: detailed ? `${pct(detailed, n)} of plays.` : "Comes with the extended streaming history." },
			{ label: "Devices and countries", ok: withCountry > 0 || detailed > 0, note: detailed || withCountry ? undefined : "Comes with the extended streaming history." },
			{ label: "Podcasts and audiobooks, per show", ok: Boolean(ds.podcasts?.plays.length), note: ds.podcasts?.plays.length ? `${formatNumber(ds.podcasts.shows.length)} shows and books.` : ds.podcastMs ? "Re-import your export to see them per show." : undefined },
			{ label: "New plays saved by this app", ok: kinds.has("api"), note: estimated ? `${formatNumber(estimated)} plays; their length is the song's length.` : "Saved while the app runs." },
		],
	};
}
