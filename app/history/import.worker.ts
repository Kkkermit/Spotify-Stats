/// <reference lib="webworker" />
/**
 * Parses Spotify data exports off the main thread. Zips are read one entry at a time so
 * peak memory is a single JSON file, not the whole archive.
 */
import { DatasetBuilder, type Dataset } from "./dataset";
import { emptyResult, importSources, ingestRecords, isHistoryFile, LIMITS, readZipEntry, TooManyEntriesError, zipEntries, type FileResult, type ZipEntry } from "./parse";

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
const NOT_FOUND_HINT = "Choose the .zip from Spotify or the StreamingHistory / Streaming_History_Audio .json files inside it.";
const NOT_JSON = "Damaged or incomplete file";
const NOT_A_ZIP = "Damaged or incomplete zip";

interface Job {
	/** File name without the folders a zip keeps it in. */
	name: string;
	load: () => Promise<string>;
}

/**
 * Expand zips into one job per history file, enforcing the size and count limits before reading
 * any. Files that can't be read at all come back as `refused`, with the reason.
 */
async function collectJobs(files: File[]): Promise<{ jobs: Job[]; refused: FileResult[] }> {
	const jobs: Job[] = [];
	const refused: FileResult[] = [];
	let totalBytes = 0;
	let tooMany = 0;
	const fits = (name: string, size: number, limit: number) => {
		if (jobs.length >= LIMITS.historyFiles) {
			tooMany++;
			return false;
		}
		if (size > limit || totalBytes + size > LIMITS.totalBytes) {
			refused.push(emptyResult(name, "File is too large to import"));
			return false;
		}
		totalBytes += size;
		return true;
	};
	for (const file of files) {
		const lower = file.name.toLowerCase();
		if (lower.endsWith(".zip")) {
			if (file.size > LIMITS.totalBytes) {
				refused.push(emptyResult(file.name, "File is too large to import"));
				continue;
			}
			const data = new Uint8Array(await file.arrayBuffer());
			let entries: ZipEntry[];
			try {
				entries = zipEntries(data);
			} catch (err) {
				// One unreadable zip never stops the other files.
				refused.push(emptyResult(file.name, err instanceof TooManyEntriesError ? err.message : NOT_A_ZIP));
				continue;
			}
			for (const entry of entries.filter((e) => isHistoryFile(e.name))) {
				if (!fits(entry.name, entry.size, LIMITS.fileBytes)) continue;
				jobs.push({
					name: entry.name.split("/").pop() ?? entry.name,
					load: async () => {
						const bytes = readZipEntry(data, entry.name);
						if (!bytes) throw new Error("Could not read this file from the zip");
						return decoder.decode(bytes);
					},
				});
			}
		} else if (lower.endsWith(".json") && fits(file.name, file.size, LIMITS.fileBytes)) {
			jobs.push({ name: file.name.split("/").pop() ?? file.name, load: () => file.text() });
		}
	}
	if (tooMany) refused.push(emptyResult(`${tooMany.toLocaleString()} more ${tooMany === 1 ? "file" : "files"}`, `Not imported: one import reads up to ${LIMITS.historyFiles} files`));
	// Extended history first, Account data ("StreamingHistory…") after: a play in both is then kept
	// with the extended history's details, and Account data's copy counts as already there.
	const isAccountData = (job: Job) => (/^StreamingHistory/i.test(job.name) ? 1 : 0);
	jobs.sort((a, b) => isAccountData(a) - isAccountData(b));
	return { jobs, refused };
}

self.onmessage = async (event: MessageEvent<ImportRequest>) => {
	// A dedicated worker's messages come from the page that started it and carry no origin.
	// Anything with another origin didn't, so it is ignored rather than parsed.
	if (event.origin && event.origin !== self.location.origin) return;
	try {
		const { files, base } = event.data;
		const { jobs, refused } = await collectJobs(files);
		if (jobs.length === 0) {
			const message = refused.length ? `Nothing was imported. ${refused[0].name}: ${refused[0].error}.` : `No streaming history files found. ${NOT_FOUND_HINT}`;
			post({ type: "error", message });
			return;
		}

		const builder = new DatasetBuilder(base);
		const results: FileResult[] = [...refused];
		for (const [index, job] of jobs.entries()) {
			post({ type: "progress", file: job.name, index, count: jobs.length, plays: builder.added });
			try {
				const records: unknown = JSON.parse(await job.load());
				results.push(ingestRecords(job.name, records, builder));
			} catch (err) {
				// One unreadable file never aborts the rest of the import. The parser's own message
				// ("Expected property name at position 1") means nothing to the person importing.
				results.push(emptyResult(job.name, err instanceof SyntaxError ? NOT_JSON : err instanceof Error ? err.message : "Unreadable file"));
			}
		}

		if (builder.netAdded === 0 && builder.replaced === 0 && !results.some((r) => r.kind !== "unknown")) {
			post({ type: "error", message: `No listening history was found in these files. ${NOT_FOUND_HINT}` });
			return;
		}
		for (const source of importSources(results, Date.now())) builder.addSource(source);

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
