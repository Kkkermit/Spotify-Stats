/**
 * The active listening-history dataset for the signed-in account (or the demo).
 *
 * Concurrency rules (imports, syncs and deletes can overlap with sign-out/account switches):
 * - `load()` returns the in-flight load, so callers never mistake "still loading" for "empty".
 * - Every write goes through `mutate()`, which runs writes one at a time, applies them to the
 *   dataset as it is when the write starts, and refuses to commit if the session changed. If
 *   another tab saved the history meanwhile, the write starts again from what that tab saved.
 * - `reset()` (session change) bumps an epoch and terminates a running import worker.
 */
import { create } from "zustand";
import { emptyDataset, isValidDataset, type Dataset } from "./dataset";
import { deleteDataset, HistoryChangedError, loadDataset, saveDataset } from "./storage";
import type { FileResult } from "./parse";
import type { ImportMessage, ImportRequest } from "./import.worker";

type Status = "idle" | "loading" | "ready";

interface HistoryStore {
	owner: string | null;
	dataset: Dataset | null;
	status: Status;
	/** Set when a stored dataset was unreadable and had to be discarded. */
	recovered: boolean;
	/** When the load in progress started (`Date.now()`), for "taking longer than usual". */
	loadingSince: number | null;
	/**
	 * Set when history storage couldn't be read at all (e.g. the database file is locked).
	 * Writes are refused until a retry succeeds, so real history is never overwritten.
	 */
	storageError: string | null;
	load: (owner: string) => Promise<void>;
	/** Try loading again after a storage error. */
	retry: () => Promise<void>;
	clear: () => Promise<void>;
	reset: () => void;
}

let epoch = 0;
let loading: { owner: string; epoch: number; promise: Promise<void> } | null = null;
let writes: Promise<unknown> = Promise.resolve();
let activeImport: { worker: Worker; reject: (err: Error) => void } | null = null;

export class StaleSessionError extends Error {
	constructor() {
		super("The session changed before this finished.");
		this.name = "StaleSessionError";
	}
}

export const useHistory = create<HistoryStore>()((set, get) => ({
	owner: null,
	dataset: null,
	status: "idle",
	recovered: false,
	loadingSince: null,
	storageError: null,
	load: (owner) => {
		const state = get();
		if (state.owner === owner && state.status === "ready") return Promise.resolve();
		if (loading && loading.owner === owner && loading.epoch === epoch) return loading.promise;
		const myEpoch = epoch;
		set({ owner, status: "loading", dataset: null, recovered: false, storageError: null, loadingSince: Date.now() });
		const promise = (async () => {
			let stored: Dataset | null;
			try {
				stored = await loadDataset(owner);
			} catch (err) {
				if (epoch === myEpoch && get().owner === owner) {
					set({ dataset: null, status: "ready", loadingSince: null, storageError: err instanceof Error ? err.message : String(err) });
				}
				return;
			}
			let ds: Dataset | null = null;
			let recovered = false;
			if (stored && isValidDataset(stored) && stored.owner === owner) ds = stored;
			else if (stored) recovered = true;
			if (!ds && owner === "demo") {
				const { generateDemoDataset } = await import("./demo");
				ds = generateDemoDataset();
				await saveDataset(ds).catch(() => undefined);
			}
			if (epoch === myEpoch && get().owner === owner) set({ dataset: ds, status: "ready", recovered, loadingSince: null });
		})().finally(() => {
			if (loading?.promise === promise) loading = null;
		});
		loading = { owner, epoch: myEpoch, promise };
		return promise;
	},
	retry: () => {
		const owner = get().owner;
		if (!owner) return Promise.resolve();
		set({ status: "idle" });
		return get().load(owner);
	},
	clear: async () => {
		const owner = get().owner;
		if (!owner) return;
		await enqueue(async () => {
			await deleteDataset(owner);
			if (get().owner === owner) set({ dataset: null, status: "ready" });
		});
	},
	reset: () => {
		epoch++;
		loading = null;
		stopActiveImport("Import cancelled because you signed out.");
		set({ owner: null, dataset: null, status: "idle", recovered: false, storageError: null, loadingSince: null });
	},
}));

