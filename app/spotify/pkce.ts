/** PKCE helpers (RFC 7636). No client secret ever exists in this app. */

const CHARSET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~";

/** Cryptographically random string. Rejection sampling keeps every character equally likely. */
export function randomString(length = 64, alphabet = CHARSET): string {
	const limit = 256 - (256 % alphabet.length);
	let out = "";
	while (out.length < length) {
		for (const b of crypto.getRandomValues(new Uint8Array(length * 2))) {
			if (b < limit) out += alphabet[b % alphabet.length];
			if (out.length === length) break;
		}
	}
	return out;
}

export function base64Url(buffer: ArrayBuffer): string {
	const bytes = new Uint8Array(buffer);
	let binary = "";
	for (const b of bytes) binary += String.fromCharCode(b);
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function codeChallenge(verifier: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
	return base64Url(digest);
}
