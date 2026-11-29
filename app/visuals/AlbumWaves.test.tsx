import { render, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { AlbumWaves } from "./AlbumWaves";
import type { RGB } from "./palette";

/** A WebGL context whose shaders never compile, as some drivers hand out. */
function brokenContext() {
	const loseContext = vi.fn();
	const gl = {
		VERTEX_SHADER: 1,
		FRAGMENT_SHADER: 2,
		COMPILE_STATUS: 3,
		LINK_STATUS: 4,
		createShader: () => ({}),
		shaderSource: () => undefined,
		compileShader: () => undefined,
		getShaderParameter: () => false,
		createProgram: () => ({}),
		getExtension: (name: string) => (name === "WEBGL_lose_context" ? { loseContext } : null),
	};
	return { gl, loseContext };
}

const COLORS: RGB[] = [
	[40, 90, 30],
	[120, 200, 80],
	[10, 50, 20],
	[30, 80, 50],
];

it("hands back the GPU context when the shader won't build, and falls back to CSS", async () => {
	const contexts: ReturnType<typeof brokenContext>[] = [];
	const getContext = () => {
		const context = brokenContext();
		contexts.push(context);
		return context.gl;
	};
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(getContext as unknown as HTMLCanvasElement["getContext"]);
	const { container } = render(<AlbumWaves colors={COLORS} motion="still" />);
	await waitFor(() => expect(container.firstElementChild).toHaveAttribute("data-renderer", "css"));
	// One context to check that WebGL exists, one for the waves themselves: both released.
	expect(contexts).toHaveLength(2);
	for (const context of contexts) expect(context.loseContext).toHaveBeenCalled();
});
