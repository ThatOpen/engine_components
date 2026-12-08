import JSZip from "jszip";
import { XMLValidator } from "fast-xml-parser";
import { describe, expect, it } from "vitest";
import { loadSourceBundle } from "../../../tests/source-bundle";

// Needs the real `Components`: see `loadSourceBundle`.
// Based on the tests in #826 by helenkwok.
const OBC = await loadSourceBundle();

const GUID = "2O2Fr$t4X7Zf8NOew3FLOH";
const HIDDEN = "0K5f3$Pz95u8Wq_1mQ1Ab2";

const exportZip = async (
  version: "2.1" | "3",
  options: { strict?: boolean; titles?: (string | undefined)[] } = {},
) => {
  const { strict = false, titles = ["Level 2/North"] } = options;
  const components = new OBC.Components();
  const bcf = components.get(OBC.BCFTopics);
  bcf.setup({
    version,
    types: new Set(["Clash & Coordination"]),
    labels: new Set(["MEP <priority>"]),
    schemaCompliantExport: strict,
  });
  const topic = bcf.create({
    title: "Duct & beam",
    type: "Clash & Coordination",
  });
  bcf.documents.set("a3d5b9c2-1111-4222-8333-444455556666", {
    type: "internal",
    fileName: "R&D notes.txt",
    description: "x < y",
    data: new TextEncoder().encode("hi"),
  } as any);
  const created = titles.map((title) => {
    const vp = components.get(OBC.Viewpoints).create();
    vp.title = title;
    vp.selectionComponents.add(GUID);
    vp.exceptionComponents.add(HIDDEN);
    vp.componentColors.set("FF0000", [GUID]);
    topic.viewpoints.add(vp.guid);
    return vp;
  });
  const blob = await bcf.export([topic]);
  const data = new Uint8Array(await blob.arrayBuffer());
  const zip = await JSZip.loadAsync(data);
  const files = new Map<string, string>();
  for (const [name, file] of Object.entries(zip.files)) {
    if (!file.dir && /(\.xml|\.bcf|\.bcfv|bcf\.version)$/.test(name)) {
      files.set(name, await file.async("string"));
    }
  }
  const bcfvNames = [...files.keys()].filter((n) => n.endsWith(".bcfv"));
  const markup = [...files.entries()].find(([n]) =>
    n.endsWith("markup.bcf"),
  )![1];
  return { files, data, vps: created, bcfvNames, markup };
};

const firstBcfv = (files: Map<string, string>) =>
  [...files.entries()].find(([n]) => n.endsWith(".bcfv"))![1];

