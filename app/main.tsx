import { StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { installDevlog } from "./lib/devlog";
import { onLateRestore, restoreKeptState } from "./lib/keptState";
import { rehydrateStores } from "./lib/storage";
import { AppErrorBoundary } from "./pages/ErrorPage";
import { Framed } from "./pages/Framed";
import { followStoredSession } from "./spotify/auth";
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

/** Storage was put back: read it again, the session included. */
async function takeRestored() {
	await rehydrateStores();
	followStoredSession(false);
}

async function start() {
	// Desktop: put back the settings and sign-in the WebView's storage lost (Windows ends the app
	// abruptly when it shuts down or updates), before the first render reads them; or, if the
	// saved copy is slow to answer, as soon as it does.
	onLateRestore(() => void takeRestored());
	if ((await restoreKeptState()).length > 0) await takeRestored();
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
