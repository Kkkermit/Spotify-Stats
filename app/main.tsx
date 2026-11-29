import { StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { installDevlog } from "./lib/devlog";
import { AppErrorBoundary } from "./pages/ErrorPage";
import "./styles/index.css";

// First, so the developer log sees everything from startup on.
installDevlog();

createRoot(document.getElementById("root")!).render(
	<StrictMode>
		<AppErrorBoundary>
			<Suspense fallback={null}>
				<App />
			</Suspense>
		</AppErrorBoundary>
	</StrictMode>,
);
