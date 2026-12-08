import JSZip from "jszip";
import { XMLValidator } from "fast-xml-parser";
import { describe, expect, it } from "vitest";
import { loadSourceBundle } from "../../../tests/source-bundle";

// Needs the real `Components`: see `loadSourceBundle`.
const OBC = await loadSourceBundle();

const TOPIC = "5e2d9c11-7a0b-4f3e-8c21-9a8b7c6d5e4f";
const PROJECT = "0Qb3$Ka9P1vB2x_Ld7rT4m";
const STOREY = "2Zx8Lk$4Rf0Ee3_Hm9qW1n";
const PROJECT_ID = "f1e2d3c4-b5a6-4978-8695-a4b3c2d1e0f9";
const DATE = "2026-11-20T09:30:00.000Z";

const header21 = `<Header>
    <File IfcProject="${PROJECT}" IfcSpatialStructureElement="${STOREY}" isExternal="false">
      <Filename>Architecture_v12.ifc</Filename>
      <Date>${DATE}</Date>
      <Reference>../Architecture_v12.ifc</Reference>
    </File>
    <File isExternal="true">
      <Filename>Structure &amp; MEP.ifc</Filename>
      <Reference>https://example.com/models/structure.ifc</Reference>
    </File>
  </Header>`;

const header30 = `<Header>
    <Files>
      <File IfcProject="${PROJECT}" IfcSpatialStructureElement="${STOREY}" IsExternal="false">
        <Filename>Architecture_v12.ifc</Filename>
        <Date>${DATE}</Date>
        <Reference>../Architecture_v12.ifc</Reference>
      </File>
      <File IsExternal="true">
        <Filename>Structure &amp; MEP.ifc</Filename>
        <Reference>https://example.com/models/structure.ifc</Reference>
      </File>
    </Files>
  </Header>`;

const project21 = `<?xml version="1.0" encoding="UTF-8"?>
<ProjectExtension xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <Project ProjectId="${PROJECT_ID}"><Name>Hospital &amp; Clinic</Name></Project>
  <ExtensionSchema></ExtensionSchema>
</ProjectExtension>`;

const project30 = `<?xml version="1.0" encoding="UTF-8"?>
<ProjectInfo>
  <Project ProjectId="${PROJECT_ID}"><Name>Hospital &amp; Clinic</Name></Project>
</ProjectInfo>`;

/** An archive written by another tool, with a Header and a project.bcfp. */
const makeArchive = async (version: "2.1" | "3") => {
  const zip = new JSZip();
  zip.file(
    "bcf.version",
    `<?xml version="1.0" encoding="UTF-8"?><Version VersionId="${version === "3" ? "3.0" : "2.1"}"/>`,
  );
  zip.file("project.bcfp", version === "3" ? project30 : project21);
  zip.folder(TOPIC)!.file(
    "markup.bcf",
    `<?xml version="1.0" encoding="UTF-8"?>
<Markup>
  ${version === "3" ? header30 : header21}
  <Topic Guid="${TOPIC}" TopicType="Issue" TopicStatus="Active">
    <Title>Clash</Title>
    <CreationDate>${DATE}</CreationDate>
    <CreationAuthor>a@example.com</CreationAuthor>
  </Topic>
</Markup>`,
  );
  return new Uint8Array(await zip.generateAsync({ type: "uint8array" }));
};

const expectedFiles = [
  {
    ifcProject: PROJECT,
    ifcSpatialStructureElement: STOREY,
    isExternal: false,
    filename: "Architecture_v12.ifc",
    date: new Date(DATE),
    reference: "../Architecture_v12.ifc",
  },
  {
    isExternal: true,
    filename: "Structure & MEP.ifc",
    reference: "https://example.com/models/structure.ifc",
  },
];

const readZip = async (blob: Blob) => {
  const zip = await JSZip.loadAsync(new Uint8Array(await blob.arrayBuffer()));
  const files = new Map<string, string>();
  for (const [name, file] of Object.entries(zip.files)) {
    if (!file.dir) files.set(name, await file.async("string"));
  }
  const markup = [...files.entries()].find(([n]) =>
    n.endsWith("markup.bcf"),
  )![1];
  return { files, markup };
};

