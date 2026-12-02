import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDevlog, getDevlog, installDevlog, log, redactText, redactUrl, sanitize, tauriIpcCommand, useDevlogUI, withoutHome } from "./devlog";
import { toast, useToasts } from "./notify";

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("keeping secrets out", () => {
	it("masks tokens, codes and verifiers in URLs", () => {
		const u = redactUrl("http://127.0.0.1:43821/callback?code=AQDsecret&state=abc123&other=1");
		expect(u).not.toMatch(/AQDsecret|abc123/);
		expect(u).toContain("other=1");
		expect(redactUrl("/v1/me/player?device_id=1")).toBe("/v1/me/player?device_id=1");
	});

	it("masks secret fields and bearer tokens anywhere in data", () => {
		const out = sanitize({
			access_token: "BQD123",
			refresh_token: "AQB456",
			nested: { code_verifier: "v", headers: { Authorization: "Bearer BQD123" } },
			note: "Bearer abc.def",
			list: [{ token: "x" }],
		});
		const text = JSON.stringify(out);
		expect(text).not.toMatch(/BQD123|AQB456|abc\.def/);
		expect(text).toContain("•••");
		expect(sanitize(new URLSearchParams("grant_type=refresh_token&refresh_token=AQB&client_id=c"))).toEqual({ grant_type: "refresh_token", refresh_token: "•••", client_id: "c" });
	});

	it("masks camelCase secret fields and the desktop sign-in state", () => {
		// platform.ts logs every desktop command with its arguments, oauth_listen's included.
		const text = JSON.stringify(sanitize({ accessToken: "BQD1", refreshToken: "AQB2", codeVerifier: "ver3", clientSecret: "sec4", args: { port: 43821, expectedState: "st5" } }));
		expect(text).not.toMatch(/BQD1|AQB2|ver3|sec4|st5/);
		expect(text).toContain("43821");
	});

	it("masks a secret field whatever its value holds", () => {
		const text = JSON.stringify(sanitize({ token: ["abc1"], code: { value: "abc2" }, authorization: undefined, state: false }));
		expect(text).not.toMatch(/abc1|abc2/);
		expect(sanitize({ state: false })).toEqual({ state: false });
	});

	it("masks secrets inside free text: strings, error messages, fragments and unparseable URLs", () => {
		const text = JSON.stringify(
			sanitize({
				note: "Redirected to http://127.0.0.1:43821/callback?code=AQD1&state=st2",
				header: "Authorization: Bearer BQD3",
				body: '{"access_token": "BQD4", "expires_in": 3600}',
				error: new Error("Token request failed: grant_type=authorization_code&code=AQD5&code_verifier=ver6"),
			}),
		);
		expect(text).not.toMatch(/AQD1|st2|BQD3|BQD4|AQD5|ver6/);
		expect(text).toContain("expires_in");
		expect(text).toContain("grant_type=authorization_code");
		expect(redactUrl("http://[bad?code=AQD7")).not.toContain("AQD7");
		expect(redactUrl("https://app.example/#access_token=BQD8&token_type=Bearer")).not.toContain("BQD8");
	});

	it("shows a home folder as ~, so a shared path doesn't carry the account name", () => {
		expect(withoutHome("/home/alice/.local/share/com.kkkermit.spotifystats/listening-history.sqlite3")).toBe("~/.local/share/com.kkkermit.spotifystats/listening-history.sqlite3");
		expect(withoutHome("/Users/Bob Smith/Library/Application Support/x.sqlite3")).toBe("~/Library/Application Support/x.sqlite3");
		expect(withoutHome("C:\\Users\\carol\\AppData\\Roaming\\x.sqlite3")).toBe("~\\AppData\\Roaming\\x.sqlite3");
		expect(withoutHome("D:/Users/dave/x")).toBe("~/x");
		expect(withoutHome("/var/lib/statsify/x")).toBe("/var/lib/statsify/x");
	});

	it("stays fast on crafted text", () => {
		for (const text of ["&a".repeat(50_000), `&${"a".repeat(100_000)}`, `"a"${" ".repeat(100_000)}`, `"code":"${"\\".repeat(100_000)}`, `Bearer${" ".repeat(100_000)}x`]) {
			const started = performance.now();
			redactText(text);
			expect(performance.now() - started).toBeLessThan(200);
		}
	});

	it("copies a value that appears twice instead of calling it a loop", () => {
		const shared = { name: "a" };
		expect(sanitize({ first: shared, second: shared })).toEqual({ first: { name: "a" }, second: { name: "a" } });
	});

	it("keeps data small: long text, long lists, binary and loops are summarised", () => {
		const loop: Record<string, unknown> = { name: "a" };
		loop.self = loop;
		const out = sanitize({ text: "x".repeat(5_000), list: Array.from({ length: 100 }, (_, i) => i), bin: new Uint8Array(2048), loop }) as Record<string, unknown>;
		expect(String(out.text)).toMatch(/… \(5000 chars\)$/);
		expect((out.list as unknown[]).length).toBe(26);
		expect(out.bin).toBe("[Uint8Array, 2048 bytes]");
		expect((out.loop as Record<string, unknown>).self).toBe("[circular]");
	});
});

