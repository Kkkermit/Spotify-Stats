import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { enterDemo, signOut } from "./auth";
import { getMyPlaylists } from "./endpoints";
import { usePlaylistItems } from "./queries";

afterEach(() => signOut());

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
