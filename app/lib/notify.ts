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
	/**
	 * While the pointer is over the toasts or keyboard focus is in one, none of them times out;
	 * on release each gets its full time again. Someone reading slowly, or tabbing to a toast's
	 * button, never has it vanish under them (WCAG 2.2.1).
	 */
	hold: (held: boolean) => void;
}

let nextId = 1;
/** How long each toast stays, and its pending removal (none while held). */
const lifetimes = new Map<number, { ms: number; timer: number | undefined }>();
let held = false;

export const useToasts = create<ToastStore>()((set) => {
	const remove = (id: number) => {
		window.clearTimeout(lifetimes.get(id)?.timer);
		lifetimes.delete(id);
		set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) }));
	};
	const schedule = (id: number) => {
		const life = lifetimes.get(id);
		if (!life) return;
		window.clearTimeout(life.timer);
		life.timer = held ? undefined : window.setTimeout(() => remove(id), life.ms);
	};
	return {
		toasts: [],
		push: (t) => {
			const id = nextId++;
			set((s) => {
				// The oldest makes room: at most four at a time.
				for (const old of s.toasts.slice(0, -3)) {
					window.clearTimeout(lifetimes.get(old.id)?.timer);
					lifetimes.delete(old.id);
				}
				return { toasts: [...s.toasts.slice(-3), { ...t, id }] };
			});
			lifetimes.set(id, { ms: t.action ? 8000 : 4500, timer: undefined });
			schedule(id);
			return id;
		},
		dismiss: remove,
		hold: (next) => {
			if (held === next) return;
			held = next;
			for (const id of lifetimes.keys()) schedule(id);
		},
	};
});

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
