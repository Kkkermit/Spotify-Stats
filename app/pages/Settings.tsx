import { LYRICS_PRIVACY_NOTE } from "../components/lyrics/LyricsPanel";
import { AboutSettings, AccountSettings } from "../components/settings/AccountSettings";
import { AccentPicker } from "../components/settings/AccentPicker";
import { SettingRow, SettingsGroup, SliderSetting } from "../components/settings/SettingsLayout";
import { ThemePicker } from "../components/settings/ThemePicker";
import { Segmented, Slider, Switch } from "../components/ui/Controls";
import { Page, PageHeader } from "../components/ui/Layout";
import { cn } from "../lib/cn";
import { IS_DESKTOP, IS_MAC, windowMaterialsAvailable } from "../lib/platform";
import { clampScale, LYRICS_OFFSET_LIMIT_MS, UI_SCALE, useSettings, type DefaultRange } from "../settings/store";
import { TIME_RANGES } from "../spotify/types";

const RANGE_OPTIONS: { value: DefaultRange; label: string }[] = [...TIME_RANGES.map((r) => ({ value: r.value, label: r.short })), { value: "all_time", label: "All time" }];

function lyricsTimingLabel(ms: number): string {
	if (ms === 0) return "In time";
	return `${Math.abs(ms / 1000).toFixed(1)} s ${ms > 0 ? "sooner" : "later"}`;
}

