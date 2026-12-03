import "@testing-library/jest-dom/vitest";
import "fake-indexeddb/auto";
import { cleanup, configure } from "@testing-library/react";
import { afterEach, vi } from "vitest";

// findBy* and waitFor give up after 1 s by default. The demo API answers each request after a
// simulated 60-200 ms of network, and a page can take a few of them in a row: on a busy machine
// (a CI runner, the whole suite at once) that passed 1 s. Waiting longer costs nothing when the
// element turns up, only when a test is failing anyway.
configure({ asyncUtilTimeout: 5_000 });

afterEach(() => {
	cleanup();
	localStorage.clear();
	sessionStorage.clear();
});

// jsdom does not implement matchMedia; components read it for reduced-motion / colour scheme.
if (!window.matchMedia) {
	Object.defineProperty(window, "matchMedia", {
		writable: true,
		value: vi.fn().mockImplementation((query: string) => ({
			matches: false,
			media: query,
			onchange: null,
			addListener: vi.fn(),
			removeListener: vi.fn(),
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
			dispatchEvent: vi.fn(),
		})),
	});
}

// IntersectionObserver / ResizeObserver are used by virtualised lists and lazy images.
class NoopObserver {
	observe() {}
	unobserve() {}
	disconnect() {}
	takeRecords() {
		return [];
	}
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IntersectionObserver ??= NoopObserver;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).ResizeObserver ??= NoopObserver;

window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;

// jsdom has no <dialog> modal support.
if (typeof HTMLDialogElement !== "undefined" && !HTMLDialogElement.prototype.showModal) {
	HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
		this.open = true;
	};
	HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
		this.open = false;
		this.dispatchEvent(new Event("close"));
	};
}

// jsdom has no element scrolling.
Element.prototype.scrollTo ??= function scrollTo() {};
Element.prototype.scrollIntoView ??= function scrollIntoView() {};