describe("the log", () => {
	beforeEach(() => clearDevlog());

	it("holds a bounded number of entries, oldest dropped first", () => {
		for (let i = 0; i < 1_700; i++) log({ kind: "info", source: "test", message: `entry ${i}` });
		const entries = getDevlog();
		expect(entries.length).toBeLessThanOrEqual(1_500);
		expect(entries.at(-1)?.message).toBe("entry 1699");
	});

	it("shrinks a huge payload but keeps its shape readable", () => {
		log({ kind: "api", source: "test", message: "big", data: { items: Array.from({ length: 25 }, () => "y".repeat(590)) } });
		const data = getDevlog().at(-1)?.data as { items: string[] };
		expect(JSON.stringify(data).length).toBeLessThanOrEqual(8_000);
		expect(data.items.length).toBeLessThan(25);
		expect(data.items.at(-1)).toMatch(/more$/);
		expect(data.items[0]).toMatch(/\(590 chars\)$/);
	});
});

// One fetch stand-in for the whole file: the log wraps fetch once, when it's installed.
const fetchMock = vi.fn<typeof fetch>();

describe("capturing", () => {
	beforeAll(() => {
		window.fetch = fetchMock as unknown as typeof fetch;
		installDevlog();
	});
	beforeEach(() => {
		clearDevlog();
		fetchMock.mockReset();
	});

	it("keeps console errors and warnings (they still print)", () => {
		const spy = vi.spyOn(console, "error");
		console.error("Something broke", new Error("boom"));
		console.warn("Careful");
		const [err, warn] = getDevlog().slice(-2);
		expect(err).toMatchObject({ kind: "error", source: "console", message: "Something broke Error: boom" });
		expect(warn).toMatchObject({ kind: "warn", message: "Careful" });
		expect(spy).toHaveBeenCalled();
	});

	it("masks secrets in console messages and toasts", () => {
		console.warn("No route matches /callback?code=AQDcode&state=st4te");
		toast("Couldn't refresh", { description: "Header was Bearer BQDtoken", tone: "error" });
		const text = JSON.stringify(getDevlog().slice(-2));
		expect(text).not.toMatch(/AQDcode|st4te|BQDtoken/);
		expect(text).toContain("No route matches /callback?code=•••");
	});

	it("logs every request with status and timing, without the Authorization header", async () => {
		fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ items: [1, 2], access_token: "BQDsecret" }), { status: 200, headers: { "content-type": "application/json" } }));
		const res = await window.fetch("https://api.spotify.com/v1/me/top/tracks?limit=50", { headers: { Authorization: "Bearer BQDsecret" } });
		expect((await res.json()).items).toEqual([1, 2]); // the caller's response is untouched
		await flush();
		const e = getDevlog().at(-1)!;
		expect(e).toMatchObject({ kind: "api", source: "spotify", method: "GET", status: 200, ok: true });
		expect(e.message).toBe("GET https://api.spotify.com/v1/me/top/tracks?limit=50 → 200");
		expect(typeof e.ms).toBe("number");
		expect(JSON.stringify(e)).not.toContain("BQDsecret");
	});

	it("masks the sign-in token request's form body and logs failures", async () => {
		fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400, headers: { "content-type": "application/json" } }));
		await window.fetch("https://accounts.spotify.com/api/token", { method: "POST", body: "grant_type=authorization_code&code=AQDcode&code_verifier=verif&client_id=c" });
		await flush();
		const e = getDevlog().at(-1)!;
		expect(e).toMatchObject({ source: "spotify sign-in", status: 400, ok: false });
		expect(JSON.stringify(e)).not.toMatch(/AQDcode|verif"/);

		fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
		await expect(window.fetch("https://lrclib.net/api/get?track_name=x")).rejects.toThrow("Failed to fetch");
		expect(getDevlog().at(-1)).toMatchObject({ kind: "api", source: "lrclib", status: "network error", ok: false });
	});

	it("stops reading its copy of a huge answer early, so a caller's own size limit still holds", async () => {
		// A lyrics answer far too big, with no Content-Length: lrclib.ts gives up after 2 MB, and
		// the log's copy must not go on downloading the rest.
		const chunk = new TextEncoder().encode(`"${"x".repeat(65_534)}"`);
		let pulls = 0;
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				pulls++;
				if (pulls > 400) controller.close();
				else controller.enqueue(chunk);
			},
		});
		fetchMock.mockResolvedValueOnce(new Response(body, { status: 200, headers: { "content-type": "application/json" } }));
		const res = await window.fetch("https://lrclib.net/api/search?q=x");
		await res.body!.cancel();
		await vi.waitFor(() => expect(getDevlog().at(-1)).toMatchObject({ source: "lrclib", status: 200 }));
		expect(pulls).toBeLessThan(40);
		expect(JSON.stringify(getDevlog().at(-1)!.data)).toContain("more than 512,000 characters");
	});

	it("names a request's source by its exact host, not by how the host ends", async () => {
		fetchMock.mockImplementation(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
		await window.fetch("https://www.lrclib.net/api/get");
		await window.fetch("https://evil-lrclib.net/api/get");
		await flush();
		expect(getDevlog().slice(-2).map((e) => e.source)).toEqual(["lrclib", "evil-lrclib.net"]);
	});

	it("error toasts offer Details, which opens the log on its Errors tab", () => {
		toast("Couldn't save", { tone: "error" });
		const t = useToasts.getState().toasts.at(-1)!;
		expect(t.action?.label).toBe("Details");
		t.action!.run();
		expect(useDevlogUI.getState()).toMatchObject({ open: true, tab: "errors" });
		expect(getDevlog().at(-1)).toMatchObject({ kind: "error", source: "toast", message: "Couldn't save" });
	});
});

