import { describe, expect, it } from "vitest";
import { loadSourceBundle } from "../../../tests/source-bundle";

// Needs the real `Components`: see `loadSourceBundle`.
const OBC = await loadSourceBundle();

describe("Viewpoint.go", () => {
  // As the beta: `go()` says whether it went. Without a world there is nowhere to go, so `false`, not a throw (apps
  // read the result, and a throw where 3.6.0 returned would be a breaking change in a patch).
  it("resolves false when the viewpoint has no world", async () => {
    const components = new OBC.Components();
    const viewpoints = components.get(OBC.Viewpoints);
    expect(viewpoints.world).toBeNull();
    const viewpoint = viewpoints.create();
    await expect(viewpoint.go()).resolves.toBe(false);
    components.dispose();
  });
});
