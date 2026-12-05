/**
 * localStorage that never throws (private mode, a full quota, storage turned off), and that holds
 * for the rest of the session whatever localStorage refused. The app then reads back what it
 * wrote, not an older value or none: a refreshed sign-in, or on the desktop the settings put back
 * from the copy the shell keeps (`keptState.ts`), whose start-up would otherwise find nothing to
 * put them in. `storage.ts` and `keptState.ts` both go through it.
 */

/** Values localStorage refused (`null`: a removal it refused). */
const refused = new Map<string, string | null>();

export function getLocal(key: string): string | null {
	if (refused.has(key)) return refused.get(key) ?? null;
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}

/** Store a value. False: localStorage refused it, and it lasts only as long as this session. */
export function setLocal(key: string, value: string): boolean {
	try {
		localStorage.setItem(key, value);
		refused.delete(key);
		return true;
	} catch {
		refused.set(key, value);
		return false;
	}
}

export function removeLocal(key: string): void {
	try {
		localStorage.removeItem(key);
		refused.delete(key);
	} catch {
		refused.set(key, null);
	}
}

/** Every key with a value: those localStorage holds, and those it refused. */
export function localKeys(): string[] {
	const keys = new Set<string>();
	try {
		for (let i = 0; i < localStorage.length; i++) {
			const key = localStorage.key(i);
			if (key !== null) keys.add(key);
		}
	} catch {
		/* storage turned off: only what this session holds */
	}
	for (const [key, value] of refused) {
		if (value === null) keys.delete(key);
		else keys.add(key);
	}
	return [...keys];
}

/** Something written this session never reached localStorage, which is behind the app. */
export function localBehind(): boolean {
	return refused.size > 0;
}

if (typeof window !== "undefined") {
	// Another tab managed to write the key (the event fires only in the other tabs): its value is
	// newer than the one this tab couldn't store. Registered before any store follows other tabs
	// (this module loads first), so they read the other tab's value.
	window.addEventListener("storage", (event) => {
		try {
			if (event.storageArea !== null && event.storageArea !== localStorage) return;
		} catch {
			return;
		}
		if (event.key === null) refused.clear();
		else refused.delete(event.key);
	});
}

/** Tests only: forget what localStorage refused. */
export function resetWebStorageForTests(): void {
	refused.clear();
}
