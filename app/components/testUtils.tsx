import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";

/**
 * Render UI the way the app does: inside a router (at `route`, matched against `path`) and a
 * query client of its own, so tests never share cached Spotify data.
 */
export function renderWithProviders(ui: ReactNode, { route = "/", path = "*" }: { route?: string; path?: string } = {}) {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	return render(
		<QueryClientProvider client={client}>
			<MemoryRouter initialEntries={[route]}>
				<Routes>
					<Route path={path} element={ui} />
				</Routes>
			</MemoryRouter>
		</QueryClientProvider>,
	);
}