describe("BCFTopics markup Header and project.bcfp (#883)", () => {
  it.each(["2.1", "3"] as const)(
    "reads the Header files and the project (BCF %s)",
    async (version) => {
      const components = new OBC.Components();
      const bcf = components.get(OBC.BCFTopics);
      bcf.setup({ version });
      const { topics } = await bcf.load(await makeArchive(version));
      expect(topics[0].files).toEqual(expectedFiles);
      expect(bcf.project).toEqual({
        projectId: PROJECT_ID,
        name: "Hospital & Clinic",
      });
      components.dispose();
    },
  );

  it.each(["2.1", "3"] as const)(
    "keeps them on an import and export round trip (BCF %s)",
    async (version) => {
      const components = new OBC.Components();
      const bcf = components.get(OBC.BCFTopics);
      bcf.setup({ version });
      const { topics } = await bcf.load(await makeArchive(version));
      const { files, markup } = await readZip(await bcf.export(topics));
      for (const [name, xml] of files) {
        if (/(\.xml|\.bcf|\.bcfp|bcf\.version)$/.test(name)) {
          expect(XMLValidator.validate(xml), name).toBe(true);
        }
      }
      // Header comes before Topic in the Markup sequence.
      expect(markup.indexOf("<Header>")).toBeGreaterThan(-1);
      expect(markup.indexOf("<Header>")).toBeLessThan(markup.indexOf("<Topic"));
      if (version === "3") {
        expect(markup).toMatch(/<Header>\s*<Files>\s*<File /);
        expect(markup).toContain('IsExternal="false"');
        expect(files.get("project.bcfp")).toMatch(/<ProjectInfo[ >]/);
      } else {
        expect(markup).toMatch(/<Header>\s*<File /);
        expect(markup).toContain('isExternal="false"');
        expect(files.get("project.bcfp")).toMatch(/<ProjectExtension[ >]/);
        expect(files.get("project.bcfp")).toContain("<ExtensionSchema");
      }

      const other = new OBC.Components();
      const back = other.get(OBC.BCFTopics);
      back.setup({ version });
      const blob = await bcf.export(topics);
      const again = await back.load(new Uint8Array(await blob.arrayBuffer()));
      expect(again.topics[0].files).toEqual(expectedFiles);
      expect(back.project).toEqual(bcf.project);
      components.dispose();
      other.dispose();
    },
  );

  it("writes files and project set by the app", async () => {
    const components = new OBC.Components();
    const bcf = components.get(OBC.BCFTopics);
    bcf.setup({ version: "3" });
    const topic = bcf.create({
      title: "Set by the app",
      files: [{ filename: "A.ifc", ifcProject: PROJECT }],
    });
    expect(topic.files).toEqual([{ filename: "A.ifc", ifcProject: PROJECT }]);
    bcf.project = { projectId: PROJECT_ID, name: "Hospital" };
    const { files, markup } = await readZip(await bcf.export([topic]));
    expect(markup).toContain("<Filename>A.ifc</Filename>");
    expect(files.get("project.bcfp")).toContain(`ProjectId="${PROJECT_ID}"`);
    expect(topic.toJSON().files).toEqual([
      { filename: "A.ifc", ifc_project: PROJECT },
    ]);
    components.dispose();
  });

  it.each(["2.1", "3"] as const)(
    "writes no Header and no project.bcfp when none is set, as before (BCF %s)",
    async (version) => {
      const components = new OBC.Components();
      const bcf = components.get(OBC.BCFTopics);
      bcf.setup({ version });
      const topic = bcf.create({ title: "Plain" });
      expect(topic.files).toEqual([]);
      expect(bcf.project).toBeNull();
      const { files, markup } = await readZip(await bcf.export([topic]));
      expect(markup).not.toContain("<Header");
      expect(files.has("project.bcfp")).toBe(false);
      expect(topic.toJSON()).not.toHaveProperty("files");
      components.dispose();
    },
  );
});
