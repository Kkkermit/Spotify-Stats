import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import App from "./App";
import { signOut } from "./spotify/auth";
import { useSettings } from "./settings/store";

afterEach(() => signOut());

describe("<App />", () => {
	it("welcomes signed-out visitors with clear next steps", async () => {
		render(<App />);
		expect(await screen.findByRole("heading", { level: 1, name: /your spotify, by the numbers/i })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: /connect spotify/i })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: /explore the demo/i })).toBeInTheDocument();
		expect(screen.getByText(/not affiliated with spotify/i)).toBeInTheDocument();
	});

	it("opens the demo dashboard with navigation and a player", { timeout: 15_000 }, async () => {
		const user = userEvent.setup();
		render(<App />);
		await user.click(await screen.findByRole("button", { name: /explore the demo/i }));
		expect(await screen.findByRole("heading", { level: 1, name: /good (morning|afternoon|evening)|up late/i }, { timeout: 5000 })).toBeInTheDocument();
		const nav = screen.getAllByRole("navigation", { name: "Main" })[0];
		expect(within(nav).getByRole("link", { name: /overview/i })).toHaveAttribute("aria-current", "page");
		expect(screen.getByRole("region", { name: "Player" })).toBeInTheDocument();
		expect(await screen.findByRole("table", { name: /top tracks this month/i }, { timeout: 5000 })).toBeInTheDocument();
	});

	it("applies theme and transparency settings to the document", async () => {
		render(<App />);
		useSettings.getState().set("theme", "light");
		useSettings.getState().set("transparency", true);
		useSettings.getState().set("transparencyLevel", 50);
		await screen.findByRole("heading", { level: 1 });
		await new Promise((r) => setTimeout(r, 0));
		const root = document.documentElement;
		expect(root.dataset.theme).toBe("light");
		expect(root.dataset.transparent).toBe("true");
		expect(root.style.getPropertyValue("--bg-alpha")).toBe("0.5");
		useSettings.getState().reset();
	});
});
