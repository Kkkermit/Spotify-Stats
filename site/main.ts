import releases from "virtual:releases";
import "./styles.css";
import {
	checksumsUrl,
	codeSpans,
	compareUrl,
	detectSystem,
	downloadsFor,
	formatDate,
	latestRelease,
	pullUrl,
	releaseUrl,
	REPOSITORY,
	type Download,
	type Platform,
	type Release,
	type System,
} from "./releases";

const SYSTEM_NAMES: Record<Platform, string> = { windows: "Windows", macos: "macOS", linux: "Linux", web: "the web" };

function el<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	className = "",
	...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	if (className) node.className = className;
	node.append(...children);
	return node;
}

function link(text: string, href: string, className = ""): HTMLAnchorElement {
	const a = el("a", className, text);
	a.href = href;
	return a;
}

function icon(name: string, className = "icon"): SVGSVGElement {
	const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
	svg.setAttribute("class", className);
	svg.setAttribute("aria-hidden", "true");
	const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
	use.setAttribute("href", `#i-${name}`);
	svg.append(use);
	return svg;
}

const announcer = document.querySelector<HTMLElement>("[data-announcer]");
function announce(message: string): void {
	if (!announcer) return;
	// Emptied first, so the same message twice is read out twice.
	announcer.textContent = "";
	setTimeout(() => (announcer.textContent = message), 50);
}

function currentSystem(): System {
	const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
	return detectSystem(navigator.userAgent, nav.userAgentData?.platform ?? navigator.platform, navigator.maxTouchPoints);
}

/* Downloads */

function fileRow(download: Download, platform: Platform, primary: boolean): HTMLLIElement {
	const type = download.file.slice(download.file.lastIndexOf("."));
	const name = el("span", "", el("strong", "", download.label));
	// "AppImage" already says what it is.
	if (!download.label.toLowerCase().includes(type.slice(1).toLowerCase())) name.append(el("span", "file-ext", type));
	const button = link(
		"Download",
		download.url,
		`button button-small ${primary ? "button-primary" : "button-secondary"}`,
	);
	button.setAttribute("aria-label", `Download ${download.label} for ${SYSTEM_NAMES[platform]} (${type})`);
	return el("li", "file", el("span", "file-name", name, el("span", "file-detail", download.detail)), button);
}

function showDownloads(release: Release | undefined, system: System): void {
	document.querySelector(`[data-platform="${system}"] .your-system`)?.removeAttribute("hidden");
	if (system === "mobile") document.querySelector("[data-mobile-note]")?.removeAttribute("hidden");
	if (!release) return;

	const { version } = release;
	const files = downloadsFor(release);
	for (const box of document.querySelectorAll<HTMLElement>("[data-files]")) {
		const platform = box.dataset.files as Platform;
		box.replaceChildren(...files[platform].map((d, i) => fileRow(d, platform, i === 0 && platform === system)));
	}
	document
		.querySelector("[data-release-summary]")
		?.replaceChildren(
			`Version ${version}, released ${formatDate(release.date)}. Older versions are on `,
			link("GitHub Releases", `${REPOSITORY}/releases`),
			".",
		);
	document.querySelector<HTMLAnchorElement>("[data-checksums]")?.setAttribute("href", checksumsUrl(version));

	const hero = document.querySelector<HTMLAnchorElement>("[data-hero-download]");
	const meta = document.querySelector("[data-hero-meta]");
	if (!hero || !meta) return;
	if (system === "windows" || system === "macos") {
		hero.href = files[system][0].url;
		hero.textContent = `Download for ${SYSTEM_NAMES[system]}`;
		meta.textContent =
			system === "windows"
				? `Version ${version} for Windows 10 and 11`
				: `Version ${version} for Apple silicon and Intel Macs`;
	} else if (system === "linux") {
		// Two formats to choose from, so the button leads to the choice rather than a file.
		hero.textContent = "Download for Linux";
		meta.textContent = `Version ${version}, as a Debian package or an AppImage`;
	} else {
		meta.textContent = `Version ${version}, free for Windows, macOS and Linux`;
	}
}

/* Changelog */