function enqueue<T>(task: () => Promise<T>): Promise<T> {
	const run = writes.then(task, task);
	writes = run.catch(() => undefined);
	return run;
}

/** Identifies the current session; pass to `mutate` from work that started earlier. */
export function historySession(): number {
	return epoch;
}

/**
 * Apply a change to `owner`'s dataset. `fn` receives the latest dataset and returns the new
 * one (or null for "no change"). Throws StaleSessionError if the session changed since
 * `session` (capture it before any slow work), or if another account is active.
 */
export function mutate(
	owner: string,
	fn: (base: Dataset) => Promise<Dataset | null> | Dataset | null,
	session: number = epoch,
): Promise<Dataset | null> {
	const myEpoch = session;
	return enqueue(async () => {
		if (epoch !== myEpoch) throw new StaleSessionError();
		const active = useHistory.getState().owner;
		if (active !== null && active !== owner) throw new StaleSessionError();
		await useHistory.getState().load(owner);
		const state = useHistory.getState();
		if (epoch !== myEpoch || state.owner !== owner || state.status !== "ready") throw new StaleSessionError();
		if (state.storageError) throw new Error(`Listening history can't be saved right now: ${state.storageError}`);
		let base = state.dataset;
		for (let attempt = 1; ; attempt++) {
			const next = await fn(base ?? emptyDataset(owner));
			if (epoch !== myEpoch || useHistory.getState().owner !== owner) throw new StaleSessionError();
			if (!next) return null;
			try {
				// `base` is exactly what storage holds, so only the difference is written.
				await saveDataset(next, base);
			} catch (err) {
				if (!(err instanceof HistoryChangedError) || attempt >= 3) throw err;
				// Another tab saved this history meanwhile: show that, and make the change on top of it.
				const stored = await loadDataset(owner);
				base = stored && isValidDataset(stored) && stored.owner === owner ? stored : null;
				if (epoch !== myEpoch || useHistory.getState().owner !== owner) throw new StaleSessionError();
				useHistory.setState({ dataset: base });
				continue;
			}
			if (epoch === myEpoch && useHistory.getState().owner === owner) useHistory.setState({ dataset: next, status: "ready" });
			return next;
		}
	});
}

export interface ImportProgress {
	file: string;
	index: number;
	count: number;
	plays: number;
}

function runWorker(files: File[], base: Dataset, onProgress: (p: ImportProgress) => void): Promise<{ dataset: Dataset; results: FileResult[] }> {
	return new Promise((resolve, reject) => {
		const worker = new Worker(new URL("./import.worker.ts", import.meta.url), { type: "module" });
		const job = { worker, reject: (err: Error) => reject(err) };
		activeImport = job;
		const finish = () => {
			worker.terminate();
			if (activeImport === job) activeImport = null;
		};
		worker.onmessage = (event: MessageEvent<ImportMessage>) => {
			const msg = event.data;
			if (msg.type === "progress") onProgress(msg);
			else if (msg.type === "error") {
				finish();
				reject(new Error(msg.message));
			} else {
				finish();
				resolve({ dataset: msg.dataset, results: msg.results });
			}
		};
		worker.onerror = (event) => {
			finish();
			reject(new Error(event.message || "The import stopped unexpectedly."));
		};
		const request: ImportRequest = { files, base };
		worker.postMessage(request);
	});
}

function stopActiveImport(message: string) {
	const job = activeImport;
	activeImport = null;
	if (!job) return;
	job.worker.terminate();
	job.reject(new Error(message));
}

/** Run an import in a Web Worker and persist the merged dataset. */
export async function importFiles(
	files: File[],
	owner: string,
	onProgress: (p: ImportProgress) => void,
): Promise<{ dataset: Dataset; results: FileResult[] }> {
	let results: FileResult[] = [];
	const dataset = await mutate(owner, async (base) => {
		const out = await runWorker(files, base, onProgress);
		results = out.results;
		return out.dataset;
	});
	return { dataset: dataset ?? emptyDataset(owner), results };
}

/** Stop a running import (the dataset is left unchanged). */
export function cancelImport(): void {
	stopActiveImport("Import cancelled.");
}
