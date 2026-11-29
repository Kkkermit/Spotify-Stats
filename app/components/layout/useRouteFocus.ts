import { useEffect, useRef, type RefObject } from "react";
import { useLocation } from "react-router";
import { isTypingTarget } from "../../lib/hooks";
import { announce } from "../../lib/notify";

/** Wait for the new page to render (lazy pages, first data) before moving focus. */
const SETTLE_MS = 120;

/**
 * On navigation: scroll to the top, move focus to the page heading and announce the page.
 * A page that puts focus in a text field itself (Search) keeps it there; only the
 * announcement happens.
 */
export function useRouteFocus(scrollRef: RefObject<HTMLElement | null>): void {
	const { pathname } = useLocation();
	const first = useRef(true);
	useEffect(() => {
		scrollRef.current?.scrollTo({ top: 0 });
		if (first.current) {
			first.current = false;
			return;
		}
		const id = window.setTimeout(() => {
			const active = document.activeElement;
			const pageTookFocus = isTypingTarget(active) && Boolean(scrollRef.current?.contains(active));
			if (!pageTookFocus) document.querySelector<HTMLElement>("[data-page-heading]")?.focus({ preventScroll: true });
			announce(document.title.replace(" · Statsify", ""));
		}, SETTLE_MS);
		return () => window.clearTimeout(id);
	}, [pathname, scrollRef]);
}
