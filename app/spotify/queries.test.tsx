import { onlineManager, QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { enterDemo, signOut } from "./auth";
import { SpotifyError } from "./client";
import { getMyPlaylists } from "./endpoints";
import { queryClient, usePlaylistItems } from "./queries";

afterEach(() => signOut());

describe("queryClient", () => {
	it("doesn't retry a rate-limited request the client already gave up on", () => {
		const retry = queryClient.getDefaultOptions().queries?.retry;
		if (typeof retry !== "function") throw new Error("expected a retry function");
		expect(retry(0, new SpotifyError("API rate limit exceeded", 429, "rate_limited"))).toBe(false);
		expect(retry(0, new SpotifyError("Bad gateway", 502, "server"))).toBe(true);
	});

	it("still asks while the browser says it's offline (the demo needs no network), and asks again when it's back", async () => {
		queryClient.mount();
		onlineManager.setOnline(false);
		const queryFn = vi.fn().mockRejectedValueOnce(new SpotifyError("Can't reach Spotify.", 0, "network")).mockResolvedValue("loaded");
		const observer = new QueryObserver(queryClient, { queryKey: ["test", "offline"], queryFn, retry: false });
		const unsubscribe = observer.subscribe(() => undefined);
		try {
			// An error with a Retry button, not a skeleton that waits for the network forever.
			await waitFor(() => expect(observer.getCurrentResult().status).toBe("error"));
			onlineManager.setOnline(true);
			await waitFor(() => expect(observer.getCurrentResult().data).toBe("loaded"));
		} finally {
			unsubscribe();
			onlineManager.setOnline(true);
			queryClient.unmount();
			queryClient.clear();
		}
	});
});

describe("usePlaylistItems", () => {
	it("starts another playlist's progress from zero, not where the last one finished", async () => {
		enterDemo();
		const [first, second] = await getMyPlaylists();
		const client = new QueryClient();
		const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
		const { result, rerender } = renderHook(({ id }) => usePlaylistItems(id), { wrapper, initialProps: { id: first.id } });
		await waitFor(() => expect(result.current.isSuccess).toBe(true), { timeout: 5_000 });
		expect(result.current.progress.loaded).toBe(first.trackCount);

		rerender({ id: second.id });
		expect(result.current.isPending).toBe(true);
		expect(result.current.progress).toMatchObject({ loaded: 0, total: null });
		client.clear();
	});
});
