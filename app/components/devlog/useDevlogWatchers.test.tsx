import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { clearDevlog, getDevlog, log } from "../../lib/devlog";
import { useAuth } from "../../spotify/auth";
import { useDevlogWatchers } from "./useDevlogWatchers";

const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>;
const signedIn = () =>
	useAuth.setState({
		status: "signed-in",
		tokens: { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000, scope: "" },
	});
const text = () => JSON.stringify(getDevlog());

afterEach(() => {
	useAuth.setState({ status: "signed-out", tokens: null });
	clearDevlog();
});

describe("the developer log across sessions", () => {
	it("forgets a signed-in account's entries when its session ends, so the next person can't read them", () => {
		signedIn();
		renderHook(() => useDevlogWatchers(), { wrapper });
		log({
			kind: "api",
			source: "spotify",
			message: "GET /v1/me/playlists → 200",
			data: { response: { body: { items: [{ name: "Secret diary playlist" }] } } },
		});
		expect(text()).toContain("Secret diary playlist");
		act(() => useAuth.setState({ status: "signed-out", tokens: null }));
		expect(text()).not.toContain("Secret diary playlist");
		expect(getDevlog().at(-1)?.message).toMatch(/signed-in → signed-out .*cleared/);
	});

	it("keeps them when switching accounts or signing in again (the same person, mid-task)", () => {
		signedIn();
		renderHook(() => useDevlogWatchers(), { wrapper });
		log({ kind: "info", source: "test", message: "kept entry" });
		act(() => useAuth.setState({ status: "signing-in" }));
		act(() => signedIn());
		expect(text()).toContain("kept entry");
	});
});
