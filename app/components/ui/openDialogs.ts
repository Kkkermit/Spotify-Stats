/**
 * Which of the app's dialogs (ui/Dialog.tsx) are open. A modal dialog sits in the browser's top
 * layer, above anything else on the page whatever its z-index, and makes the rest of the page
 * inert (hidden from screen readers too): app-wide layers such as toasts render into the dialog
 * on top meanwhile, or nobody would see or hear them.
 */
import { useSyncExternalStore } from "react";

/** The open dialogs, in the order they opened. */
let open: readonly HTMLDialogElement[] = [];
const listeners = new Set<() => void>();

function set(next: readonly HTMLDialogElement[]) {
	open = next;
	listeners.forEach((listener) => listener());
}

/** Note a dialog as open; the returned function notes it closed (or gone). */
export function dialogOpened(dialog: HTMLDialogElement): () => void {
	set([...open.filter((d) => d !== dialog), dialog]);
	return () => set(open.filter((d) => d !== dialog));
}

/**
 * The dialog on top, while one is open. A dialog closed with Esc leaves the top layer at once but
 * is only reported closed a moment later, so one the browser has already closed doesn't count: a
 * layer drawn into it in that moment (a right-click menu) would be hidden with it.
 */
export function topDialog(): HTMLDialogElement | null {
	return open.findLast((d) => d.open) ?? null;
}

/** topDialog(), kept up to date. */
export function useTopDialog(): HTMLDialogElement | null {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		topDialog,
		() => null,
	);
}