function releaseCard(release: Release, open: boolean, latest: boolean): HTMLDetailsElement {
	const count = release.groups.reduce((sum, g) => sum + g.changes.length, 0);
	const title = el("span", "release-title", el("h3", "", release.version));
	if (latest) title.append(el("span", "tag", "Latest"));
	if (release.prerelease) title.append(el("span", "tag", "Pre-release"));
	const date = el("time", "release-date", formatDate(release.date));
	date.dateTime = release.date;
	const summary = el(
		"summary",
		"",
		title,
		date,
		el("span", "release-count", count ? `${count} ${count === 1 ? "change" : "changes"}` : ""),
		icon("chevron", "icon chevron"),
	);

	const body = el("div", "release-body");
	for (const group of release.groups) {
		const list = el("ul", "changes");
		for (const change of group.changes) {
			const item = el("li", "", ...codeSpans(change.text).map((p) => (p.code ? el("code", "", p.text) : p.text)));
			if (change.pr) {
				const pr = link(`#${change.pr}`, pullUrl(change.pr), "pr");
				pr.setAttribute("aria-label", `Pull request ${change.pr}`);
				item.append(" ", pr);
			}
			list.append(item);
		}
		body.append(el("h4", "change-group", group.title), list);
	}
	if (!release.previous) body.append(el("p", "placeholder", "The first release"));

	const links = el("p", "release-links", link("Downloads and full notes", releaseUrl(release.version)));
	if (release.previous) links.append(link("Every commit", compareUrl(release.previous, release.version)));
	body.append(links);

	const card = el("details", "release", summary, body);
	card.open = open;
	return card;
}

function showChangelog(): void {
	if (!releases.length) return;
	const latest = latestRelease(releases);
	document
		.querySelector("[data-changelog]")
		?.replaceChildren(...releases.map((r, i) => releaseCard(r, i === 0, r === latest)));
}

/* Header and menu */

