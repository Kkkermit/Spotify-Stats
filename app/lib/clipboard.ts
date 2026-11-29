import { toast } from "./notify";

/**
 * Copy text and confirm with a toast (`done`, or nothing when empty). The clipboard can be missing
 * (insecure page) or refused (permissions), so that's reported to the user rather than left as an
 * unhandled rejection. Resolves to whether it was copied.
 */
export async function copyText(text: string, done: string): Promise<boolean> {
	try {
		if (!navigator.clipboard) throw new Error("Clipboard unavailable");
		await navigator.clipboard.writeText(text);
		if (done) toast(done, { tone: "success" });
		return true;
	} catch {
		toast("Couldn't copy", { description: "The clipboard isn't available here. Select the text and copy it instead.", tone: "error" });
		return false;
	}
}