describe("BCFTopics export, default (compatible) output", () => {
  it.each(["2.1", "3"] as const)(
    "writes well-formed XML with escaped values (BCF %s)",
    async (version) => {
      const { files } = await exportZip(version);
      for (const [name, xml] of files) {
        expect(XMLValidator.validate(xml), name).toBe(true);
      }
      expect(files.get("extensions.xml")).toMatch(/^<\?xml /);
      expect(files.get("extensions.xml")).toContain(
        "Clash &amp; Coordination",
      );
    },
  );

  it("exports the exception components as exceptions, not the selection", async () => {
    const { files } = await exportZip("3");
    const bcfv = firstBcfv(files);
    const exceptions = bcfv.match(/<Exceptions>([\s\S]*?)<\/Exceptions>/)![1];
    expect(exceptions).toContain(HIDDEN);
    expect(exceptions).not.toContain(GUID);
  });

  it("keeps naming viewpoint files by a safe title, as before", async () => {
    const { bcfvNames, markup } = await exportZip("3", {
      titles: ["North view"],
    });
    expect(bcfvNames).toHaveLength(1);
    expect(bcfvNames[0].endsWith("/North view.bcfv")).toBe(true);
    expect(markup).toContain("North view.bcfv");
  });

  it("falls back to the guid for titles that are paths or repeat", async () => {
    const { bcfvNames, markup, vps } = await exportZip("3", {
      titles: ["Level 2/North", "Same", "Same", undefined, ""],
    });
    const names = bcfvNames.map((n) => n.split("/").slice(1).join("/"));
    expect(bcfvNames.every((n) => n.split("/").length === 2)).toBe(true);
    expect(names.sort()).toEqual(
      [
        `${vps[0].guid}.bcfv`,
        "Same.bcfv",
        `${vps[2].guid}.bcfv`,
        `${vps[3].guid}.bcfv`,
        `${vps[4].guid}.bcfv`,
      ].sort(),
    );
    for (const name of names) expect(markup).toContain(name);
  });

  it("keeps the previous viewpoint layout", async () => {
    const { files } = await exportZip("3");
    const bcfv = firstBcfv(files);
    expect(bcfv).toMatch(/<Color Color="FF0000">\s*<Component IfcGuid=/);
    expect(bcfv.indexOf("<AspectRatio>")).toBeLessThan(
      bcfv.indexOf("<FieldOfView>"),
    );
  });

  it.each(["2.1", "3"] as const)(
    "reads its own export back (BCF %s)",
    async (version) => {
      const { data } = await exportZip(version);
      const components = new OBC.Components();
      const bcf = components.get(OBC.BCFTopics);
      bcf.setup({ version, updateExtensionsOnImport: true });
      const { viewpoints, topics } = await bcf.load(data);
      const [vp] = viewpoints;
      expect([...vp.componentColors.get("FF0000")!]).toEqual([GUID]);
      expect([...vp.exceptionComponents]).toEqual([HIDDEN]);
      expect([...vp.selectionComponents]).toEqual([GUID]);
      // Escaped values decode back to what was written.
      expect(topics[0].title).toBe("Duct & beam");
      expect(bcf.config.types.has("Clash & Coordination")).toBe(true);
    },
  );
});

describe("BCFTopics export, schemaCompliantExport", () => {
  it("names viewpoint files by guid, matching the markup", async () => {
    const { bcfvNames, markup, vps } = await exportZip("3", {
      strict: true,
      titles: ["North view"],
    });
    expect(bcfvNames).toHaveLength(1);
    expect(bcfvNames[0].endsWith(`/${vps[0].guid}.bcfv`)).toBe(true);
    expect(markup).toContain(`${vps[0].guid}.bcfv`);
  });

  it("writes the 3.0 visualization layout", async () => {
    const { files } = await exportZip("3", { strict: true });
    const bcfv = firstBcfv(files);
    expect(bcfv).toMatch(
      /<Color Color="FF0000">\s*<Components>\s*<Component IfcGuid=/,
    );
    expect(bcfv.indexOf("<FieldOfView>")).toBeLessThan(
      bcfv.indexOf("<AspectRatio>"),
    );
    expect(files.get("extensions.xml")).toContain("<Extensions>");
  });

  it("writes the 2.1 visualization layout", async () => {
    const { files } = await exportZip("2.1", { strict: true });
    const bcfv = firstBcfv(files);
    expect(bcfv).toMatch(/<Color Color="FF0000">\s*<Component IfcGuid=/);
    expect(bcfv).not.toContain("<AspectRatio>");
  });

  it.each(["2.1", "3"] as const)(
    "reads its own export back (BCF %s)",
    async (version) => {
      const { data } = await exportZip(version, { strict: true });
      const components = new OBC.Components();
      const bcf = components.get(OBC.BCFTopics);
      bcf.setup({ version });
      const { viewpoints } = await bcf.load(data);
      const [vp] = viewpoints;
      expect([...vp.componentColors.get("FF0000")!]).toEqual([GUID]);
      expect([...vp.exceptionComponents]).toEqual([HIDDEN]);
      expect([...vp.selectionComponents]).toEqual([GUID]);
    },
  );
});
