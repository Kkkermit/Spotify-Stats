import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { domAnimation, LazyMotion, MotionConfig } from "framer-motion";
import { Link } from "react-router";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { enterDemo, signOut } from "../../spotify/auth";
import { renderWithProviders } from "../testUtils";
import { MobileNav } from "./MobileNav";

beforeEach(() => enterDemo());
afterEach(() => signOut());

function renderNav() {
	return renderWithProviders(
		<LazyMotion features={domAnimation} strict>
			<MotionConfig reducedMotion="always">
				<MobileNav />
				<Link to="/insights">Elsewhere</Link>
			</MotionConfig>
		</LazyMotion>,
	);
}

describe("<MobileNav /> More sheet", () => {
	it("moves focus into the sheet, keeps Tab inside, and returns focus to More on Escape", async () => {
		const user = userEvent.setup();
		renderNav();
		const more = screen.getByRole("button", { name: "More" });
		await user.click(more);

		const sheet = screen.getByRole("dialog", { name: "More" });
		expect(more).toHaveAttribute("aria-expanded", "true");
		const close = screen.getByRole("button", { name: "Close" });
		expect(close).toHaveFocus();

		await user.tab({ shift: true });
		expect(sheet).toContainElement(document.activeElement as HTMLElement);
		await user.tab();
		expect(close).toHaveFocus();

		await user.keyboard("{Escape}");
		expect(more).toHaveFocus();
		expect(more).toHaveAttribute("aria-expanded", "false");
	});

	it("closes when the page changes some other way (Back, a shortcut)", async () => {
		const user = userEvent.setup();
		renderNav();
		await user.click(screen.getByRole("button", { name: "More" }));
		await user.click(screen.getByRole("link", { name: "Elsewhere" }));
		expect(screen.getByRole("button", { name: "More" })).toHaveAttribute("aria-expanded", "false");
	});
});
