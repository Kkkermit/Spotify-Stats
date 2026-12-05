import { StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { installDevlog } from "./lib/devlog";
import { onLateRestore, putBackRestored, restoreKeptState } from "./lib/keptState";
import { rehydrateStores } from "./lib/storage";
import { AppErrorBoundary } from "./pages/ErrorPage";
import { Framed } from "./pages/Framed";
import { followStoredSession, storedSessionContinues, takeStoredSession } from "./spotify/auth";
import "./styles/index.css";

/** Inside another page's frame (any origin)? Some sandboxed frames refuse even to compare. */
function framed(): boolean {
	try {
		return window.top !== window.self;
	} catch {
		return true;
	}
}

const root = createRoot(document.getElementById("root")!);

// Statsify never runs inside another site's frame: that page could cover it and steer the
// signed-in user's clicks (clickjacking). A <meta> CSP can't set frame-ancestors, and static
// hosts don't always send headers, so the app refuses to start there itself.
if (framed()) {
	root.render(<Framed />);
} else {
	// First, so the developer log sees everything from startup on.
	installDevlog();
	void start();
}

/**
 * The saved copy put back another account's session than the one the app started on, or
 * answered after the app was on screen: whatever ran ran under the session storage had then, so
 * this one is new (caches and per-account state reset). Stores that clear themselves on a new
 * session get the restored values back before they're read again.
 */
async function takeNewSession() {
	followStoredSession(false);
	putBackRestored();
	await rehydrateStores();
}

async function start() {
	// Desktop: put back the settings and sign-in the WebView's storage lost (Windows ends the app
	// abruptly when it shuts down or updates), before the first render reads them; or, if the
	// saved copy is slow to answer, as soon as it does.
	try {
		onLateRestore(() => void takeNewSession());
		if ((await restoreKeptState()).length > 0) {
			if (storedSessionContinues()) {
				await rehydrateStores();
				takeStoredSession();
			} else await takeNewSession();
		}
	} finally {
		render();
	}
}

function render() {
	root.render(
		<StrictMode>
			<AppErrorBoundary>
				<Suspense fallback={null}>
					<App />
				</Suspense>
			</AppErrorBoundary>
		</StrictMode>,
	);
}
