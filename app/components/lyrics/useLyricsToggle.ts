import { useCallback } from "react";
import { useLocation, useNavigate, type NavigateFunction } from "react-router";

/** React Router keeps the history position in history.state; 0 means this is the first page. */
const canGoBack = () => ((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0;

export function toggleLyrics(navigate: NavigateFunction, pathname: string): void {
	if (pathname !== "/lyrics") navigate("/lyrics");
	else if (canGoBack()) navigate(-1);
	else navigate("/now-playing");
}

/** Open the lyrics view, or go back to where you were if it's already open. */
export function useLyricsToggle(): { on: boolean; toggle: () => void } {
	const { pathname } = useLocation();
	const navigate = useNavigate();
	const toggle = useCallback(() => toggleLyrics(navigate, pathname), [navigate, pathname]);
	return { on: pathname === "/lyrics", toggle };
}
