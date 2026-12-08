// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { Mouse } from "./mouse";

const pointer = (type: string, clientX: number, clientY: number) =>
  new PointerEvent(type, { clientX, clientY, bubbles: true });

describe("Mouse tracks pointerdown (#882)", () => {
  it("reports the pressed position inside a pointerdown listener", () => {
    const dom = document.createElement("canvas");
    document.body.appendChild(dom);
    const mouse = new Mouse(dom);

    // Registered after the Mouse, like an app's handler.
    const seen: number[][] = [];
    dom.addEventListener("pointerdown", () => {
      const raw = mouse.rawPosition;
      seen.push([raw.x, raw.y]);
    });

    // Two taps with no pointermove in between, as on a touch screen.
    dom.dispatchEvent(pointer("pointerdown", 300, 250));
    dom.dispatchEvent(pointer("pointerdown", 900, 600));
    expect(seen).toEqual([
      [300, 250],
      [900, 600],
    ]);

    mouse.dispose();
    dom.remove();
  });
});
