import { CircleAlert, ListMusic, Plus, RefreshCw } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { cn } from "../../lib/cn";
import { errorMessage } from "../../lib/errors";
import { useScrollMore } from "../../lib/hooks";
import { toast } from "../../lib/notify";
import {
	addablePlaylists,
	addToPlaylist,
	closeAddToPlaylist,
	createPlaylistWith,
	knownToContain,
	PartlyCreatedError,
	useAddToPlaylist,
} from "../../library/addToPlaylist";
import { askConsent, isMissingScope } from "../../spotify/consent";
import { getMe } from "../../spotify/endpoints";
import { useMe, useMyPlaylists } from "../../spotify/queries";
import type { Playlist, Track } from "../../spotify/types";
import { Artwork } from "../media/Artwork";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { SkeletonRows } from "../ui/Feedback";
import { FilterInput } from "../ui/FilterInput";

/** Longer libraries get a filter above the list. */
const FILTER_AFTER = 8;
/** At most this many rows at once; the filter finds the rest. */
const MAX_SHOWN = 200;

type View = { kind: "list" } | { kind: "new" } | { kind: "duplicate"; playlist: Playlist };

const songs = (n: number) => `${n.toLocaleString()} ${n === 1 ? "song" : "songs"}`;

/** "Add to playlist": one for the whole app (in the app shell), opened with `openAddToPlaylist`. */
export function AddToPlaylistDialog() {
	const track = useAddToPlaylist((s) => s.track);
	return (
		<Dialog
			open={track !== null}
			onClose={closeAddToPlaylist}
			title="Add to playlist"
			header={(titleId) => (
				<>
					<h2 id={titleId} className="text-xl font-bold">
						Add to playlist
					</h2>
					{track ? (
						<p className="mt-1 text-sm text-muted [overflow-wrap:anywhere]">
							{track.name}
							{track.artists.length ? ` · ${track.artists.map((a) => a.name).join(", ")}` : ""}
						</p>
					) : null}
				</>
			)}
		>
			{/* Mounted afresh on every opening, so the filter and form start empty. */}
			{track ? <Picker track={track} /> : null}
		</Dialog>
	);
}

