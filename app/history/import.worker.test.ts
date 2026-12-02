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

	it("says so when nothing in the selection is a streaming history", async () => {
		const posted = await runImport([new File(["{}"], "YourLibrary.zip.txt")]);
		expect(posted).toEqual([{ type: "error", message: expect.stringMatching(/^No streaming history files found\. Choose the \.zip/) }]);
	});
});
