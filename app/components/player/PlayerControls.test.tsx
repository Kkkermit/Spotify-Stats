import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePlayer } from "../../player/store";
import type { Device, PlaybackState } from "../../spotify/types";
import { DeviceList, VolumeControl } from "./PlayerControls";

const device = (over: Partial<Device>): Device => ({
	id: "d",
	name: "Device",
	type: "Computer",
	isActive: false,
	isRestricted: false,
	volumePercent: 50,
	supportsVolume: true,
	...over,
});

const { setVolume } = usePlayer.getState();
afterEach(() => usePlayer.setState({ state: null, setVolume }));

describe("DeviceList", () => {
	it("names device types in words, not Spotify's codes", () => {
		render(
			<DeviceList
				devices={[
					device({ id: "a", name: "Kitchen", type: "CastAudio" }),
					device({ id: "b", name: "Den", type: "AVR" }),
					device({ id: "c", name: "Box", type: "STB" }),
					device({ id: "e", name: "Odd", type: "Something" }),
				]}
				onPick={() => undefined}
			/>,
		);
		expect(screen.getByRole("button", { name: /Kitchen/ })).toHaveTextContent("Chromecast audio");
		expect(screen.getByRole("button", { name: /Den/ })).toHaveTextContent("AV receiver");
		expect(screen.getByRole("button", { name: /Box/ })).toHaveTextContent("Set-top box");
		expect(screen.getByRole("button", { name: /Odd/ })).toHaveTextContent("Device");
		expect(screen.queryByText("CastAudio")).toBeNull();
	});

	it("says why a device can't be picked", () => {
		const onPick = vi.fn();
		render(<DeviceList devices={[device({ name: "Hotel TV", type: "TV", isRestricted: true })]} onPick={onPick} />);
		const button = screen.getByRole("button", { name: /Hotel TV/ });
		expect(button).toBeDisabled();
		expect(button).toHaveTextContent("TV · can't be controlled from here");
	});
});

describe("VolumeControl", () => {
	it("mute is a toggle: it keeps its name and says whether it's on", () => {
		const setVolumeMock = vi.fn(() => Promise.resolve());
		usePlayer.setState({
			setVolume: setVolumeMock,
			state: { device: device({ isActive: true, volumePercent: 40 }) } as unknown as PlaybackState,
		});
		render(<VolumeControl />);
		const mute = screen.getByRole("button", { name: "Mute" });
		expect(mute).toHaveAttribute("aria-pressed", "false");
		fireEvent.click(mute);
		expect(setVolumeMock).toHaveBeenCalledWith(0);
		expect(screen.getByRole("button", { name: "Mute" })).toHaveAttribute("aria-pressed", "true");
		expect(screen.getByRole("slider", { name: "Volume" })).toHaveValue("0");
	});
});
