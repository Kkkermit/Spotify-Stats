import { afterEach, describe, expect, it, vi } from "vitest";

const onLine = Object.getOwnPropertyDescriptor(Navigator.prototype, "onLine");

afterEach(() => {
	if (onLine) Object.defineProperty(Navigator.prototype, "onLine", onLine);
	vi.resetModules();
});

/** The query layer as a fresh start with the network as `online` says. */
async function startWith(online: boolean) {
	Object.defineProperty(Navigator.prototype, "onLine", { get: () => online, configurable: true });
	vi.resetModules();
	const { onlineManager } = await import("@tanstack/react-query");
	await import("./queries");
	return onlineManager;
}

describe("the query layer's network state", () => {
	it("starts offline when the app starts without a network, so it hears the network come back", async () => {
		const onlineManager = await startWith(false);
		expect(onlineManager.isOnline()).toBe(false);
		const heard = vi.fn();
		const stop = onlineManager.subscribe(heard);
		window.dispatchEvent(new Event("online"));
		expect(heard).toHaveBeenCalledWith(true);
		stop();
	});

	it("starts online otherwise", async () => {
		expect((await startWith(true)).isOnline()).toBe(true);
	});
});