function Picker({ track }: { track: Track }) {
	const navigate = useNavigate();
	const me = useMe();
	const playlists = useMyPlaylists();
	const [view, setView] = useState<View>({ kind: "list" });
	const [filter, setFilter] = useState("");
	const [busy, setBusy] = useState<string | null>(null);
	const [problem, setProblem] = useState<string | null>(null);
	const listRef = useRef<HTMLDivElement>(null);
	/** Where focus goes back to when the list shows again (a playlist's id, or "new"). */
	const returnTo = useRef<string | null>(null);
	/**
	 * Whether this opening of the dialog is still on screen. It can be closed (Esc) while Spotify is
	 * still answering, and opened again for another song: what comes back then mustn't close that
	 * one, and a failure is said in a toast instead of in a dialog nobody sees.
	 */
	const open = useRef(true);
	useEffect(() => {
		open.current = true;
		return () => {
			open.current = false;
		};
	}, []);

	const addable = useMemo(() => addablePlaylists(playlists.data ?? [], me.data), [playlists.data, me.data]);
	const matching = useMemo(() => {
		const q = filter.trim().toLowerCase();
		return q ? addable.filter((p) => p.name.toLowerCase().includes(q)) : addable;
	}, [addable, filter]);

	// The list scrolls inside the dialog: its bottom edge fades while more playlists are below it.
	const scrollRef = useRef<HTMLUListElement>(null);
	useScrollMore(scrollRef, `${view.kind} ${matching.length} ${playlists.isPending}`, "y");

	useEffect(() => {
		if (view.kind !== "list" || !returnTo.current) return;
		listRef.current?.querySelector<HTMLElement>(`[data-return="${CSS.escape(returnTo.current)}"]`)?.focus();
		returnTo.current = null;
	}, [view]);

	const back = (to: string) => {
		returnTo.current = to;
		setView({ kind: "list" });
	};

	const failed = (err: unknown, what: string) => {
		if (isMissingScope(err)) {
			if (open.current) closeAddToPlaylist();
			askConsent("add");
			return;
		}
		const { title, detail } = errorMessage(err);
		if (open.current) setProblem(`${what} ${title}. ${detail}`);
		else toast(what, { tone: "error", description: `${track.name}: ${title}. ${detail}` });
	};

	const add = async (playlist: Playlist) => {
		setBusy(playlist.id);
		setProblem(null);
		try {
			if (!(await addToPlaylist(playlist, track))) return;
			if (open.current) closeAddToPlaylist();
			toast(`Added to “${playlist.name}”`, {
				tone: "success",
				description: track.name,
				action: { label: "Open", run: () => navigate(`/playlist/${playlist.id}`) },
			});
		} catch (err) {
			back(playlist.id);
			failed(err, `Couldn't add the song to “${playlist.name}”.`);
		} finally {
			setBusy(null);
		}
	};

	const choose = (playlist: Playlist) => {
		if (busy) return;
		if (knownToContain(playlist.id, track.uri)) setView({ kind: "duplicate", playlist });
		else void add(playlist);
	};

	const create = async (name: string) => {
		setBusy("new");
		setProblem(null);
		try {
			const meId = me.data?.id ?? (await getMe()).id;
			const made = await createPlaylistWith(name, track, meId);
			if (!made) return;
			if (open.current) closeAddToPlaylist();
			toast(`Added to “${made.name}”`, {
				tone: "success",
				description: `New private playlist, with ${track.name}`,
				action: { label: "Open", run: () => navigate(`/playlist/${made.id}`) },
			});
		} catch (err) {
			if (err instanceof PartlyCreatedError) {
				const made = err.playlist;
				if (open.current) closeAddToPlaylist();
				const { title, detail } = errorMessage(err.reason);
				toast(`“${made.name}” was created, but the song couldn't be added`, {
					tone: "error",
					description: `${title}. ${detail}`,
					action: { label: "Open", run: () => navigate(`/playlist/${made.id}`) },
				});
			} else failed(err, "Couldn't create the playlist.");
		} finally {
			setBusy(null);
		}
	};

	if (view.kind === "duplicate") {
		const { playlist } = view;
		return (
			<Duplicate
				track={track}
				playlist={playlist}
				busy={busy === playlist.id}
				onCancel={() => back(playlist.id)}
				onConfirm={() => void add(playlist)}
			/>
		);
	}
	if (view.kind === "new") {
		return (
			<NewPlaylistForm
				initial={track.name}
				busy={busy === "new"}
				problem={problem}
				onCancel={() => back("new")}
				onCreate={(name) => void create(name)}
			/>
		);
	}

	return (
		<div ref={listRef}>
			{addable.length > FILTER_AFTER ? (
				<div className="mb-3">
					<FilterInput
						value={filter}
						onChange={setFilter}
						label="Filter your playlists"
						placeholder="Filter your playlists"
						className="sm:!w-full"
						// Opening the dialog puts the cursor here, ready to type a name (when the list is
						// long enough to have the filter). React's autoFocus would run before the dialog
						// opens, and opening focuses Close.
						focusOnOpen
					/>
				</div>
			) : null}
			{/* First, like a playlist of its own: always in reach, however long the list below. */}
			<button
				type="button"
				data-return="new"
				onClick={() => {
					setProblem(null);
					setView({ kind: "new" });
				}}
				className="-mx-2 mb-1 flex w-[calc(100%+1rem)] items-center gap-3 rounded-xl px-2.5 py-1.5 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:-outline-offset-2"
			>
				<span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-md bg-surface-3 text-fg">
					<Plus className="size-5" />
				</span>
				<span className="text-sm font-semibold">New playlist</span>
			</button>
			{problem ? <Problem>{problem}</Problem> : null}
			{playlists.isPending || me.isPending ? (
				<SkeletonRows rows={4} />
			) : playlists.isError || me.isError ? (
				<Problem>
					{errorMessage(playlists.error ?? me.error).title}. Your playlists couldn't be loaded.{" "}
					<button
						type="button"
						className="inline-flex items-center gap-1 font-semibold text-fg underline underline-offset-2"
						onClick={() => {
							if (playlists.isError) void playlists.refetch();
							if (me.isError) void me.refetch();
						}}
					>
						<RefreshCw aria-hidden className="size-3.5" />
						Try again
					</button>
				</Problem>
			) : !addable.length ? (
				<div className="flex flex-col items-center gap-2 px-4 py-6 text-center">
					<ListMusic aria-hidden className="size-6 text-accent-text" />
					<p className="font-semibold">No playlists to add to yet</p>
					<p className="text-sm text-muted">
						Songs can go in playlists you made or collaborate on. Make a new one with this song.
					</p>
				</div>
			) : !matching.length ? (
				<p role="status" className="px-2 py-6 text-center text-sm text-muted">
					None of your playlists match “{filter.trim()}”.
				</p>
			) : (
				<>
					{/* Scroll padding keeps a row reached with Tab clear of the faded edges (WebKit, in the macOS
					    and Linux apps, scrolls it to the nearest edge; Chromium centres it). */}
					<ul ref={scrollRef} aria-label="Your playlists" className="-mx-2 max-h-[min(20rem,45dvh)] scroll-py-12 space-y-0.5 overflow-y-auto p-0.5">
						{matching.slice(0, MAX_SHOWN).map((p) => (
							<PlaylistChoice
								key={p.id}
								playlist={p}
								has={knownToContain(p.id, track.uri)}
								busy={busy}
								onChoose={() => choose(p)}
							/>
						))}
					</ul>
					{matching.length > MAX_SHOWN ? (
						<p className="mt-2 text-xs text-muted">
							Showing {MAX_SHOWN} of {matching.length.toLocaleString()}. Filter to find the others.
						</p>
					) : null}
				</>
			)}
		</div>
	);
}