function setupHeader(): void {
	const header = document.querySelector<HTMLElement>("[data-header]");
	const button = document.querySelector<HTMLButtonElement>("[data-menu-button]");
	const nav = document.querySelector<HTMLElement>("[data-nav]");
	if (!header || !button || !nav) return;

	const onScroll = () => header.classList.toggle("is-scrolled", window.scrollY > 8);
	onScroll();
	window.addEventListener("scroll", onScroll, { passive: true });

	const isOpen = () => header.classList.contains("is-open");
	const setOpen = (open: boolean, returnFocus = false) => {
		header.classList.toggle("is-open", open);
		button.setAttribute("aria-expanded", String(open));
		if (!open && returnFocus) button.focus();
	};
	button.addEventListener("click", () => setOpen(!isOpen()));
	nav.addEventListener("click", (event) => {
		if ((event.target as Element).closest("a")) setOpen(false);
	});
	document.addEventListener("keydown", (event) => {
		if (event.key === "Escape" && isOpen()) setOpen(false, true);
	});
	document.addEventListener("click", (event) => {
		if (isOpen() && !header.contains(event.target as Node)) setOpen(false);
	});
	// Tabbing out of the menu closes it, so it never covers what comes next.
	header.addEventListener("focusout", (event) => {
		if (isOpen() && !header.contains(event.relatedTarget as Node | null)) setOpen(false);
	});
	matchMedia("(min-width: 64rem)").addEventListener("change", () => setOpen(false));

	// The section being read is marked in the navigation.
	const links = new Map([...nav.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')].map((a) => [a.hash.slice(1), a]));
	const visible = new Set<string>();
	const spy = new IntersectionObserver(
		(entries) => {
			for (const entry of entries) {
				if (entry.isIntersecting) visible.add(entry.target.id);
				else visible.delete(entry.target.id);
			}
			const current = [...links.keys()].find((id) => visible.has(id));
			for (const [id, a] of links) {
				if (id === current) a.setAttribute("aria-current", "location");
				else a.removeAttribute("aria-current");
			}
		},
		{ rootMargin: "-35% 0px -60% 0px" },
	);
	for (const id of links.keys()) {
		const section = document.getElementById(id);
		if (section) spy.observe(section);
	}
}

/* Install tabs */

function setupTabs(system: System): void {
	for (const root of document.querySelectorAll<HTMLElement>("[data-tabs]")) {
		const tabs = [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
		const select = (tab: HTMLButtonElement, focus: boolean) => {
			for (const other of tabs) {
				const selected = other === tab;
				other.setAttribute("aria-selected", String(selected));
				other.tabIndex = selected ? 0 : -1;
				const panel = document.getElementById(other.getAttribute("aria-controls") ?? "");
				if (panel) panel.hidden = !selected;
			}
			if (focus) tab.focus();
		};
		const keys: Record<string, (i: number) => number> = {
			ArrowRight: (i) => (i + 1) % tabs.length,
			ArrowLeft: (i) => (i - 1 + tabs.length) % tabs.length,
			Home: () => 0,
			End: () => tabs.length - 1,
		};
		root.addEventListener("click", (event) => {
			const tab = (event.target as Element).closest<HTMLButtonElement>('[role="tab"]');
			if (tab) select(tab, false);
		});
		root.addEventListener("keydown", (event) => {
			const index = tabs.indexOf(event.target as HTMLButtonElement);
			const move = keys[event.key];
			if (index < 0 || !move) return;
			event.preventDefault();
			select(tabs[move(index)], true);
		});
		select(tabs.find((t) => t.dataset.system === system) ?? tabs[0], false);
	}
}

/* Copy buttons */

function setupCopy(): void {
	if (!navigator.clipboard) return;
	for (const block of document.querySelectorAll<HTMLElement>(".code")) {
		const text = block.querySelector("code")?.textContent ?? "";
		const name = text.startsWith("http") ? "Copy address" : "Copy command";
		const label = el("span", "", "Copy");
		const button = el("button", "copy", icon("copy"), label);
		button.type = "button";
		button.setAttribute("aria-label", name);
		const show = (done: boolean) => {
			button.classList.toggle("is-done", done);
			button.replaceChildren(icon(done ? "check" : "copy"), label);
			label.textContent = done ? "Copied" : "Copy";
			button.setAttribute("aria-label", done ? "Copied" : name);
		};
		let timer = 0;
		button.addEventListener("click", async () => {
			try {
				await navigator.clipboard.writeText(text);
			} catch {
				announce("Couldn't copy. Select the text and copy it yourself.");
				return;
			}
			show(true);
			announce("Copied");
			clearTimeout(timer);
			timer = window.setTimeout(() => show(false), 2000);
		});
		block.append(button);
	}
}

/* Search through troubleshooting and the FAQ */

function setupSearch(): void {
	const box = document.querySelector<HTMLElement>("[data-search]");
	const input = document.querySelector<HTMLInputElement>("[data-search-input]");
	const status = document.querySelector<HTMLElement>("[data-search-status]");
	const empty = document.querySelector<HTMLElement>("[data-search-empty]");
	if (!box || !input || !status || !empty) return;
	box.hidden = false;

	const items = [...document.querySelectorAll<HTMLDetailsElement>("#troubleshooting .qa, #faq .qa")].map((item) => ({
		item,
		text: (item.textContent ?? "").toLowerCase().replace(/\s+/g, " "),
	}));
	const groups = [...document.querySelectorAll<HTMLElement>("[data-qa-group]")];
	const opened = new Set<HTMLDetailsElement>();

	const run = () => {
		const words = input.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
		const matches = items.filter(({ item, text }) => {
			item.hidden = !words.every((w) => text.includes(w));
			return !item.hidden;
		});
		for (const group of groups) group.hidden = !group.querySelector(".qa:not([hidden])");
		for (const item of opened) item.open = false;
		opened.clear();
		empty.hidden = !words.length || matches.length > 0;
		status.textContent = !words.length ? "" : matches.length === 1 ? "1 answer" : `${matches.length} answers`;
		// A few matches open by themselves, so the answer is right there.
		if (words.length && matches.length <= 3) {
			for (const { item } of matches) {
				if (item.open) continue;
				item.open = true;
				opened.add(item);
			}
		}
	};
	let timer = 0;
	input.addEventListener("input", () => {
		clearTimeout(timer);
		timer = window.setTimeout(run, 120);
	});
}

/* Buy me a coffee, in the corner: shown while the hero, the support box and the footer are all out of view */

function setupCoffee(): void {
	const coffee = document.querySelector<HTMLElement>("[data-coffee]");
	const blockers = [".hero", "[data-support]", ".site-footer"].flatMap((s) => [...document.querySelectorAll(s)]);
	if (!coffee || !blockers.length) return;
	const inView = new Set<Element>();
	const observer = new IntersectionObserver((entries) => {
		for (const entry of entries) {
			if (entry.isIntersecting) inView.add(entry.target);
			else inView.delete(entry.target);
		}
		coffee.classList.toggle("is-shown", inView.size === 0);
	});
	blockers.forEach((b) => observer.observe(b));
}

const system = currentSystem();
setupHeader();
setupTabs(system);
setupCopy();
setupSearch();
setupCoffee();
showDownloads(latestRelease(releases), system);
showChangelog();
