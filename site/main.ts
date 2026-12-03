import "./styles.css";
import {
	checksumsOf,
	detectSystem,
	downloadsFor,
	formatDate,
	formatSize,
	inline,
	latestRelease,
	parseNotes,
	readReleases,
	versionOf,
	type Download,
	type Platform,
	type Release,
	type System,
} from "./releases";

const SVG = "http://www.w3.org/2000/svg";
const RELEASES_PAGE = "https://github.com/Kkkermit/Statsify/releases";

function icon(name: string, extra = ""): SVGSVGElement {
	const svg = document.createElementNS(SVG, "svg");
	svg.setAttribute("class", `icon ${extra}`.trim());
	svg.setAttribute("aria-hidden", "true");
	const use = document.createElementNS(SVG, "use");
	use.setAttribute("href", `#i-${name}`);
	svg.append(use);
	return svg;
}

function el<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	className?: string,
	...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	if (className) node.className = className;
	node.append(...children);
	return node;
}

function link(text: string, href: string, className?: string): HTMLAnchorElement {
	const a = el("a", className, text);
	a.href = href;
	return a;
}

const announcer = document.querySelector<HTMLElement>("[data-announcer]");
function announce(message: string): void {
	if (!announcer) return;
	announcer.textContent = "";
	// Set after a tick, so the same message twice is read twice.
	setTimeout(() => (announcer.textContent = message), 50);
}

function currentSystem(): System {
	const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
	return detectSystem(
		navigator.userAgent,
		nav.userAgentData?.platform ?? navigator.platform ?? "",
		navigator.maxTouchPoints,
	);
}

/* Downloads ------------------------------------------------------------------------------- */

const SYSTEM_NAMES: Record<Platform, string> = { windows: "Windows", macos: "macOS", linux: "Linux", web: "the web" };

function extension(name: string): string {
	const match = /\.([A-Za-z]+)$/.exec(name);
	return match ? `.${match[1]}` : "";
}

/** The file's type after its name, unless the name already says it ("AppImage"). */
function fileType(download: Download): HTMLSpanElement[] {
	const ext = extension(download.asset.name);
	return download.label.toLowerCase().includes(ext.slice(1).toLowerCase()) ? [] : [el("span", "file-ext", ext)];
}

function fileRow(download: Download, platform: Platform, primary: boolean): HTMLLIElement {
	const size = formatSize(download.asset.size);
	const button = link(
		"Download",
		download.asset.url,
		`button button-small ${primary ? "button-primary" : "button-secondary"}`,
	);
	button.setAttribute(
		"aria-label",
		`Download ${download.label} for ${SYSTEM_NAMES[platform]} (${extension(download.asset.name)}, ${size})`,
	);
	return el(
		"li",
		"file",
		el(
			"span",
			"file-name",
			el("span", "", el("strong", "", download.label), ...fileType(download)),
			el("span", "file-detail", download.detail),
		),
		el("span", "file-size", size),
		button,
	);
}

function showDownloads(release: Release | undefined, system: System): void {
	for (const group of document.querySelectorAll<HTMLElement>("[data-platform]")) {
		if (group.dataset.platform === system) group.querySelector(".your-system")?.removeAttribute("hidden");
	}
	if (system === "mobile") document.querySelector("[data-mobile-note]")?.removeAttribute("hidden");
	if (!release) return;

	const version = versionOf(release);
	const files = downloadsFor(release);
	for (const box of document.querySelectorAll<HTMLElement>("[data-files]")) {
		const platform = box.dataset.files as Platform;
		const list = files[platform];
		// The button for the file most people on this computer want is the filled one.
		if (list?.length) box.replaceChildren(...list.map((d, i) => fileRow(d, platform, i === 0 && platform === system)));
	}

	document
		.querySelector("[data-release-summary]")
		?.replaceChildren(
			`Version ${version}, released ${formatDate(release.date)}. Older versions are on `,
			link("GitHub Releases", RELEASES_PAGE),
			".",
		);
	const checksums = checksumsOf(release);
	const checksumLink = document.querySelector<HTMLAnchorElement>("[data-checksums]");
	if (checksums && checksumLink) checksumLink.href = checksums.url;

	const hero = document.querySelector<HTMLAnchorElement>("[data-hero-download]");
	const meta = document.querySelector("[data-hero-meta]");
	if (!hero || !meta) return;
	const first = system === "windows" || system === "macos" ? files[system][0] : undefined;
	if (first) {
		hero.href = first.asset.url;
		hero.textContent = `Download for ${SYSTEM_NAMES[system as Platform]}`;
		const size = formatSize(first.asset.size);
		meta.textContent =
			system === "windows"
				? `Version ${version} for Windows 10 and 11, ${size}`
				: `Version ${version} for Apple silicon and Intel Macs, ${size}`;
	} else if (system === "linux") {
		// Linux has two formats to choose from, so the button goes to the choice.
		hero.textContent = "Download for Linux";
		meta.textContent = `Version ${version}, as a Debian package or an AppImage`;
	} else {
		meta.textContent = `Version ${version}, free for Windows, macOS and Linux`;
	}
}

