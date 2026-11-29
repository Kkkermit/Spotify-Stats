import { useQuery } from "@tanstack/react-query";
import { CircleAlert, Database, LoaderCircle, RefreshCw } from "lucide-react";
import { useHistory } from "../../history/store";
import { storageInfo } from "../../history/storage";
import { syncRecentPlays, useSyncStatus } from "../../history/sync";
import { cn } from "../../lib/cn";
import { formatNumber, formatRelative } from "../../lib/format";
import { useNow } from "../../lib/hooks";
import { toast } from "../../lib/notify";
import { Button } from "../ui/Button";

function formatBytes(n: number): string {
	if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
	return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Where history is saved and when new plays were last picked up, with "Save new plays now".
 * Shown on the Streams and Import pages.
 */
export function SaveStatus({ className }: { className?: string }) {
	const owner = useHistory((s) => s.owner);
	const updatedAt = useHistory((s) => s.dataset?.updatedAt ?? 0);
	const storageError = useHistory((s) => s.storageError);
	const retry = useHistory((s) => s.retry);
	const sync = useSyncStatus();
	const now = useNow(30_000);
	const info = useQuery({
		queryKey: ["history-storage", owner, updatedAt],
		queryFn: storageInfo,
		enabled: Boolean(owner && owner !== "demo"),
		staleTime: 60_000,
	});

	if (!owner) return null;
	if (storageError) {
		return (
			<div
				role="alert"
				className={cn(
					"flex flex-wrap items-center gap-3 rounded-xl border border-danger/40 bg-danger/10 px-4 py-3 text-sm",
					className,
				)}
			>
				<CircleAlert aria-hidden className="size-4 shrink-0 text-danger" />
				<span className="min-w-0 flex-1">
					<span className="font-semibold text-fg">
						Your listening history couldn't be opened, so new plays aren't being saved.
					</span>{" "}
					<span className="text-muted">{storageError}</span>
				</span>
				<Button
					variant="outline"
					size="sm"
					icon={<RefreshCw aria-hidden className="size-4" />}
					onClick={() => void retry()}
				>
					Try again
				</Button>
			</div>
		);
	}
	if (owner === "demo") {
		return <p className={cn("text-sm text-muted", className)}>Demo mode: this history is generated sample data.</p>;
	}

	const saveNow = async () => {
		try {
			const added = await syncRecentPlays(owner);
			toast(added ? `Saved ${formatNumber(added)} new ${added === 1 ? "play" : "plays"}` : "You're up to date", {
				tone: "success",
			});
		} catch (err) {
			toast("Couldn't save new plays", { description: err instanceof Error ? err.message : undefined, tone: "error" });
		}
	};

	return (
		<div className={cn("flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted", className)}>
			<span className="inline-flex min-w-0 items-center gap-2">
				<Database aria-hidden className="size-4 shrink-0 text-accent-text" />
				{info.data ? (
					<span className="min-w-0">
						Saved on this PC in{" "}
						<span className="font-semibold break-all text-fg" data-tip={info.data.path}>
							{info.data.path.split(/[\\/]/).pop()}
						</span>{" "}
						· {formatNumber(info.data.plays)} plays · {formatBytes(info.data.bytes)}
					</span>
				) : (
					<span>Saved on this device.</span>
				)}
			</span>
			<span role="status" className="inline-flex items-center gap-1.5">
				{sync.syncing ? (
					<>
						<LoaderCircle aria-hidden className="size-4 animate-spin" /> Saving new plays…
					</>
				) : sync.error ? (
					<span className="text-warning">Couldn't reach Spotify to save new plays.</span>
				) : sync.lastSync ? (
					<>New plays saved {formatRelative(sync.lastSync, now)}</>
				) : null}
			</span>
			<Button
				variant="ghost"
				size="sm"
				icon={<RefreshCw aria-hidden className="size-4" />}
				disabled={sync.syncing}
				onClick={() => void saveNow()}
			>
				Save new plays now
			</Button>
		</div>
	);
}
