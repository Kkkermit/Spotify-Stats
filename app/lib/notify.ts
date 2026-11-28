import { create } from "zustand";

export type ToastTone = "info" | "success" | "error";

export interface Toast {
	id: number;
	title: string;
	description?: string;
	tone: ToastTone;
	action?: { label: string; run: () => void };
}

interface ToastStore {
	toasts: Toast[];
	push: (t: Omit<Toast, "id">) => number;
	dismiss: (id: number) => void;
}

let nextId = 1;

export const useToasts = create<ToastStore>()((set) => ({
	toasts: [],
	push: (t) => {
		const id = nextId++;
		set((s) => ({ toasts: [...s.toasts.slice(-3), { ...t, id }] }));
		window.setTimeout(() => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })), t.action ? 8000 : 4500);
		return id;
	},
	dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })),
}));

export function toast(title: string, options: { description?: string; tone?: ToastTone; action?: Toast["action"] } = {}): number {
	return useToasts.getState().push({ title, description: options.description, tone: options.tone ?? "info", action: options.action });
}

/** Polite screen-reader announcements (route changes, player actions). */
interface AnnounceStore {
	message: string;
	announce: (message: string) => void;
}

export const useAnnouncer = create<AnnounceStore>()((set) => ({
	message: "",
	announce: (message) => {
		set({ message: "" });
		window.setTimeout(() => set({ message }), 50);
	},
}));

export const announce = (message: string) => useAnnouncer.getState().announce(message);