describe("desktop calls", () => {
	beforeEach(() => {
		clearDevlog();
		fetchMock.mockReset();
	});

	it("recognises the desktop bridge's addresses", () => {
		expect(tauriIpcCommand("http://ipc.localhost/plugin%3Awindow%7Cset_effects")).toBe("plugin:window|set_effects");
		expect(tauriIpcCommand("ipc://localhost/history_load")).toBe("history_load");
		expect(tauriIpcCommand("https://api.spotify.com/v1/me")).toBeNull();
	});

	it("logs Tauri's own calls once, on the Desktop tab, and refusals as errors", async () => {
		fetchMock.mockResolvedValueOnce(new Response("null", { status: 200, headers: { "Tauri-Response": "ok", "content-type": "application/json" } }));
		await window.fetch("http://ipc.localhost/plugin%3Awindow%7Cset_effects", { method: "POST" });
		fetchMock.mockResolvedValueOnce(new Response('"Command plugin:window|internal_toggle_maximize not allowed by ACL"', { status: 200, headers: { "Tauri-Response": "error" } }));
		await window.fetch("http://ipc.localhost/plugin%3Awindow%7Cinternal_toggle_maximize", { method: "POST" });
		await flush();
		const [ok, refused] = getDevlog().slice(-2);
		expect(ok).toMatchObject({ kind: "ipc", source: "desktop", message: "plugin:window|set_effects → ok", ok: true });
		expect(refused).toMatchObject({ kind: "ipc", ok: false, message: "plugin:window|internal_toggle_maximize → Command plugin:window|internal_toggle_maximize not allowed by ACL" });
		expect(getDevlog().some((e) => e.kind === "api")).toBe(false);
	});

	it("leaves the app's own commands (logged with their arguments elsewhere) and event bookkeeping out", async () => {
		fetchMock.mockResolvedValue(new Response("null", { status: 200, headers: { "Tauri-Response": "ok" } }));
		await window.fetch("http://ipc.localhost/set_tray_tooltip", { method: "POST", body: '{"text":"x"}' });
		await window.fetch("http://ipc.localhost/plugin%3Aevent%7Clisten", { method: "POST" });
		await flush();
		expect(getDevlog()).toEqual([]);
	});
});
