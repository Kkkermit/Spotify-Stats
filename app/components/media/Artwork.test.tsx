import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Artwork } from "./Artwork";

const image = (url: string) => [{ url, width: null, height: null }];

describe("<Artwork />", () => {
	it("shows a placeholder when the picture fails, and the next picture once it changes", () => {
		const { rerender } = render(<Artwork images={image("https://img.test/broken.jpg")} size={44} alt="Cover" />);
		fireEvent.error(screen.getByRole("img", { name: "Cover" }));
		expect(screen.queryByRole("img", { name: "Cover" })?.tagName).toBe("DIV");

		rerender(<Artwork images={image("https://img.test/next.jpg")} size={44} alt="Cover" />);
		const img = screen.getByRole("img", { name: "Cover" });
		expect(img.tagName).toBe("IMG");
		expect(img).toHaveAttribute("src", "https://img.test/next.jpg");
	});

	it("uses a placeholder when there is no picture", () => {
		render(<Artwork images={[]} size={44} alt="Cover" />);
		expect(screen.getByRole("img", { name: "Cover" }).tagName).toBe("DIV");
	});
});
