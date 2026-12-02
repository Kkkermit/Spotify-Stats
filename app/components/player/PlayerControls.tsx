import {
	Laptop,
	MonitorSpeaker,
	Pause,
	Play,
	Repeat,
	Repeat1,
	Shuffle,
	SkipBack,
	SkipForward,
	Smartphone,
	Speaker,
	Tv,
	Volume1,
	Volume2,
	VolumeX,
	Check,
	Car,
	Gamepad2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "../../lib/cn";
import { formatDuration } from "../../lib/format";
import { useNow } from "../../lib/hooks";
import { liveProgress, usePlayer } from "../../player/store";
import type { Device } from "../../spotify/types";
import { IconButton } from "../ui/Button";
import { Slider } from "../ui/Controls";
import { useKeyShortcuts } from "../ui/tips";

export function PlayPauseButton({ size = "md" }: { size?: "md" | "lg" }) {
	const playing = usePlayer((s) => Boolean(s.state?.isPlaying));
	const toggle = usePlayer((s) => s.togglePlay);
	const keys = useKeyShortcuts();
	return (
		<IconButton label={playing ? "Pause" : "Play"} tone="solid" size={size} onClick={() => void toggle()} aria-keyshortcuts={keys("Space")}>
			{playing ? <Pause aria-hidden className="size-5 fill-current" /> : <Play aria-hidden className="size-5 translate-x-px fill-current" />}
		</IconButton>
	);
}

export function TransportControls({ size = "md" }: { size?: "md" | "lg" }) {
	const shuffle = usePlayer((s) => Boolean(s.state?.shuffle));
	const repeat = usePlayer((s) => s.state?.repeat ?? "off");
	const p = usePlayer.getState();
	const keys = useKeyShortcuts();
	const icon = size === "lg" ? "size-6" : "size-5";
	return (
		<div className="flex items-center justify-center gap-1 sm:gap-2">
			{/* Toggles keep their name and report on/off as pressed: "Turn shuffle off, pressed" says two things. */}
			<IconButton
				label="Shuffle"
				data-tip-state={shuffle ? "on" : "off"}
				aria-pressed={shuffle}
				active={shuffle}
				size={size}
				onClick={() => void p.toggleShuffle()}
				aria-keyshortcuts={keys("S")}
			>
				<Shuffle aria-hidden className={icon} />
			</IconButton>
			<IconButton label="Previous" size={size} onClick={() => void p.previous()} aria-keyshortcuts="Shift+ArrowLeft">
				<SkipBack aria-hidden className={cn(icon, "fill-current")} />
			</IconButton>
			<PlayPauseButton size={size} />
			<IconButton label="Next" size={size} onClick={() => void p.next()} aria-keyshortcuts="Shift+ArrowRight">
				<SkipForward aria-hidden className={cn(icon, "fill-current")} />
			</IconButton>
			<IconButton
				// Named for what is on, never for what the next press does: "Repeat one track, pressed"
				// while the whole list repeats would mislead.
				label={repeat === "track" ? "Repeat one track" : "Repeat"}
				data-tip="Repeat"
				data-tip-state={repeat === "off" ? "off" : repeat === "context" ? "all" : "one track"}
				aria-pressed={repeat !== "off"}
				active={repeat !== "off"}
				size={size}
				onClick={() => void p.cycleRepeat()}
				aria-keyshortcuts={keys("R")}
			>
				{repeat === "track" ? <Repeat1 aria-hidden className={icon} /> : <Repeat aria-hidden className={icon} />}
			</IconButton>
		</div>
	);
}

/** Seekable progress bar, interpolated locally between polls. */
export function ProgressBar({ className }: { className?: string }) {
	const state = usePlayer((s) => s.state);
	const seek = usePlayer((s) => s.seek);
	const now = useNow(500, Boolean(state?.isPlaying));
	const [dragging, setDragging] = useState<number | null>(null);
	const duration = state?.item?.durationMs ?? 0;
	const progress = dragging ?? liveProgress(state, now);
	return (
		<div className={cn("flex w-full items-center gap-2 text-xs text-muted tabular-nums", className)}>
			<span className="w-10 text-right">{formatDuration(progress)}</span>
			<Slider
				label="Seek"
				value={Math.min(progress, duration)}
				max={Math.max(1, duration)}
				step={1000}
				disabled={!duration}
				valueText={`${formatDuration(progress)} of ${formatDuration(duration)}`}
				onChange={(v) => setDragging(v)}
				onCommit={(v) => {
					setDragging(null);
					void seek(v);
				}}
			/>
			<span className="w-10">{formatDuration(duration)}</span>
		</div>
	);
}

export function VolumeControl({ className }: { className?: string }) {
	const device = usePlayer((s) => s.state?.device);
	const setVolume = usePlayer((s) => s.setVolume);
	const [local, setLocal] = useState<number | null>(null);
	const lastNonZero = useRef(50);
	const volume = local ?? device?.volumePercent ?? 50;
	useEffect(() => {
		if (volume > 0) lastNonZero.current = volume;
	}, [volume]);
	const supported = device?.supportsVolume !== false && device?.volumePercent != null;
	const Icon = volume === 0 ? VolumeX : volume < 50 ? Volume1 : Volume2;
	return (
		<div className={cn("flex items-center gap-1", className)}>
			{/* A toggle like Shuffle: it keeps its name and says whether it's on. */}
			<IconButton
				label="Mute"
				aria-pressed={volume === 0}
				data-tip-state={volume === 0 ? "on" : "off"}
				size="sm"
				disabled={!supported}
				onClick={() => {
					const next = volume === 0 ? lastNonZero.current : 0;
					setLocal(next);
					void setVolume(next).finally(() => setLocal(null));
				}}
			>
				<Icon aria-hidden className="size-4" />
			</IconButton>
			<Slider
				label="Volume"
				// "!": the slider's own w-full would otherwise win (cn() doesn't merge classes).
				className="!w-24"
				value={volume}
				disabled={!supported}
				valueText={supported ? `${volume}%` : "Volume control not available on this device"}
				onChange={setLocal}
				onCommit={(v) => void setVolume(v).finally(() => setLocal(null))}
			/>
		</div>
	);
}

export function DeviceIcon({ type, className }: { type: string; className?: string }) {
	const t = type.toLowerCase();
	const Icon = t === "computer" ? Laptop : t === "smartphone" || t === "tablet" ? Smartphone : t === "tv" || t === "castvideo" ? Tv : t === "automobile" ? Car : t === "gameconsole" ? Gamepad2 : t === "speaker" || t === "castaudio" || t === "avr" ? Speaker : MonitorSpeaker;
	return <Icon aria-hidden className={className} />;
}

/** Spotify's device types are codes ("CastAudio", "AVR", "STB"): what to call them under a device's name. */
const DEVICE_KINDS: Record<string, string> = {
	computer: "Computer",
	smartphone: "Phone",
	tablet: "Tablet",
	speaker: "Speaker",
	tv: "TV",
	avr: "AV receiver",
	stb: "Set-top box",
	audiodongle: "Audio adapter",
	gameconsole: "Game console",
	castvideo: "Chromecast",
	castaudio: "Chromecast audio",
	automobile: "Car",
	smartwatch: "Watch",
};

function deviceKind(type: string): string {
	return DEVICE_KINDS[type.toLowerCase()] ?? "Device";
}

export function DeviceList({ devices, onPick }: { devices: Device[]; onPick: (d: Device) => void }) {
	return (
		<ul className="space-y-1">
			{devices.map((d) => (
				<li key={d.id ?? d.name}>
					<button
						type="button"
						disabled={!d.id || d.isRestricted}
						onClick={() => onPick(d)}
						aria-current={d.isActive ? "true" : undefined}
						className={cn(
							"flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors hover:bg-surface-2 disabled:opacity-50",
							d.isActive && "bg-surface-2",
						)}
					>
						<DeviceIcon type={d.type} className={cn("size-5", d.isActive ? "text-accent-text" : "text-muted")} />
						<span className="min-w-0 flex-1">
							<span className={cn("block truncate font-semibold", d.isActive && "text-accent-text")}>{d.name}</span>
							{/* A device that can't be picked says why, rather than only looking faded. */}
							<span className="block text-xs text-muted">
								{d.isActive ? "Playing here" : d.isRestricted || !d.id ? `${deviceKind(d.type)} · can't be controlled from here` : deviceKind(d.type)}
							</span>
						</span>
						{d.isActive ? <Check aria-hidden className="size-4 text-accent-text" /> : null}
					</button>
				</li>
			))}
		</ul>
	);
}
