/// <reference lib="webworker" />
/**
 * Parses Spotify data exports off the main thread. Zips are read one entry at a time so
 * peak memory is a single JSON file, not the whole archive.
 */
import { DatasetBuilder, type Dataset } from "./dataset";
import { ingestRecords, isHistoryFile, kindLabel, readZipEntry, zipEntries, type FileResult } from "./parse";

export interface ImportRequest {
	files: File[];
	base: Dataset;
}

export type ImportMessage =
	| { type: "progress"; file: string; index: number; count: number; plays: number }
	| { type: "done"; dataset: Dataset; results: FileResult[] }
	| { type: "error"; message: string };

const post = (msg: ImportMessage, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(msg, transfer);
const decoder = new TextDecoder();

self.onmessage = async (event: MessageEvent<ImportRequest>) => {
	try {
		const { files, base } = event.data;
		const builder = new DatasetBuilder(base);
		const results: FileResult[] = [];

		// Expand zips into a flat list of (name, loader) jobs.
		const jobs: { name: string; load: () => Promise<string> }[] = [];
		for (const file of files) {
			if (file.name.toLowerCase().endsWith(".zip")) {
				const data = new Uint8Array(await file.arrayBuffer());
				for (const entry of zipEntries(data).filter(isHistoryFile)) {
					jobs.push({ name: entry, load: async () => decoder.decode(readZipEntry(data, entry)) });
				}
			} else if (file.name.toLowerCase().endsWith(".json")) {
				jobs.push({ name: file.name, load: () => file.text() });
			}
		}
		if (jobs.length === 0) {
			post({ type: "error", message: "No streaming history files found. Choose the .zip from Spotify or the StreamingHistory / Streaming_History_Audio .json files inside it." });
			return;
		}

		for (let i = 0; i < jobs.length; i++) {
			const job = jobs[i];
			post({ type: "progress", file: job.name.split("/").pop() ?? job.name, index: i, count: jobs.length, plays: builder.added });
			let records: unknown;
			try {
				records = JSON.parse(await job.load());
			} catch {
				results.push({ name: job.name, kind: "unknown", added: 0, duplicates: 0, podcasts: 0, ignored: 0 });
				continue;
			}
			results.push(ingestRecords(job.name.split("/").pop() ?? job.name, records, builder));
		}

		const byKind = new Map<string, number>();
		for (const r of results) if (r.kind !== "unknown") byKind.set(r.kind, (byKind.get(r.kind) ?? 0) + r.added);
		for (const [kind, plays] of byKind) {
			builder.addSource({ kind: kind as "extended" | "account", label: kindLabel(kind as "extended"), plays, importedAt: Date.now() });
		}

		const dataset = builder.finish();
		post({ type: "done", dataset, results }, [
			dataset.ts.buffer,
			dataset.ms.buffer,
			dataset.track.buffer,
			dataset.flags.buffer,
			dataset.platform.buffer,
			dataset.country.buffer,
		]);
	} catch (err) {
		post({ type: "error", message: err instanceof Error ? err.message : "Import failed" });
	}
};