/* Changelog ------------------------------------------------------------------------------- */

function changeText(text: string): (Node | string)[] {
	return inline(text).map((part) => {
		if (part.kind === "code") return el("code", "", part.text);
		if (part.kind === "strong") return el("strong", "", part.text);
		if (part.kind === "link") return link(part.text, part.url);
		return part.text;
	});
}

function releaseCard(release: Release, open: boolean, latest: boolean): HTMLDetailsElement {
	const notes = parseNotes(release.body);
	const count = notes.groups.reduce((sum, g) => sum + g.changes.length, 0);

	const title = el("span", "release-title", el("h3", "", versionOf(release)));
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
		icon("chevron", "chevron"),
	);

	const body = el("div", "release-body");
	for (const group of notes.groups) {
		const list = el("ul", "changes");
		for (const change of group.changes) {
			const item = el("li", "", ...changeText(change.text));
			if (change.pr) {
				const pr = link(`#${change.pr.number}`, change.pr.url, "pr");
				pr.setAttribute("aria-label", `Pull request ${change.pr.number}`);
				item.append(" ", pr);
			}
			list.append(item);
		}
		body.append(el("h4", "change-group", group.title), list);
	}
	if (!notes.groups.length) body.append(el("p", "placeholder", "No notes for this release"));

	const links = el("p", "release-links", link("Downloads and full notes", release.url));
	if (notes.compareUrl) links.append(link("Every commit", notes.compareUrl));
	body.append(links);

	const card = el("details", "release", summary, body);
	card.open = open;
	return card;
}

function showChangelog(releases: Release[] | undefined): void {
	const box = document.querySelector<HTMLElement>("[data-changelog]");
	if (!box) return;
	box.removeAttribute("aria-busy");
	if (!releases?.length) {
		box.replaceChildren(
			el(
				"p",
				"placeholder",
				"The release notes couldn't be loaded here. They're all on ",
				link("GitHub Releases", RELEASES_PAGE),
				".",
			),
		);
		return;
	}
	const latest = latestRelease(releases);
	box.replaceChildren(...releases.slice(0, 6).map((r, i) => releaseCard(r, i === 0, r === latest)));
}

function showChangelogLoading(): void {
	const box = document.querySelector<HTMLElement>("[data-changelog]");
	if (!box) return;
	box.setAttribute("aria-busy", "true");
	box.replaceChildren(
		...[0, 1, 2].map(() => {
			const row = el("div", "release-loading", el("span"), el("span"));
			row.setAttribute("aria-hidden", "true");
			return row;
		}),
		el("p", "visually-hidden", "Loading the release notes"),
	);
}

async function loadReleases(): Promise<Release[] | undefined> {
	try {
		const response = await fetch(new URL("releases.json", document.baseURI), {
			cache: "no-cache",
			signal: AbortSignal.timeout(10_000),
		});
		if (!response.ok) return undefined;
		return readReleases(await response.json());
	} catch {
		return undefined;
	}
}

/* Header, menu and the section you're in ------------------------------------------------- */

