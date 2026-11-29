import { beforeEach, describe, expect, it } from "vitest";
import { MAX_PINS, sanitizeShelf, useShelfStore } from "./shelf";

const A = "user:alice";
const store = () => useShelfStore.getState();
const shelf = (account = A) => store().byAccount[account];

describe("pins and folders", () => {
	beforeEach(() => useShelfStore.setState({ byAccount: {} }));

	it(`pins up to ${MAX_PINS}, then says the sidebar is full; pinning again unpins`, () => {
		for (let i = 0; i < MAX_PINS; i++) expect(store().togglePin(A, { kind: "playlist", id: `p${i}` }, { name: `P${i}` })).toBe("pinned");
		expect(store().togglePin(A, { kind: "playlist", id: "p9" })).toBe("full");
		expect(shelf().pins).toHaveLength(MAX_PINS);
		expect(shelf().labels.p0).toEqual({ name: "P0" });
		expect(store().togglePin(A, { kind: "playlist", id: "p1" })).toBe("unpinned");
		expect(shelf().pins.map((p) => p.id)).toEqual(["p0", "p2", "p3"]);
		store().movePin(A, { kind: "playlist", id: "p3" }, -1);
		expect(shelf().pins.map((p) => p.id)).toEqual(["p0", "p3", "p2"]);
		// Dragging puts a pin at any position.
		store().movePinTo(A, { kind: "playlist", id: "p0" }, 2);
		expect(shelf().pins.map((p) => p.id)).toEqual(["p3", "p2", "p0"]);
		store().movePinTo(A, { kind: "playlist", id: "p0" }, -5);
		expect(shelf().pins.map((p) => p.id)).toEqual(["p0", "p3", "p2"]);
		store().movePinTo(A, { kind: "playlist", id: "missing" }, 0);
		expect(shelf().pins.map((p) => p.id)).toEqual(["p0", "p3", "p2"]);
	});

	it("keeps each account's shelf separate", () => {
		store().togglePin(A, { kind: "playlist", id: "x" });
		expect(store().byAccount["user:bob"]).toBeUndefined();
		store().togglePin("demo", { kind: "playlist", id: "y" });
		expect(shelf().pins).toEqual([{ kind: "playlist", id: "x" }]);
	});

	it("creates, fills, renames and deletes folders; deleting unpins it", () => {
		const f = store().createFolder(A, "  Chill   mixes ", ["a"], { a: { name: "A" } })!;
		expect(f.name).toBe("Chill mixes");
		expect(store().createFolder(A, "   ")).toBeNull();
		store().setInFolder(A, f.id, "b", true, { name: "B" });
		store().setInFolder(A, f.id, "b", true);
		expect(shelf().folders[0].playlists).toEqual(["a", "b"]);
		store().setInFolder(A, f.id, "a", false);
		expect(shelf().folders[0].playlists).toEqual(["b"]);
		store().renameFolder(A, f.id, "Late");
		expect(shelf().folders[0].name).toBe("Late");
		store().togglePin(A, { kind: "folder", id: f.id });
		store().deleteFolder(A, f.id);
		expect(shelf().folders).toEqual([]);
		expect(shelf().pins).toEqual([]);
	});

	it("refreshes names and pictures only for playlists it shows", () => {
		store().togglePin(A, { kind: "playlist", id: "p" }, { name: "Old" });
		store().rememberLabels(A, [
			{ id: "p", name: "New", images: [{ url: "https://i.scdn.co/a", width: 300, height: 300 }] },
			{ id: "other", name: "Not shown", images: [] },
		]);
		expect(shelf().labels).toEqual({ p: { name: "New", image: "https://i.scdn.co/a" } });
	});

	it("survives anything in storage", () => {
		const s = sanitizeShelf({
			pins: [{ kind: "playlist", id: "a" }, { kind: "playlist", id: "a" }, { kind: "folder", id: "missing" }, { kind: "evil", id: "x" }, "junk", { kind: "playlist", id: "b" }, { kind: "playlist", id: "c" }, { kind: "playlist", id: "d" }, { kind: "playlist", id: "e" }],
			folders: [{ id: "f1", name: "Ok", playlists: ["a", "a", 5] }, { id: "", name: "No id" }, null],
			labels: { a: { name: "A", image: "javascript:alert(1)" }, b: { name: 7 } },
		});
		expect(s.pins.map((p) => p.id)).toEqual(["a", "b", "c", "d"]);
		expect(s.folders).toEqual([{ id: "f1", name: "Ok", playlists: ["a"] }]);
		expect(s.labels).toEqual({ a: { name: "A", image: undefined } });
		expect(sanitizeShelf("nonsense")).toEqual({ pins: [], folders: [], labels: {} });
	});
});

describe("two tabs", () => {
	beforeEach(() => useShelfStore.setState({ byAccount: {} }));

	/** What another tab does: save its whole shelf, which this tab hears about as a storage event. */
	function otherTabSaves(byAccount: Record<string, unknown>, version = 1) {
		const value = JSON.stringify({ state: { byAccount }, version });
		localStorage.setItem("ss.playlist-shelf", value);
		window.dispatchEvent(new StorageEvent("storage", { key: "ss.playlist-shelf", newValue: value }));
	}

	it("a folder made in another tab survives a pin made in this one", () => {
		otherTabSaves({ [A]: { pins: [], folders: [{ id: "f1", name: "From the other tab", playlists: [] }], labels: {} } });
		store().togglePin(A, { kind: "playlist", id: "p1" }, { name: "P1" });
		expect(shelf().folders.map((f) => f.name)).toEqual(["From the other tab"]);
		expect(shelf().pins).toEqual([{ kind: "playlist", id: "p1" }]);
		const saved = JSON.parse(localStorage.getItem("ss.playlist-shelf")!) as { state: { byAccount: Record<string, { folders: unknown[] }> } };
		expect(saved.state.byAccount[A].folders).toHaveLength(1);
	});

	it("ignores a shelf saved by another version of the app", () => {
		store().togglePin(A, { kind: "playlist", id: "mine" });
		otherTabSaves({ [A]: { pins: [], folders: [], labels: {} } }, 99);
		expect(shelf().pins).toEqual([{ kind: "playlist", id: "mine" }]);
	});
});
