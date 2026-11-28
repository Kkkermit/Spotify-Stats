/**
 * The active listening-history dataset for the signed-in account (or the demo).
 * Loaded from IndexedDB once per session; imports and syncs replace it atomically.
 */
import { create } from "zustand";
import { emptyDataset, type Dataset } from "./dataset";
import { deleteDataset, loadDataset, saveDataset } from "./db";
import type { FileResult } from "./parse";
import type { ImportMessage, ImportRequest } from "./import.worker";

type Status = "idle" | "loading" | "ready";

interface HistoryStore {
	owner: string | null;
	dataset: Dataset | null;
	status: Status;
	load: (owner: string) => Promise<void>;
	replace: (ds: Dataset) => Promise<void>;
	clear: () => Promise<void>;
	reset: () => void;
}

export const useHistory = create<HistoryStore>()((set, get) => ({
	owner: null,
	dataset: null,
	status: "idle",
	load: async (owner) => {
		if (get().owner === owner && get().status !== "idle") return;
		set({ owner, status: "loading", dataset: null });
		let ds = await loadDataset(owner);
		if (!ds && owner === "demo") {
			const { generateDemoDataset } = await import("./demoHistory");
			ds = generateDemoDataset();
			await saveDataset(ds).catch(() => undefined);
		}
		if (get().owner === owner) set({ dataset: ds, status: "ready" });
	},
	replace: async (ds) => {
		await saveDataset(ds);
		set({ dataset: ds, owner: ds.owner, status: "ready" });
	},
	clear: async () => {
		const owner = get().owner;
		if (owner) await deleteDataset(owner);
		set({ dataset: null, status: "ready" });
	},
	reset: () => set({ owner: null, dataset: null, status: "idle" }),
}));

export interface ImportProgress {
	file: string;
	index: number;
	count: number;
	plays: number;
}

/** Run an import in a Web Worker and persist the merged dataset. */
export function importFiles(
	files: File[],
	owner: string,
	onProgress: (p: ImportProgress) => void,
): Promise<{ dataset: Dataset; results: FileResult[] }> {
	const base = useHistory.getState().dataset ?? emptyDataset(owner);
	return new Promise((resolve, reject) => {
		const worker = new Worker(new URL("./import.worker.ts", import.meta.url), { type: "module" });
		worker.onmessage = async (event: MessageEvent<ImportMessage>) => {
			const msg = event.data;
			if (msg.type === "progress") onProgress(msg);
			else if (msg.type === "error") {
				worker.terminate();
				reject(new Error(msg.message));
			} else {
				worker.terminate();
				try {
					await useHistory.getState().replace(msg.dataset);
					resolve({ dataset: msg.dataset, results: msg.results });
				} catch (err) {
					reject(err);
				}
			}
		};
		worker.onerror = (event) => {
			worker.terminate();
			reject(new Error(event.message || "Import worker crashed"));
		};
		const request: ImportRequest = { files, base };
		worker.postMessage(request);
	});
}