function PlaylistChoice({
	playlist,
	has,
	busy,
	onChoose,
}: {
	playlist: Playlist;
	has: boolean | null;
	busy: string | null;
	onChoose: () => void;
}) {
	const adding = busy === playlist.id;
	const details = [
		playlist.collaborative ? "Collaborative" : null,
		playlist.trackCount !== null ? songs(playlist.trackCount) : null,
	]
		.filter(Boolean)
		.join(" · ");
	return (
		<li>
			<button
				type="button"
				data-return={playlist.id}
				onClick={onChoose}
				// Not `disabled` while adding: that would throw keyboard focus off the button.
				aria-disabled={busy !== null || undefined}
				aria-busy={adding || undefined}
				className="flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:-outline-offset-2 aria-disabled:cursor-wait"
			>
				<Artwork images={playlist.images} size={40} className="size-10" />
				<span className="min-w-0 flex-1">
					<span className="block truncate text-sm font-semibold">{playlist.name}</span>
					<span className="block truncate text-xs text-muted">{adding ? "Adding…" : details}</span>
				</span>
				{has ? <span className="shrink-0 text-xs font-semibold text-accent-text">Has this song</span> : null}
			</button>
		</li>
	);
}

/** Spotify keeps a song twice if asked; when Statsify knows it's already there, it asks first. */
function Duplicate({
	track,
	playlist,
	busy,
	onCancel,
	onConfirm,
}: {
	track: Track;
	playlist: Playlist;
	busy: boolean;
	onCancel: () => void;
	onConfirm: () => void;
}) {
	const id = useId();
	return (
		<div role="group" aria-labelledby={id}>
			<p id={id} className="text-sm [overflow-wrap:anywhere]">
				<span className="font-semibold">Already added.</span> “{track.name}” is already in “{playlist.name}”. Add it
				again?
			</p>
			<div className="mt-5 flex flex-wrap justify-end gap-2">
				{/* Shown inside the open dialog, so autoFocus works; data-autofocus too, should it ever be
				    what the dialog opens on. */}
				<Button variant="ghost" onClick={onCancel} autoFocus data-autofocus>
					Don't add
				</Button>
				<Button
					aria-disabled={busy || undefined}
					aria-busy={busy || undefined}
					className="aria-disabled:cursor-wait"
					onClick={() => !busy && onConfirm()}
				>
					{busy ? "Adding…" : "Add anyway"}
				</Button>
			</div>
		</div>
	);
}

function NewPlaylistForm({
	initial,
	busy,
	problem,
	onCancel,
	onCreate,
}: {
	initial: string;
	busy: boolean;
	problem: string | null;
	onCancel: () => void;
	onCreate: (name: string) => void;
}) {
	const [name, setName] = useState(initial.slice(0, 100));
	const [invalid, setInvalid] = useState(false);
	const inputRef = useRef<HTMLInputElement>(null);
	const id = useId();
	const submit = (e: FormEvent) => {
		e.preventDefault();
		if (busy) return;
		if (!name.trim()) {
			// Said next to the field, and focus goes back to it.
			setInvalid(true);
			inputRef.current?.focus();
			return;
		}
		setInvalid(false);
		onCreate(name);
	};
	return (
		<form onSubmit={submit} noValidate>
			<label htmlFor={`${id}-name`} className="text-sm font-semibold">
				Name of the new playlist
			</label>
			<input
				ref={inputRef}
				id={`${id}-name`}
				// The form only exists while it is shown, inside the open dialog: autoFocus focuses it
				// as it appears, and data-autofocus would if the dialog ever opened on it.
				autoFocus
				data-autofocus
				value={name}
				maxLength={100}
				onChange={(e) => setName(e.target.value)}
				aria-invalid={invalid || undefined}
				aria-describedby={`${id}-${invalid ? "error" : "hint"}`}
				className="mt-1.5 h-11 w-full rounded-xl border border-line-strong bg-surface-2 px-3 text-sm text-fg placeholder:text-subtle focus:border-fg focus:outline-none aria-invalid:border-danger"
			/>
			{invalid ? (
				<p id={`${id}-error`} className="mt-1.5 text-sm text-danger">
					Give the playlist a name.
				</p>
			) : (
				<p id={`${id}-hint`} className="mt-1.5 text-xs text-muted">
					A private playlist in your Spotify account, starting with this song.
				</p>
			)}
			{problem ? <Problem className="mt-3">{problem}</Problem> : null}
			<div className="mt-5 flex flex-wrap justify-end gap-2">
				<Button variant="ghost" onClick={onCancel}>
					Back
				</Button>
				<Button
					type="submit"
					aria-disabled={busy || undefined}
					aria-busy={busy || undefined}
					className="aria-disabled:cursor-wait"
				>
					{busy ? "Creating…" : "Create"}
				</Button>
			</div>
		</form>
	);
}

/** An error inside the dialog: toasts sit behind it while it's open. */
function Problem({ children, className }: { children: ReactNode; className?: string }) {
	return (
		<p
			role="alert"
			className={cn(
				"flex items-start gap-2 rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-fg [overflow-wrap:anywhere]",
				className ?? "mb-3",
			)}
		>
			<CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-danger" />
			<span>{children}</span>
		</p>
	);
}
