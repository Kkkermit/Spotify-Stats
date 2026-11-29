import { StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { installDevlog } from "./lib/devlog";
import { AppErrorBoundary } from "./pages/ErrorPage";
import { Framed } from "./pages/Framed";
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
