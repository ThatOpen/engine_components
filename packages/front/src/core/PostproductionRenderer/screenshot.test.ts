// `screenshot()` gives the frame as it is shown, read in the same turn it is
// drawn: the picture the core's WebGPU viewpoint snapshot asks for first. The
// GPU side cannot run here, so it runs on an instance whose canvas and frame
// loop are stubs.
import { afterEach, describe, expect, it, vi } from "vitest";
import * as OBC from "@thatopen/components";
import { PostproductionRenderer } from "./index";

const setup = () => {
  const blobs: { type?: string; quality?: number }[] = [];
  const canvas = {
    toBlob: vi.fn((done: (blob: Blob | null) => void, type?: string, quality?: number) => {
      blobs.push({ type, quality });
      done(new Blob(["png"], { type: type ?? "image/png" }));
    }),
  };
  const renderer = Object.create(
    PostproductionRenderer.prototype,
  ) as PostproductionRenderer;
  Object.assign(renderer, {
    three: { domElement: canvas },
    onAfterUpdate: new OBC.Event(),
    movingResolution: { active: "full" },
    pipelinesBeingMade: 0,
    needsUpdate: false,
  });
  return { renderer, canvas, blobs };
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("PostproductionRenderer.screenshot", () => {
  it("asks for a frame and reads the canvas as a PNG right after it is drawn", async () => {
    const { renderer, canvas, blobs } = setup();
    const shot = renderer.screenshot();
    expect(renderer.needsUpdate).toBe(true);
    expect(canvas.toBlob).not.toHaveBeenCalled();
    renderer.onAfterUpdate.trigger();
    const blob = await shot;
    expect(blob.type).toBe("image/png");
    expect(blobs).toEqual([{ type: "image/png", quality: undefined }]);
    // Nothing is left listening to the frame loop.
    renderer.onAfterUpdate.trigger();
    expect(canvas.toBlob).toHaveBeenCalledTimes(1);
  });

  it("skips a frame drawn at low resolution or with pipelines still being made", async () => {
    const { renderer, canvas } = setup();
    const shot = renderer.screenshot({ type: "image/jpeg", quality: 0.8 });
    (renderer.movingResolution as any).active = "low";
    renderer.needsUpdate = false;
    renderer.onAfterUpdate.trigger();
    expect(canvas.toBlob).not.toHaveBeenCalled();
    expect(renderer.needsUpdate).toBe(true);
    (renderer.movingResolution as any).active = "full";
    renderer.pipelinesBeingMade = 1;
    renderer.needsUpdate = false;
    renderer.onAfterUpdate.trigger();
    expect(canvas.toBlob).not.toHaveBeenCalled();
    expect(renderer.needsUpdate).toBe(true);
    renderer.pipelinesBeingMade = 0;
    renderer.onAfterUpdate.trigger();
    const blob = await shot;
    expect(blob.type).toBe("image/jpeg");
    expect(canvas.toBlob).toHaveBeenCalledWith(expect.any(Function), "image/jpeg", 0.8);
  });

  it("rejects when no frame is drawn in time, the message the core's snapshot reads", async () => {
    vi.useFakeTimers();
    const { renderer, canvas } = setup();
    const shot = renderer.screenshot({ timeoutMs: 100 });
    const failed = expect(shot).rejects.toThrow("no frame was drawn in time");
    vi.advanceTimersByTime(100);
    await failed;
    renderer.onAfterUpdate.trigger();
    expect(canvas.toBlob).not.toHaveBeenCalled();
  });

  it("resamples the frame as shown to the size asked, keeping its proportions", async () => {
    const drawn: number[][] = [];
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => ({ width: 200, height: 100, close: vi.fn() })),
    );
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        constructor(
          public width: number,
          public height: number,
        ) {}
        getContext() {
          return {
            drawImage: (_: unknown, x: number, y: number, w: number, h: number) =>
              drawn.push([x, y, w, h]),
          };
        }
        async convertToBlob(options: { type: string }) {
          return new Blob(["sized"], { type: options.type });
        }
      },
    );
    const { renderer } = setup();
    const shot = renderer.screenshot({ width: 50 });
    renderer.onAfterUpdate.trigger();
    const blob = await shot;
    expect(drawn).toEqual([[0, 0, 50, 25]]);
    expect(blob.type).toBe("image/png");
  });
});
