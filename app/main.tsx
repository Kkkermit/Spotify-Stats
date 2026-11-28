import { StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { AppErrorBoundary } from "./pages/ErrorPage";
import "./styles/index.css";

createRoot(document.getElementById("root")!).render(
	<StrictMode>
		<AppErrorBoundary>
			<Suspense fallback={null}>
				<App />
			</Suspense>
		</AppErrorBoundary>
	</StrictMode>,
);
