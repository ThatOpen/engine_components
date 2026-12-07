import { afterEach, describe, expect, it, vi } from "vitest";
import { loadSourceBundle } from "../../../../tests/source-bundle";

// SimpleRenderer pulls in the whole graph: see `loadSourceBundle`.
const OBC = await loadSourceBundle();

/**
 * A SimpleRenderer without a GPU: only the fields the resize refresh reads.
 * The constructor needs a real WebGL context, so it is skipped.
 */
const fakeRenderer = () => {
  const update = vi.fn();
  const renderer = Object.create(OBC.SimpleRenderer.prototype);
  Object.assign(renderer, {
    enabled: true,
    _fragmentsResizeTimer: null,
    _fragmentsResizePending: false,
    components: { get: () => ({ initialized: true, core: { update } }) },
  });
  return { renderer, update };
};

describe("SimpleRenderer.updateFragmentsOnResize (#791)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("updates once right away, once per 100 ms, and once at the end", () => {
    vi.useFakeTimers();
    const { renderer, update } = fakeRenderer();
    for (let i = 0; i < 5; i++) renderer.updateFragmentsAfterResize();
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(true);
    vi.advanceTimersByTime(100);
    expect(update).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(500);
    expect(update).toHaveBeenCalledTimes(2);
  });

  it("is off by default", () => {
    expect(
      Object.getOwnPropertyDescriptor(OBC.SimpleRenderer.prototype, "updateFragmentsOnResize"),
    ).toBeUndefined();
  });
});
