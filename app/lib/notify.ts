import { create } from "zustand";
import { log, openDevlog } from "./devlog";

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
	const tone = options.tone ?? "info";
	log({ kind: tone === "error" ? "error" : "event", source: "toast", message: options.description ? `${title}: ${options.description}` : title });
	// Errors can be looked into: "Details" opens the developer log on its Errors tab.
	const action = options.action ?? (tone === "error" ? { label: "Details", run: () => openDevlog("errors") } : undefined);
	return useToasts.getState().push({ title, description: options.description, tone, action });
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
