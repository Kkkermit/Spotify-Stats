/// <reference lib="webworker" />
/**
 * Parses Spotify data exports off the main thread. Zips are read one entry at a time so
 * peak memory is a single JSON file, not the whole archive.
 */
import { DatasetBuilder, type Dataset } from "./dataset";
import { ingestRecords, isHistoryFile, kindLabel, LIMITS, readZipEntry, zipEntries, type FileResult } from "./parse";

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

		// Expand zips into a flat list of (name, loader) jobs, enforcing size limits up front.
		const jobs: { name: string; load: () => Promise<string> }[] = [];
		const skipped: FileResult[] = [];
		let totalBytes = 0;
		const tooBig = (name: string) => skipped.push({ name, kind: "unknown", added: 0, duplicates: 0, podcasts: 0, ignored: 0, error: "File is too large to import" });
		for (const file of files) {
			const lower = file.name.toLowerCase();
			if (lower.endsWith(".zip")) {
				if (file.size > LIMITS.totalBytes) {
					tooBig(file.name);
					continue;
				}
				const data = new Uint8Array(await file.arrayBuffer());
				for (const entry of zipEntries(data).filter((e) => isHistoryFile(e.name))) {
					if (entry.size > LIMITS.fileBytes || totalBytes + entry.size > LIMITS.totalBytes) {
						tooBig(entry.name);
						continue;
					}
					totalBytes += entry.size;
					jobs.push({
						name: entry.name,
						load: async () => {
							const bytes = readZipEntry(data, entry.name);
							if (!bytes) throw new Error("Could not read this file from the zip");
							return decoder.decode(bytes);
						},
					});
				}
			} else if (lower.endsWith(".json")) {
				if (file.size > LIMITS.fileBytes || totalBytes + file.size > LIMITS.totalBytes) {
					tooBig(file.name);
					continue;
				}
				totalBytes += file.size;
				jobs.push({ name: file.name, load: () => file.text() });
			}
		}
		results.push(...skipped);
		if (jobs.length === 0 && skipped.length) {
			post({ type: "error", message: "These files are larger than any real Spotify export, so they were not imported." });
			return;
		}
		if (jobs.length === 0) {
			post({ type: "error", message: "No streaming history files found. Choose the .zip from Spotify or the StreamingHistory / Streaming_History_Audio .json files inside it." });
			return;
		}

		for (let i = 0; i < jobs.length; i++) {
			const job = jobs[i];
			post({ type: "progress", file: job.name.split("/").pop() ?? job.name, index: i, count: jobs.length, plays: builder.added });
			const short = job.name.split("/").pop() ?? job.name;
			try {
				const records: unknown = JSON.parse(await job.load());
				results.push(ingestRecords(short, records, builder));
			} catch (err) {
				// One unreadable file never aborts the rest of the import.
				results.push({ name: short, kind: "unknown", added: 0, duplicates: 0, podcasts: 0, ignored: 0, error: err instanceof Error ? err.message : "Unreadable file" });
			}
		}

		const byKind = new Map<string, number>();
		for (const r of results) if (r.kind !== "unknown") byKind.set(r.kind, (byKind.get(r.kind) ?? 0) + r.added);
		if (builder.netAdded === 0 && builder.replaced === 0 && !results.some((r) => r.kind !== "unknown")) {
			post({ type: "error", message: "No listening history was found in these files. Choose the .zip from Spotify or the StreamingHistory / Streaming_History_Audio .json files inside it." });
			return;
		}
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
