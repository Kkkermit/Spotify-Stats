import { useEffect, useRef, type RefObject } from "react";
import { useLocation } from "react-router";
import { isTypingTarget } from "../../lib/hooks";
import { announce } from "../../lib/notify";

/** Wait for the new page to render (lazy pages, first data) before moving focus. */
const SETTLE_MS = 120;

/** A field the user types into (not a slider, checkbox or button that happens to be an input). */
function isTextField(el: Element | null): boolean {
	if (el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable)) return true;
	return el instanceof HTMLInputElement && ["text", "search", "email", "url", "tel", "number", "password"].includes(el.type);
}

/**
 * On navigation: scroll to the top and move focus to the page heading, which screen readers
 * read out. A page that puts focus in a text field itself (Search) keeps it there, and so does a
 * text field outside the page (the top bar's search, focused while a slow page arrives); the page
 * is announced instead.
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
			const typing = (isTypingTarget(active) && Boolean(scrollRef.current?.contains(active))) || isTextField(active);
			const heading = typing ? null : document.querySelector<HTMLElement>("[data-page-heading]");
			heading?.focus({ preventScroll: true });
			// Screen readers read the heading as it takes focus; announcing the page as well would
			// say it twice. The announcement is for when focus stays put (a text field, no heading).
			if (document.activeElement !== heading) announce(document.title.replace(" · Statsify", ""));
		}, SETTLE_MS);
		return () => window.clearTimeout(id);
	}, [pathname, scrollRef]);
}
