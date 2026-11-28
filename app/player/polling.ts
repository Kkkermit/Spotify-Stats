import { useEffect } from "react";
import { create } from "zustand";

/**
 * Views that need a tighter playback position (lyrics) ask for faster polling while they are
 * on screen. A count, so overlapping views don't cancel each other.
 */
const useBoost = create<{ count: number }>(() => ({ count: 0 }));

export function usePollingBoost(active: boolean): void {
	useEffect(() => {
		if (!active) return;
		useBoost.setState((s) => ({ count: s.count + 1 }));
		return () => useBoost.setState((s) => ({ count: Math.max(0, s.count - 1) }));
	}, [active]);
}

export function usePollingBoosted(): boolean {
	return useBoost((s) => s.count > 0);
}
