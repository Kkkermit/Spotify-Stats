import { strToU8, zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { emptyDataset } from "./dataset";
import type { ImportMessage } from "./import.worker";

/** Run the worker's message handler in this thread and return everything it posted. */
async function runImport(files: File[]): Promise<ImportMessage[]> {
	const posted: ImportMessage[] = [];
	vi.spyOn(window, "postMessage").mockImplementation((msg: unknown) => posted.push(msg as ImportMessage));
	await import("./import.worker");
	await self.onmessage?.call(window, new MessageEvent("message", { data: { files, base: emptyDataset("me") } }));
	return posted;
}

const play = (ts: string, track: string) => ({ ts, ms_played: 200_000, master_metadata_track_name: track, master_metadata_album_artist_name: "Band", master_metadata_album_album_name: "LP", reason_end: "trackdone" });

describe("import worker", () => {
	it("reads the history files out of a zip, skips the rest and reports each file", async () => {
		const zip = zipSync({
			"Spotify Extended Streaming History/Streaming_History_Audio_2024.json": strToU8(JSON.stringify([play("2024-01-01T10:00:00Z", "A"), play("2024-01-01T11:00:00Z", "B")])),
			"Spotify Extended Streaming History/ReadMeFirst.pdf": strToU8("pdf"),
		});
		const posted = await runImport([new File([zip], "my_spotify_data.zip"), new File(["not json"], "Streaming_History_Audio_2025.json")]);
		expect(posted.filter((m) => m.type === "progress").map((m) => m.type === "progress" && m.file)).toEqual(["Streaming_History_Audio_2024.json", "Streaming_History_Audio_2025.json"]);
		const done = posted.at(-1);
		if (done?.type !== "done") throw new Error(`expected done, got ${JSON.stringify(done)}`);
		expect(done.dataset.ts.length).toBe(2);
		expect(done.results.map((r) => [r.name, r.added, Boolean(r.error)])).toEqual([
			["Streaming_History_Audio_2024.json", 2, false],
			["Streaming_History_Audio_2025.json", 0, true],
		]);
		expect(done.dataset.sources).toMatchObject([{ kind: "extended", plays: 2 }]);
	});

	it("reads extended history before Account data chosen with it, so shared plays keep their details", async () => {
		const account = new File([JSON.stringify([{ endTime: "2024-01-01 10:00", artistName: "Band", trackName: "A", msPlayed: 200_000 }])], "StreamingHistory_music_0.json");
		const ext = new File([JSON.stringify([{ ...play("2024-01-01T10:00:30Z", "A"), platform: "Android OS 14" }])], "Streaming_History_Audio_2024.json");
		const posted = await runImport([account, ext]);
		const done = posted.at(-1);
		if (done?.type !== "done") throw new Error(`expected done, got ${JSON.stringify(done)}`);
		expect(done.results.map((r) => [r.name, r.added, r.duplicates])).toEqual([
			["Streaming_History_Audio_2024.json", 1, 0],
			["StreamingHistory_music_0.json", 0, 1],
		]);
		expect(done.dataset.platforms[done.dataset.platform[0]]).toBe("Android");
		expect(done.dataset.sources.map((s) => [s.kind, s.plays])).toEqual([["extended", 1], ["account", 0]]);
	});

	it("refuses a zip whose directory claims billions of entries, at once, and imports the other files", async () => {
		// 98 bytes: a ZIP64 end record claiming 4,294,967,295 entries, its locator and the end
		// record. Walking that many phantom entries would keep the import busy for many minutes.
		const crafted = new Uint8Array(98);
		const v = new DataView(crafted.buffer);
		v.setUint32(0, 0x06064b50, true);
		v.setUint32(32, 0xffffffff, true);
		v.setUint32(56, 0x07064b50, true);
		v.setUint32(76, 0x06054b50, true);
		v.setUint16(84, 1, true);
		const started = performance.now();
		const posted = await runImport([
			new File([crafted], "my_spotify_data.zip"),
			new File(["not a zip"], "other.zip"),
			new File([JSON.stringify([play("2024-01-01T10:00:00Z", "A")])], "Streaming_History_Audio_2024.json"),
		]);
		expect(performance.now() - started).toBeLessThan(2_000);
		const done = posted.at(-1);
		if (done?.type !== "done") throw new Error(`expected done, got ${JSON.stringify(done)}`);
		expect(done.results.map((r) => [r.name, r.added, r.error ?? null])).toEqual([
			["my_spotify_data.zip", 0, "Too many files inside to be a Spotify export"],
			["other.zip", 0, "Damaged or incomplete zip"],
			["Streaming_History_Audio_2024.json", 1, null],
		]);
	});

	it("reads at most 500 history files in one import, and says how many it left", async () => {
		const entries: Record<string, Uint8Array> = {};
		for (let i = 0; i < 502; i++) entries[`Streaming_History_Audio_${i}.json`] = strToU8(JSON.stringify([play(new Date(Date.UTC(2024, 0, 1, 0, i)).toISOString(), `Song ${i}`)]));
		const posted = await runImport([new File([zipSync(entries, { level: 0 })], "my_spotify_data.zip")]);
		const done = posted.at(-1);
		if (done?.type !== "done") throw new Error(`expected done, got ${JSON.stringify(done)}`);
		expect(done.dataset.ts.length).toBe(500);
		expect(done.results[0]).toMatchObject({ name: "2 more files", added: 0, error: "Not imported: one import reads up to 500 files" });
	});

	it("says why when nothing could be read", async () => {
		const posted = await runImport([new File(["not a zip"], "my_spotify_data.zip")]);
		expect(posted).toEqual([{ type: "error", message: "Nothing was imported. my_spotify_data.zip: Damaged or incomplete zip." }]);
	});

	it("says so when nothing in the selection is a streaming history", async () => {
		const posted = await runImport([new File(["{}"], "YourLibrary.zip.txt")]);
		expect(posted).toEqual([{ type: "error", message: expect.stringMatching(/^No streaming history files found\. Choose the \.zip/) }]);
	});
});
