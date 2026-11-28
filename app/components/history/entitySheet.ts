import { create } from "zustand";
import type { EntityRef } from "../../analytics/entities";
import type { Range } from "../../analytics/history";

export interface SheetEntry {
	ref: EntityRef;
	/** The period it was opened from (its totals are shown alongside all-time ones). */
	range?: Range;
	/** How that period reads, e.g. "Last month". */
	rangeLabel?: string;
}

interface SheetStore {
	stack: SheetEntry[];
	open: (entry: SheetEntry) => void;
	/** Open another item from inside the sheet; Back returns to the previous one. */
	push: (entry: SheetEntry) => void;
	back: () => void;
	close: () => void;
}

/** The song / artist / album detail view, shown over any page. */
export const useEntitySheet = create<SheetStore>()((set) => ({
	stack: [],
	open: (entry) => set({ stack: [entry] }),
	push: (entry) => set((s) => ({ stack: [...s.stack.slice(-9), entry] })),
	back: () => set((s) => ({ stack: s.stack.slice(0, -1) })),
	close: () => set({ stack: [] }),
}));

export const openEntity = (entry: SheetEntry) => useEntitySheet.getState().open(entry);
