import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Components } from "../../index";
import { loadSourceBundle } from "../../../tests/source-bundle";

// Needs the real `Components`, so the whole graph: see `loadSourceBundle`.
const OBC = await loadSourceBundle();

type Pair = [number, string];

/** Splits DXF text into group code / value pairs. */
const toPairs = (dxf: string): Pair[] => {
  const lines = dxf.split("\n");
  const pairs: Pair[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    pairs.push([Number(lines[i]), lines[i + 1]]);
  }
  return pairs;
};

/** Groups pairs into records, each starting at a group code 0. */
const toRecords = (pairs: Pair[]) => {
  const records: Pair[][] = [];
  for (const pair of pairs) {
    if (pair[0] === 0) records.push([]);
    records[records.length - 1]?.push(pair);
  }
  return records.map((pairs) => ({
    type: pairs[0][1],
    pairs,
    get: (code: number) => pairs.filter(([c]) => c === code).map(([, v]) => v),
  }));
};

/** Records between `0/TABLE 2/name` and its `0/ENDTAB`. */
const tableRecords = (records: ReturnType<typeof toRecords>, name: string) => {
  const start = records.findIndex(
    (r) => r.type === "TABLE" && r.get(2)[0] === name,
  );
  const end = records.findIndex((r, i) => i > start && r.type === "ENDTAB");
  return records.slice(start + 1, end);
};

describe("DxfExporter", () => {
  let components: Components;
  let dxf: string;

  beforeEach(() => {
    components = new OBC.Components();
    const drawing = new OBC.TechnicalDrawing(components);
    drawing.layers.create("walls", {
      material: new THREE.LineBasicMaterial({ color: 0xff0000 }),
    });
    dxf = components
      .get(OBC.DxfManager)
      .exporter.export([{ drawing, viewports: [{}] }]);
  });

  afterEach(() => {
    components.dispose();
  });

  it("points every layer at a plot style in ACAD_PLOTSTYLENAME", () => {
    const records = toRecords(toPairs(dxf));
    const byHandle = new Map(records.map((r) => [r.get(5)[0], r]));

    const root = records.find(
      (r) => r.type === "DICTIONARY" && r.get(330)[0] === "0",
    )!;
    const rootEntries = root.get(3);
    const plotStyles = byHandle.get(
      root.get(350)[rootEntries.indexOf("ACAD_PLOTSTYLENAME")],
    )!;
    expect(plotStyles.type).toBe("ACDBDICTIONARYWDFLT");

    const layers = tableRecords(records, "LAYER");
    expect(layers.map((r) => r.get(2)[0])).toEqual(["0", "walls"]);
    for (const layer of layers) {
      const [plotStyle] = layer.get(390);
      expect(plotStyle).toBeDefined();
      expect(byHandle.get(plotStyle)?.type).toBe("ACDBPLACEHOLDER");
      expect(plotStyles.get(350)).toContain(plotStyle);
    }
  });

  it("writes the table records and dictionaries R2000 requires", () => {
    const records = toRecords(toPairs(dxf));
    const byHandle = new Map(records.map((r) => [r.get(5)[0], r]));

    expect(tableRecords(records, "LTYPE").map((r) => r.get(2)[0])).toEqual([
      "ByBlock",
      "ByLayer",
      "CONTINUOUS",
    ]);
    expect(tableRecords(records, "DIMSTYLE").map((r) => r.get(2)[0])).toEqual([
      "STANDARD",
    ]);

    const root = records.find(
      (r) => r.type === "DICTIONARY" && r.get(330)[0] === "0",
    )!;
    const groups = root.get(350)[root.get(3).indexOf("ACAD_GROUP")];
    expect(byHandle.get(groups)?.type).toBe("DICTIONARY");
  });

  it("keeps handles unique and below $HANDSEED", () => {
    const pairs = toPairs(dxf);
    const seedAt =
      pairs.findIndex(([c, v]) => c === 9 && v === "$HANDSEED") + 1;
    const seed = parseInt(pairs[seedAt][1], 16);
    const handles = pairs
      .filter(([c], i) => i !== seedAt && (c === 5 || c === 105))
      .map(([, v]) => parseInt(v, 16));
    expect(new Set(handles).size).toBe(handles.length);
    expect(Math.max(...handles)).toBeLessThan(seed);
  });
});