export default function Settings() {
	const s = useSettings();

	return (
		<Page title="Settings">
			<PageHeader eyebrow="Preferences" title="Settings" description="Changes apply instantly and are saved on this device." />
			<div className="grid grid-cols-1 gap-6 2xl:grid-cols-2">
				<SettingsGroup title="Appearance" description="Themes, colours and transparency, your way.">
					<ThemePicker />
					<AccentPicker />
					<SliderSetting
						label="Interface size"
						value={`${Math.round(s.uiScale * 100)}%`}
						action={
							s.uiScale !== 1 ? (
								<button type="button" onClick={() => s.set("uiScale", 1)} className="text-xs font-semibold text-accent-text hover:underline">
									Reset
								</button>
							) : null
						}
						hint={
							<>
								Makes text, artwork and controls bigger or smaller.
								{IS_MAC ? " ⌘+ and ⌘− work anywhere; ⌘0 resets." : IS_DESKTOP ? " Ctrl + and Ctrl − work anywhere; Ctrl 0 resets." : " Your browser's zoom (Ctrl + / Ctrl −) works too."}
							</>
						}
					>
						<Slider
							label="Interface size"
							value={Math.round(s.uiScale * 100)}
							min={Math.round(UI_SCALE.min * 100)}
							max={Math.round(UI_SCALE.max * 100)}
							step={Math.round(UI_SCALE.step * 100)}
							showThumb
							valueText={`${Math.round(s.uiScale * 100)} percent`}
							onChange={(v) => s.set("uiScale", clampScale(v / 100))}
						/>
					</SliderSetting>
					<Switch
						label="Transparent background"
						description={
							windowMaterialsAvailable()
								? "Let your desktop show through the window, frosted or tinted by the window material below."
								: IS_DESKTOP
									? "Let your desktop show through the window."
									: "Let a soft glow from your current track's artwork show through."
						}
						checked={s.transparency}
						onChange={(v) => s.set("transparency", v)}
					/>
					<SliderSetting label="Transparency" value={s.transparency ? `${s.transparencyLevel}%` : "Off"} hint="Panels stay more solid than the background so text remains easy to read.">
						<Slider
							label="Transparency level"
							value={s.transparencyLevel}
							min={0}
							max={90}
							step={5}
							disabled={!s.transparency}
							className={cn(!s.transparency && "opacity-40")}
							showThumb
							valueText={`${s.transparencyLevel} percent see-through`}
							onChange={(v) => s.set("transparencyLevel", v)}
						/>
					</SliderSetting>
					<Switch label="Frosted glass blur" description="Blurs what's behind panels. Uses a little more GPU." checked={s.blur} disabled={!s.transparency} onChange={(v) => s.set("blur", v)} />
					<Switch
						label="Album colours when see-through"
						description="Tint the see-through background with the playing song's colours, drifting slowly. Your transparency level still applies."
						checked={s.ambient}
						disabled={!s.transparency}
						onChange={(v) => s.set("ambient", v)}
					/>
					<SettingRow
						label="Album colour background"
						description={s.theme === "contrast" ? "Not used with High contrast." : "Flowing, glossy waves in the colours of the song that's playing, behind the app."}
					>
						<Segmented
							size="sm"
							label="Album colour background"
							value={s.albumBackground}
							onChange={(v) => s.set("albumBackground", v)}
							options={[
								{ value: "fullscreen", label: "In full screen" },
								{ value: "always", label: "Always" },
								{ value: "off", label: "Off" },
							]}
						/>
					</SettingRow>
					{windowMaterialsAvailable() ? (
						<SettingRow
							label="Window material"
							description="Clear shows the apps behind the window. Acrylic frosts them. Mica tints with your wallpaper instead, so apps behind aren't visible. Stays the same when you click another window; full screen is solid."
						>
							<Segmented
								size="sm"
								label="Window material"
								value={s.desktopEffect}
								onChange={(v) => s.set("desktopEffect", v)}
								options={[
									{ value: "none", label: "Clear" },
									{ value: "acrylic", label: "Acrylic" },
									{ value: "mica", label: "Mica" },
								]}
							/>
						</SettingRow>
					) : null}
				</SettingsGroup>

				<div className="grid grid-cols-1 content-start gap-6">
					<SettingsGroup title="Motion & performance">
						<SettingRow label="Animations" description="“System” follows your operating system's reduce-motion setting.">
							<Segmented
								size="sm"
								label="Animations"
								value={s.motion}
								onChange={(v) => s.set("motion", v)}
								options={[
									{ value: "system", label: "System" },
									{ value: "full", label: "Full" },
									{ value: "reduced", label: "Reduced" },
								]}
							/>
						</SettingRow>
						<Switch label="Performance mode" description="Turns off blur, glow and decorative effects to save battery, CPU and GPU." checked={s.performance} onChange={(v) => s.set("performance", v)} />
					</SettingsGroup>

					<SettingsGroup title="Stats & playback">
						<SettingRow label="Default time range" description="Used when opening Top charts.">
							<Segmented size="sm" label="Default time range" value={s.defaultRange} onChange={(v) => s.set("defaultRange", v)} options={RANGE_OPTIONS} />
						</SettingRow>
						<SliderSetting label="Preview volume" value={`${Math.round(s.previewVolume * 100)}%`}>
							<Slider label="Preview volume" value={Math.round(s.previewVolume * 100)} showThumb valueText={`${Math.round(s.previewVolume * 100)}%`} onChange={(v) => s.set("previewVolume", v / 100)} />
						</SliderSetting>
						{IS_DESKTOP ? (
							<Switch
								label="Start Spotify in the background"
								description="When you press Play and nothing is playing on this PC, Statsify starts the Spotify app hidden in the tray and plays there. You never need to open Spotify's window. Spotify must be installed and signed in."
								checked={s.startSpotifyHidden}
								onChange={(v) => s.set("startSpotifyHidden", v)}
							/>
						) : null}
						<Switch
							label="Resume songs where they stopped"
							description="If a song stops partway (you skip it, or close Spotify), it picks up from that point the next time it plays, with a Start over button. Play also continues the last song after Spotify was closed."
							checked={s.resumeSongs}
							onChange={(v) => s.set("resumeSongs", v)}
						/>
						{/* A Mac's tray is its menu bar, and its windows come back from the Dock too. */}
						{IS_MAC ? (
							<Switch
								label="Keep running in the menu bar"
								description="Closing the window hides it; the Dock icon or the menu bar icon brings it back, and the menu bar icon controls playback."
								checked={s.closeToTray}
								onChange={(v) => s.set("closeToTray", v)}
							/>
						) : IS_DESKTOP ? (
							<Switch label="Keep running in the tray" description="Closing the window hides it; control playback from the tray icon." checked={s.closeToTray} onChange={(v) => s.set("closeToTray", v)} />
						) : null}
					</SettingsGroup>

					<SettingsGroup title="Lyrics">
						<Switch label="Show lyrics" description={LYRICS_PRIVACY_NOTE} checked={s.lyrics} onChange={(v) => s.set("lyrics", v)} />
						<SliderSetting
							label="Default timing"
							value={lyricsTimingLabel(s.lyricsOffsetMs)}
							hint="For every song, if lyrics run ahead of or behind on your setup. One song out of step? Nudge just that song from the lyrics view; it's remembered."
						>
							<Slider
								label="Default lyrics timing"
								value={s.lyricsOffsetMs / 100}
								min={-LYRICS_OFFSET_LIMIT_MS / 100}
								max={LYRICS_OFFSET_LIMIT_MS / 100}
								step={1}
								showThumb
								disabled={!s.lyrics}
								className={cn(!s.lyrics && "opacity-40")}
								valueText={lyricsTimingLabel(s.lyricsOffsetMs)}
								onChange={(v) => s.set("lyricsOffsetMs", v * 100)}
							/>
						</SliderSetting>
					</SettingsGroup>

					<SettingsGroup title="Keyboard">
						<Switch
							label="Single-key shortcuts"
							description={`Space to play or pause, S, R, L, F, [, / and ?, and G then a letter to go to a page. Turn them off if you use speech input or they get in your way; Shift + arrows, ${IS_MAC ? "⌘K" : "Ctrl + K"} and Esc keep working.`}
							checked={s.singleKeyShortcuts}
							onChange={(v) => s.set("singleKeyShortcuts", v)}
						/>
					</SettingsGroup>
				</div>

				<AccountSettings />
				<AboutSettings />
			</div>
		</Page>
	);
}
