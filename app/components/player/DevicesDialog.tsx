import { AppWindow, Laptop, LoaderCircle, RefreshCw } from "lucide-react";
import { useSettings } from "../../settings/store";
import { IS_DESKTOP } from "../../lib/platform";
import { isComputer } from "../../player/autostart";
import { usePlayer } from "../../player/store";
import { startWebPlayer } from "../../player/webPlayer";
import { useAuth } from "../../spotify/auth";
import { useDevices } from "../../spotify/queries";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Notice, Spinner } from "../ui/Feedback";
import { DeviceList } from "./PlayerControls";

/** Choose where music plays: any Spotify Connect device, the Spotify app, or this window. */
export function DevicesDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
	const devicesQuery = useDevices(open);
	const devices = devicesQuery.data ?? [];
	const transfer = usePlayer((s) => s.transfer);
	const openSpotifyApp = usePlayer((s) => s.openSpotifyApp);
	const startSpotify = usePlayer((s) => s.startSpotify);
	const launching = usePlayer((s) => s.launching);
	const hiddenStart = useSettings((s) => s.startSpotifyHidden);
	const webStatus = usePlayer((s) => s.webPlayerStatus);
	const webError = usePlayer((s) => s.webPlayerError);
	const demo = useAuth((s) => s.status === "demo");
	const issue = usePlayer((s) => s.issue);
	// Not once Spotify turned out not to be installed: the button goes, so the text can't point to it.
	const canStart = IS_DESKTOP && !demo && hiddenStart && issue !== "no_spotify";
	const pcOnline = devices.some((d) => isComputer(d));

	return (
		<Dialog open={open} onClose={onClose} title="Connect to a device" description="Music plays on any Spotify device. This app is the remote.">
			<div className="space-y-4">
				{devicesQuery.isPending ? (
					<div className="grid place-items-center py-6">
						<Spinner label="Looking for devices" />
					</div>
				) : devices.length ? (
					<DeviceList
						devices={devices}
						onPick={(d) => {
							if (d.id) void transfer(d.id, true, d.name);
							onClose();
						}}
					/>
				) : (
					<Notice icon={<Laptop />}>
						{canStart
							? "No devices found. Start Spotify on this PC in the background, or open it on your phone or speaker and refresh."
							: "No devices found. Open Spotify on your PC, phone or speaker, then refresh."}
					</Notice>
				)}
				<div className="flex flex-wrap gap-2">
					<Button variant="outline" size="sm" icon={<RefreshCw aria-hidden className="size-4" />} disabled={devicesQuery.isFetching} onClick={() => void devicesQuery.refetch()}>
						Refresh
					</Button>
					{canStart && !pcOnline ? (
						<Button
							size="sm"
							icon={launching ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : <Laptop aria-hidden className="size-4" />}
							disabled={launching}
							onClick={() => void startSpotify().then((ok) => ok && onClose())}
						>
							{launching ? "Starting Spotify…" : "Start Spotify in the background"}
						</Button>
					) : null}
					<Button
						variant="outline"
						size="sm"
						icon={<Laptop aria-hidden className="size-4" />}
						onClick={() => {
							void openSpotifyApp();
							onClose();
						}}
					>
						Open the Spotify app
					</Button>
					{!demo && !IS_DESKTOP ? (
						<Button
							variant="outline"
							size="sm"
							icon={<AppWindow aria-hidden className="size-4" />}
							disabled={webStatus === "starting"}
							onClick={() => void startWebPlayer().then(onClose, () => undefined)}
						>
							{webStatus === "starting" ? "Starting…" : "Play in this browser"}
						</Button>
					) : null}
				</div>
				{webError ? <Notice tone="warning">{webError}</Notice> : null}
				{issue === "no_spotify" ? <Notice tone="warning">Spotify isn't installed on this PC. Install it, or pick another device.</Notice> : null}
				{issue === "spotify_offline" ? <Notice tone="warning">Spotify started but hasn't come online. If it's asking you to sign in, open it once.</Notice> : null}
				<p className="text-xs leading-relaxed text-subtle">
					Controlling playback requires Spotify Premium (a Spotify rule for all third-party apps). Without Premium you can still preview tracks and open them in Spotify.
				</p>
			</div>
		</Dialog>
	);
}
