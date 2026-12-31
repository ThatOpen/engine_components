import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { DECODE_WORKER_SRC } from "./decode-worker-src";
import { fetchSOGChunkRaw, loadSOGChunkData } from "./sog";

// The chunk is generated in code. Its "images" are raw RGBA texels, which the ImageDecoder stub
// below hands back untouched, so the tests cover the unpacking and not WebP itself.

type Texel = [number, number, number, number];

const SCALES = [2, 1, 0.5];

/** Files of a SOG chunk: every splat at the origin, mid grey, with linear scales {@link SCALES}. */
function synthChunk(
  version: number | undefined,
  splats: { quat: Texel; opacity: number }[],
) {
  const texels = (texel: (i: number) => Texel) =>
    new Uint8Array(splats.flatMap((_, i) => texel(i))).buffer;
  const codebook = new Array(256).fill(0);
  const meta = {
    version,
    count: splats.length,
    means: { mins: [0, 0, 0], maxs: [0, 0, 0], files: ["means_l", "means_u"] },
    scales: {
      codebook: codebook.map((_, i) => Math.log(SCALES[i] ?? 1)),
      files: ["scales"],
    },
    quats: { files: ["quats"] },
    sh0: { codebook, files: ["sh0"] },
  };
  return {
    "meta.json": new TextEncoder().encode(JSON.stringify(meta)).buffer,
    means_l: texels(() => [0, 0, 0, 255]),
    means_u: texels(() => [0, 0, 0, 255]),
    scales: texels(() => [0, 1, 2, 255]),
    quats: texels((i) => splats[i].quat),
    sh0: texels((i) => [0, 0, 0, splats[i].opacity]),
  } as Record<string, ArrayBuffer>;
}

const fetcher = (files: Record<string, ArrayBuffer>) => async (url: string) =>
  new Response(files[url.split("/").pop()!]);

class RawImageDecoder {
  private readonly _data: Uint8Array;
  constructor({ data }: { data: ArrayBuffer }) {
    this._data = new Uint8Array(data);
  }
  async decode() {
    const data = this._data;
    const image = {
      displayWidth: data.length / 4,
      displayHeight: 1,
      allocationSize: () => data.length,
      copyTo: async (out: Uint8Array) => out.set(data),
    };
    return { image };
  }
}

/** Runs the decode worker's source on a chunk and returns what it posts back. */
async function decodeInWorker(files: Record<string, ArrayBuffer>) {
  const raw = await fetchSOGChunkRaw("chunk", fetcher(files));
  const scope = {
    ImageDecoder: RawImageDecoder,
    postMessage: vi.fn(),
    onmessage: null as any,
  };
  // eslint-disable-next-line no-new-func
  new Function("self", DECODE_WORKER_SRC)(scope);
  await scope.onmessage({ data: { type: "decode", file: 0, ...raw } });
  const { covA, covB, color } = scope.postMessage.mock.calls[0][0];
  return {
    covA: new Uint16Array(covA),
    covB: new Uint16Array(covB),
    color: new Uint8Array(color),
  };
}

/** [xx, xy, xz, yy, yz, zz] of a splat with linear scales {@link SCALES}, turned by `q`. */
function covariance(q: THREE.Quaternion) {
  const m = new THREE.Matrix4().makeRotationFromQuaternion(q);
  m.scale(new THREE.Vector3().fromArray(SCALES));
  m.multiply(m.clone().transpose());
  const e = m.elements;
  return [e[0], e[4], e[8], e[5], e[9], e[10]];
}

const FLIP = new THREE.Quaternion(1, 0, 0, 0); // Y-down capture -> Y-up
const turn = (x: number, y: number, z: number, angle: number) =>
  new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(x, y, z).normalize(),
    angle,
  );

// Each rotation as splat-transform 3.13.1 stores it in either version.
const CASES: {
  name: string;
  rotation: THREE.Quaternion;
  v2: Texel;
  v3: Texel;
}[] = [
  {
    name: "identity",
    rotation: new THREE.Quaternion(),
    v2: [128, 128, 128, 252],
    v3: [128, 128, 128, 255],
  },
  {
    name: "half-turn about x",
    rotation: turn(1, 0, 0, Math.PI),
    v2: [128, 128, 128, 253],
    v3: [255, 128, 128, 255],
  },
  {
    name: "about y",
    rotation: turn(0, 1, 0, 2.5),
    v2: [184, 128, 128, 254],
    v3: [128, 229, 128, 255],
  },
  {
    name: "about z",
    rotation: turn(0, 0, 1, 2),
    v2: [225, 128, 128, 255],
    v3: [128, 128, 209, 255],
  },
  {
    name: "oblique",
    rotation: turn(1, 2, 3, 1),
    v2: [151, 174, 197, 252],
    v3: [139, 150, 160, 255],
  },
  {
    name: "oblique, negative axis",
    rotation: turn(-3, 1, -2, 2.8),
    v2: [97, 80, 222, 253],
    v3: [37, 158, 67, 255],
  },
];

describe("SplatLoader SOG decoder", () => {
  beforeEach(() => vi.stubGlobal("ImageDecoder", RawImageDecoder));
  afterEach(() => vi.unstubAllGlobals());

  for (const version of [2, 3] as const) {
    it(`decodes the rotations of a version ${version} chunk`, async () => {
      const splats = CASES.map((c) => ({ quat: c[`v${version}`], opacity: 0 }));
      const files = synthChunk(version, splats);
      const { quats } = await loadSOGChunkData("chunk", fetcher(files));
      const { covA, covB } = await decodeInWorker(files);

      CASES.forEach(({ name, rotation }, i) => {
        const expected = FLIP.clone().multiply(rotation);
        const decoded = new THREE.Quaternion().fromArray(quats, i * 4);
        // The formats are accurate to about 2 degrees.
        expect(decoded.angleTo(expected), name).toBeLessThan(0.04);

        const half = [
          ...covA.subarray(i * 4, i * 4 + 3),
          ...covB.subarray(i * 4, i * 4 + 3),
        ];
        const fromCpu = covariance(decoded);
        half.forEach((h, j) => {
          expect(THREE.DataUtils.fromHalfFloat(h), name).toBeCloseTo(
            fromCpu[j],
            2,
          );
        });
      });
    });
  }

  it.each([
    { version: 2, bytes: [0, 51, 204, 255], opacities: [0, 0.2, 0.8, 1] },
    // The square root is stored, 204 is 1, and what lies above is clamped.
    { version: 3, bytes: [0, 102, 204, 255], opacities: [0, 0.25, 1, 1] },
  ])(
    "decodes the opacity of a version $version chunk",
    async ({ version, bytes, opacities }) => {
      const quat: Texel =
        version === 3 ? [128, 128, 128, 255] : [128, 128, 128, 252];
      const files = synthChunk(
        version,
        bytes.map((opacity) => ({ quat, opacity })),
      );
      const { colors } = await loadSOGChunkData("chunk", fetcher(files));
      const { color } = await decodeInWorker(files);
      opacities.forEach((opacity, i) => {
        expect(colors[i * 4 + 3]).toBeCloseTo(opacity, 5);
        expect(Math.abs(color[i * 4 + 3] - opacity * 255)).toBeLessThanOrEqual(
          1,
        );
      });
    },
  );

  it.each([undefined, 4])("rejects a chunk of version %s", async (version) => {
    const files = synthChunk(version, [
      { quat: [128, 128, 128, 255], opacity: 0 },
    ]);
    await expect(fetchSOGChunkRaw("chunk", fetcher(files))).rejects.toThrow(
      `unsupported SOG version ${version} at chunk/meta.json`,
    );
  });
});