function setupHeader(): void {
	const header = document.querySelector<HTMLElement>("[data-header]");
	const button = document.querySelector<HTMLButtonElement>("[data-menu-button]");
	const nav = document.querySelector<HTMLElement>("[data-nav]");
	if (!header || !button || !nav) return;

	const onScroll = () => header.classList.toggle("is-scrolled", window.scrollY > 8);
	onScroll();
	window.addEventListener("scroll", onScroll, { passive: true });

	const setOpen = (open: boolean, returnFocus = false) => {
		header.classList.toggle("is-open", open);
		button.setAttribute("aria-expanded", String(open));
		if (!open && returnFocus) button.focus();
	};
	button.addEventListener("click", () => setOpen(button.getAttribute("aria-expanded") !== "true"));
	nav.addEventListener("click", (event) => {
		if ((event.target as Element).closest("a")) setOpen(false);
	});
	document.addEventListener("keydown", (event) => {
		if (event.key === "Escape" && header.classList.contains("is-open")) setOpen(false, true);
	});
	document.addEventListener("click", (event) => {
		if (header.classList.contains("is-open") && !header.contains(event.target as Node)) setOpen(false);
	});
	matchMedia("(min-width: 64rem)").addEventListener("change", () => setOpen(false));
	// Tabbing past the last link closes the menu, so it never covers the page you move into.
	header.addEventListener("focusout", (event) => {
		if (header.classList.contains("is-open") && !header.contains(event.relatedTarget as Node | null)) setOpen(false);
	});

	const links = new Map<string, HTMLAnchorElement>();
	for (const a of nav.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')) links.set(a.hash.slice(1), a);
	const visible = new Set<string>();
	const spy = new IntersectionObserver(
		(entries) => {
			for (const entry of entries) {
				if (entry.isIntersecting) visible.add(entry.target.id);
				else visible.delete(entry.target.id);
			}
			// The first section, in page order, that crosses the reading line.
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

/* Install tabs ---------------------------------------------------------------------------- */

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
		root.addEventListener("click", (event) => {
			const tab = (event.target as Element).closest<HTMLButtonElement>('[role="tab"]');
			if (tab) select(tab, false);
		});
		root.addEventListener("keydown", (event) => {
			const index = tabs.indexOf(event.target as HTMLButtonElement);
			if (index < 0) return;
			const next =
				event.key === "ArrowRight"
					? tabs[(index + 1) % tabs.length]
					: event.key === "ArrowLeft"
						? tabs[(index - 1 + tabs.length) % tabs.length]
						: event.key === "Home"
							? tabs[0]
							: event.key === "End"
								? tabs[tabs.length - 1]
								: undefined;
			if (!next) return;
			event.preventDefault();
			select(next, true);
		});
		select(tabs.find((t) => t.dataset.system === system) ?? tabs[0], false);
	}
}

/* Copy buttons ---------------------------------------------------------------------------- */

function setupCopy(): void {
	if (!navigator.clipboard) return;
	for (const block of document.querySelectorAll<HTMLElement>(".code")) {
		const code = block.querySelector("code");
		if (!code) continue;
		const text = code.textContent ?? "";
		const label = el("span", "", "Copy");
		const button = el("button", "copy", icon("copy"), label);
		button.type = "button";
		const name = /^https?:/.test(text) ? "Copy address" : "Copy command";
		button.setAttribute("aria-label", name);
		let timer = 0;
		button.addEventListener("click", async () => {
			try {
				await navigator.clipboard.writeText(text);
			} catch {
				announce("Couldn't copy. Select the text and copy it yourself.");
				return;
			}
			button.classList.add("is-done");
			button.replaceChildren(icon("check"), label);
			label.textContent = "Copied";
			button.setAttribute("aria-label", "Copied");
			announce("Copied");
			clearTimeout(timer);
			timer = window.setTimeout(() => {
				button.classList.remove("is-done");
				button.replaceChildren(icon("copy"), label);
				label.textContent = "Copy";
				button.setAttribute("aria-label", name);
			}, 2000);
		});
		block.append(button);
	}
}

/* Search through troubleshooting and the FAQ ---------------------------------------------- */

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
	let timer = 0;

	const run = () => {
		const words = input.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
		let matches = 0;
		for (const { item, text } of items) {
			const match = words.every((w) => text.includes(w));
			item.hidden = !match;
			if (match) matches++;
		}
		for (const group of groups) group.hidden = !group.querySelector(".qa:not([hidden])");
		for (const item of opened) item.open = false;
		opened.clear();
		if (!words.length) {
			status.textContent = "";
			empty.hidden = true;
			return;
		}
		// When only a few answers match, they open, so the answer is right there.
		if (matches <= 3) {
			for (const { item } of items) {
				if (!item.hidden && !item.open) {
					item.open = true;
					opened.add(item);
				}
			}
		}
		status.textContent = matches === 1 ? "1 answer" : `${matches} answers`;
		empty.hidden = matches > 0;
	};
	input.addEventListener("input", () => {
		clearTimeout(timer);
		timer = window.setTimeout(run, 120);
	});
}

/* Start ----------------------------------------------------------------------------------- */

const system = currentSystem();
setupHeader();
setupTabs(system);
setupCopy();
setupSearch();
showDownloads(undefined, system);
showChangelogLoading();
void loadReleases().then((releases) => {
	showDownloads(releases ? latestRelease(releases) : undefined, system);
	showChangelog(releases);
});
