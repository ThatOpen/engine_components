// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import * as OBC from "@thatopen/components";
import { PointCloudLoader } from "./index";

// Stands in for the real package so the default path can be observed: its
// loadPointCloud fails with "auto", the provided one with "provided".
vi.mock("potree-core", () => ({
  Potree: class {
    async loadPointCloud() {
      throw new Error("auto");
    }
  },
}));

// load() needs a world before it reaches potree; the world itself is never used
// because both fake modules stop the load right after `loadPointCloud`.
const loaderWithWorld = () => {
  const loader = new PointCloudLoader(new OBC.Components());
  (loader as any)._world = {};
  return loader;
};

describe("PointCloudLoader potree module", () => {
  afterEach(() => {
    PointCloudLoader.potree = null;
  });

  it("is not provided by default", () => {
    expect(PointCloudLoader.potree).toBeNull();
  });

  it("imports potree-core by itself when the app provides nothing", async () => {
    await expect(loaderWithWorld().load("https://x/cloud")).rejects.toThrow(
      "auto",
    );
  });

  it("uses the module the app provides and never imports potree-core", async () => {
    const created: unknown[] = [];
    PointCloudLoader.potree = {
      Potree: class {
        constructor() {
          created.push(this);
        }

        async loadPointCloud() {
          throw new Error("provided");
        }
      },
    };
    await expect(loaderWithWorld().load("https://x/cloud")).rejects.toThrow(
      "provided",
    );
    expect(created).toHaveLength(1);
  });
});
