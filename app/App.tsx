import { QueryClientProvider } from "@tanstack/react-query";
import { domAnimation, LazyMotion, MotionConfig } from "framer-motion";
import { lazy, useEffect, type ReactNode } from "react";
import { createBrowserRouter, Navigate, RouterProvider, useLocation } from "react-router";
import { AppShell } from "./components/layout/AppShell";
import { useMacWindowClose } from "./components/layout/useMacWindowClose";
import { ContextMenu } from "./components/devlog/ContextMenu";
import { DevlogPanel } from "./components/devlog/DevlogPanel";
import { TooltipLayer } from "./components/ui/Tooltips";
import { RootRouteError, RouteError } from "./pages/ErrorPage";
import { useEntitySheet } from "./components/history/sheetStore";
import { useHistory } from "./history/store";
import { pages } from "./routes";
import { resetArtSession } from "./media/art";
import { resetSyncStatus } from "./history/sync";
import { usePlayer } from "./player/store";
import { stopWebPlayer } from "./player/webPlayer";
import { useApplySettings, useReducedMotion, useZoomShortcuts } from "./settings/apply";
import { useWindowFullscreenSync } from "./visuals/fullscreen";
import { useAuth } from "./spotify/auth";
import { queryClient } from "./spotify/queries";

// Loaders shared with prefetching (routes.ts): a page fetched on hover or while idle is ready here.
const Landing = lazy(pages.landing);
const Setup = lazy(pages.setup);
const Callback = lazy(pages.callback);
const Overview = lazy(pages.overview);
const Top = lazy(pages.top);
const Recent = lazy(pages.recent);
const StreamsPage = lazy(pages.streams);
const Insights = lazy(pages.insights);
const Library = lazy(pages.library);
const PlaylistPage = lazy(pages.playlist);
const ArtistPage = lazy(pages.artist);
const AlbumPage = lazy(pages.album);
const SearchPage = lazy(pages.search);
const NowPlaying = lazy(pages.nowPlaying);
const LyricsPage = lazy(pages.lyrics);
const ImportPage = lazy(pages.importHistory);
const SettingsPage = lazy(pages.settings);
const NotFound = lazy(pages.notFound);

/** Signed-out visitors see the landing page at "/" and are sent there from anywhere else. */
function RequireSession({ children }: { children: ReactNode }) {
	const status = useAuth((s) => s.status);
	const location = useLocation();
	if (status === "signed-out" || status === "signing-in") {
		return location.pathname === "/" ? <Landing /> : <Navigate to="/" replace />;
	}
	return <>{children}</>;
}

const router = createBrowserRouter([
	{ path: "/callback", element: <Callback />, errorElement: <RootRouteError /> },
	{ path: "/setup", element: <Setup />, errorElement: <RootRouteError /> },
	{
		element: (
			<RequireSession>
				<AppShell />
			</RequireSession>
		),
		errorElement: <RootRouteError />,
		children: [
			{
				// A crash inside a page replaces only that page; navigation and the player stay usable.
				errorElement: <RouteError />,
				children: [
					{ index: true, element: <Overview /> },
					{ path: "top", element: <Navigate to="/top/tracks" replace /> },
					{ path: "top/:kind", element: <Top /> },
					{ path: "recent", element: <Recent /> },
					{ path: "streams", element: <StreamsPage /> },
					{ path: "insights", element: <Insights /> },
					{ path: "library", element: <Library /> },
					{ path: "playlist/:id", element: <PlaylistPage /> },
					{ path: "artist/:id", element: <ArtistPage /> },
					{ path: "album/:id", element: <AlbumPage /> },
					{ path: "search", element: <SearchPage /> },
					{ path: "now-playing", element: <NowPlaying /> },
					{ path: "lyrics", element: <LyricsPage /> },
					{ path: "import", element: <ImportPage /> },
					{ path: "settings", element: <SettingsPage /> },
					{ path: "*", element: <NotFound /> },
				],
			},
		],
	},
]);

/**
 * Wipe per-account state whenever the session changes (sign in/out, demo on/off), including a
 * change that keeps the status: another tab signing in as someone else.
 */
function useSessionBoundary() {
	const status = useAuth((s) => s.status);
	const session = useAuth((s) => s.session);
	useEffect(() => {
		return () => {
			queryClient.clear();
			useHistory.getState().reset();
			resetSyncStatus();
			stopWebPlayer();
			usePlayer.getState().resetAll();
			resetArtSession();
			// The details sheet names songs by their index in this session's history: other songs in the next one.
			useEntitySheet.getState().close();
		};
	}, [status, session]);
}

export default function App() {
	useApplySettings();
	// Here rather than in the app shell: the title bar (and the solid full-screen page) shows on
	// the landing and set-up pages too, and the window can go full screen there (on a Mac, the
	// green button).
	useWindowFullscreenSync();
	useMacWindowClose();
	useZoomShortcuts();
	useSessionBoundary();
	const reduced = useReducedMotion();
	return (
		<QueryClientProvider client={queryClient}>
			<LazyMotion features={domAnimation} strict>
				<MotionConfig reducedMotion={reduced ? "always" : "never"}>
					<RouterProvider router={router} />
					<TooltipLayer />
					<ContextMenu />
					<DevlogPanel />
				</MotionConfig>
			</LazyMotion>
		</QueryClientProvider>
	);
}
