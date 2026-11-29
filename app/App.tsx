import { QueryClientProvider } from "@tanstack/react-query";
import { domAnimation, LazyMotion, MotionConfig } from "framer-motion";
import { lazy, useEffect, type ReactNode } from "react";
import { createBrowserRouter, Navigate, RouterProvider, useLocation } from "react-router";
import { AppShell } from "./components/layout/AppShell";
import { ContextMenu } from "./components/devlog/ContextMenu";
import { DevlogPanel } from "./components/devlog/DevlogPanel";
import { TooltipLayer } from "./components/ui/Tooltips";
import { RootRouteError, RouteError } from "./pages/ErrorPage";
import { useHistory } from "./history/store";
import { resetArtSession } from "./media/art";
import { resetSyncStatus } from "./history/sync";
import { usePlayer } from "./player/store";
import { stopWebPlayer } from "./player/webPlayer";
import { useApplySettings, useReducedMotion, useZoomShortcuts } from "./settings/apply";
import { useAuth } from "./spotify/auth";
import { queryClient } from "./spotify/queries";

const Landing = lazy(() => import("./pages/Landing"));
const Setup = lazy(() => import("./pages/Setup"));
const Callback = lazy(() => import("./pages/Callback"));
const Overview = lazy(() => import("./pages/Overview"));
const Top = lazy(() => import("./pages/Top"));
const Recent = lazy(() => import("./pages/Recent"));
const StreamsPage = lazy(() => import("./pages/Streams"));
const Insights = lazy(() => import("./pages/Insights"));
const Library = lazy(() => import("./pages/Library"));
const PlaylistPage = lazy(() => import("./pages/Playlist"));
const ArtistPage = lazy(() => import("./pages/Artist"));
const AlbumPage = lazy(() => import("./pages/Album"));
const SearchPage = lazy(() => import("./pages/Search"));
const NowPlaying = lazy(() => import("./pages/NowPlaying"));
const LyricsPage = lazy(() => import("./pages/Lyrics"));
const ImportPage = lazy(() => import("./pages/Import"));
const SettingsPage = lazy(() => import("./pages/Settings"));
const NotFound = lazy(() => import("./pages/NotFound"));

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

/** Wipe per-account state whenever the session changes (sign in/out, demo on/off). */
function useSessionBoundary() {
	const status = useAuth((s) => s.status);
	useEffect(() => {
		return () => {
			queryClient.clear();
			useHistory.getState().reset();
			resetSyncStatus();
			stopWebPlayer();
			usePlayer.getState().resetAll();
			resetArtSession();
		};
	}, [status]);
}

export default function App() {
	useApplySettings();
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
