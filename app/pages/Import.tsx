import { CircleCheck, Download, ExternalLink, FileArchive, LoaderCircle, ShieldCheck, Trash2, Upload } from "lucide-react";
import { useRef, useState, type DragEvent } from "react";
import { Link } from "react-router";
import { Button } from "../components/ui/Button";
import { Badge } from "../components/ui/Controls";
import { Dialog } from "../components/ui/Dialog";
import { Notice } from "../components/ui/Feedback";
import { Page, PageHeader, Section } from "../components/ui/Layout";
import { datasetBytes } from "../history/db";
import { FLAG, type Dataset } from "../history/dataset";
import type { FileResult } from "../history/parse";
import { kindLabel } from "../history/parse";
import { cancelImport, importFiles, useHistory, type ImportProgress } from "../history/store";
import { cn } from "../lib/cn";
import { SPOTIFY_DATA_REQUEST_URL } from "../lib/env";
import { formatDate, formatListening, formatNumber, formatRelative } from "../lib/format";
import { toast } from "../lib/notify";
import { openExternal } from "../lib/platform";
import { useAuth } from "../spotify/auth";
import { useMe } from "../spotify/queries";

function toCsv(ds: Dataset): string {
	// Neutralise spreadsheet formulas (CSV injection) and quote fields that need it.
	const esc = (raw: string) => {
		const s = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
		return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
	};
	const lines = ["played_at,track,artist,album,ms_played,spotify_uri,skipped,shuffle,platform,country"];
	for (let i = 0; i < ds.ts.length; i++) {
		const t = ds.tracks[ds.track[i]];
		lines.push(
			[
				new Date(ds.ts[i]).toISOString(),
				esc(t.n),
				esc(ds.artists[t.a]),
				esc(ds.albums[t.al]),
				ds.ms[i],
				esc(t.u ?? ""),
				ds.flags[i] & FLAG.skipped ? 1 : 0,
				ds.flags[i] & FLAG.shuffle ? 1 : 0,
				esc(ds.platforms[ds.platform[i]] ?? ""),
				esc(ds.countries[ds.country[i]] ?? ""),
			].join(","),
		);
	}
	return lines.join("\n");
}

function download(name: string, text: string) {
	const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
	const a = document.createElement("a");
	a.href = url;
	a.download = name;
	a.click();
	window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export default function ImportPage() {
	const dataset = useHistory((s) => s.dataset);
	const clear = useHistory((s) => s.clear);
	const status = useAuth((s) => s.status);
	const { data: me } = useMe();
	const owner = status === "demo" ? "demo" : me?.id;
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
		if (!owner || !files.length || busyRef.current) return;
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
			const message = (err as Error).message;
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

	return (
		<Page title="Import history">
			<PageHeader
				eyebrow="Your data"
				title="Import your listening history"
				description="Spotify's API only shows your last 50 plays. Your Spotify data export contains every play, so lifetime minutes and deep insights become possible."
			/>

			{status === "demo" ? <Notice className="mb-6">You're in demo mode with generated sample history. Imports here are merged into the sample, so sign in to keep your own history separate.</Notice> : null}

			<div className="grid gap-6 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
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
								<Button icon={<Upload aria-hidden className="size-4" />} onClick={() => inputRef.current?.click()} disabled={!owner}>
									Choose files
								</Button>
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
						<p className="flex items-center gap-1.5 text-xs text-subtle">
							<ShieldCheck aria-hidden className="size-3.5" /> Processed on this device. Nothing is uploaded anywhere.
						</p>
					</div>

					{error ? <Notice tone="warning">{error}</Notice> : null}

					{results ? (
						<div className="card p-5 sm:p-6">
							<h2 className="flex items-center gap-2 font-bold">
								<CircleCheck aria-hidden className="size-5 text-accent-text" /> Import complete
							</h2>
							<div className="mt-4 overflow-x-auto">
								<table className="w-full text-left text-sm">
									<thead className="text-muted">
										<tr>
											<th scope="col" className="py-2 pr-4 font-semibold">File</th>
											<th scope="col" className="py-2 pr-4 font-semibold">Type</th>
											<th scope="col" className="py-2 pr-4 text-right font-semibold">New plays</th>
											<th scope="col" className="py-2 text-right font-semibold">Already had</th>
										</tr>
									</thead>
									<tbody>
										{results.map((r) => (
											<tr key={r.name} className="border-t border-line">
												<td className="max-w-48 truncate py-2 pr-4 font-medium">{r.name}</td>
												<td className="py-2 pr-4 text-muted">{r.error ?? kindLabel(r.kind)}</td>
												<td className="py-2 pr-4 text-right tabular-nums">{formatNumber(r.added)}</td>
												<td className="py-2 text-right text-muted tabular-nums">{formatNumber(r.duplicates)}</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
							<div className="mt-5 flex flex-wrap gap-2">
								<Link to="/insights" className="inline-flex h-10 items-center rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink hover:bg-accent-hover">
									See your insights
								</Link>
							</div>
						</div>
					) : null}

					{dataset && dataset.ts.length ? (
						<div className="card p-5 sm:p-6">
							<h2 className="font-bold">Your saved history</h2>
							<dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
								{[
									["Plays", formatNumber(dataset.ts.length)],
									["Listening", formatListening(total)],
									["From", first ? formatDate(first) : "–"],
									["To", last ? formatDate(last) : "–"],
								].map(([k, v]) => (
									<div key={k}>
										<dt className="text-xs text-muted">{k}</dt>
										<dd className="mt-1 font-bold">{v}</dd>
									</div>
								))}
							</dl>
							<ul className="mt-5 flex flex-wrap gap-2">
								{dataset.sources.map((s, i) => (
									<li key={`${s.kind}-${i}`}>
										<Badge tone={s.kind === "extended" ? "accent" : "default"}>
											{s.label} · {formatNumber(s.plays)} · {formatRelative(s.importedAt)}
										</Badge>
									</li>
								))}
							</ul>
							<p className="mt-4 text-xs text-subtle">About {Math.max(1, Math.round(datasetBytes(dataset) / 1_048_576))} MB on disk.</p>
							<div className="mt-5 flex flex-wrap gap-2">
								<Button variant="outline" size="sm" icon={<Download aria-hidden className="size-4" />} onClick={() => download(`spotify-history-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(dataset))}>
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
				<div className="flex justify-end gap-2">
					<Button variant="ghost" onClick={() => setConfirmDelete(false)}>
						Cancel
					</Button>
					<Button
						variant="danger"
						icon={<Trash2 aria-hidden className="size-4" />}
						onClick={() => {
							void clear().then(() => toast("History deleted", { tone: "success" }));
							setConfirmDelete(false);
						}}
					>
						Delete
					</Button>
				</div>
			</Dialog>
		</Page>
	);
}
