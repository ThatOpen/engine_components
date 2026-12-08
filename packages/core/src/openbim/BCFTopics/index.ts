import JSZip from "jszip";
import { XMLParser } from "fast-xml-parser";
import { DataMap } from "@thatopen/fragments";
import {
  Component,
  Configurable,
  Disposable,
  Event,
} from "../../core";

import {
  BCFTopic,
  BCFVersion,
  BCFHeaderFile,
  BCFProject,
  Topic,
  extensionsImporter,
  BCFTopicsConfigManager,
  BCFTopicsConfig,
  Comment,
  InternalDocumentReference,
  ExternalDocumentReference,
} from "./src";

import {
  ViewpointComponents,
  BCFViewpoint,
  ViewpointComponent,
  Viewpoint,
  Viewpoints,
  ViewpointCamera,
  ViewpointClippingPlane,
} from "../../core/Viewpoints";

import { XML } from "../../utils";
import { getViewpointFileNames } from "./src/viewpoint-file-names";

// TODO: Extract import/export logic in its own class for better maintenance.

/**
 * BCFTopics manages Building Collaboration Format (BCF) data the engine. It provides functionality for importing, exporting, and manipulating BCF data. 📕 [Tutorial](https://docs.thatopen.com/Tutorials/Components/Core/BCFTopics). 📘 [API](https://docs.thatopen.com/api/@thatopen/components/classes/BCFTopics).
 */
export class BCFTopics
  extends Component
  implements Disposable, Configurable<BCFTopicsConfigManager, BCFTopicsConfig>
{
  static uuid = "de977976-e4f6-4e4f-a01a-204727839802" as const;
  enabled = false;

  static xmlParser = new XMLParser({
    allowBooleanAttributes: true,
    attributeNamePrefix: "",
    ignoreAttributes: false,
    ignoreDeclaration: true,
    ignorePiTags: true,
    numberParseOptions: { leadingZeros: true, hex: true },
    parseAttributeValue: true,
    preserveOrder: false,
    // Decode &amp; &lt; &gt; &quot; &apos; so escaped values (ours and other
    // tools') read back as written, as IDSSpecifications does.
    // fast-xml-parser applies its expansion limits by default.
    processEntities: true,
    removeNSPrefix: true,
    trimValues: true,
  });

  protected _defaultConfig: Required<BCFTopicsConfig> = {
    author: "jhon.doe@example.com",
    version: "2.1",
    types: new Set([
      "Clash",
      "Failure",
      "Fault",
      "Inquiry",
      "Issue",
      "Remark",
      "Request",
    ]),
    statuses: new Set(["Active", "In Progress", "Done", "In Review", "Closed"]),
    priorities: new Set(["On hold", "Minor", "Normal", "Major", "Critical"]),
    labels: new Set(),
    stages: new Set(),
    users: new Set(),
    includeSelectionTag: false,
    updateExtensionsOnImport: true,
    strict: false,
    includeAllExtensionsOnExport: true,
    fallbackVersionOnImport: "2.1",
    ignoreIncompleteTopicsOnImport: false,
    exportCustomDataAsLabels: false,
    schemaCompliantExport: false,
  };

  config = new BCFTopicsConfigManager(
    this,
    this.components,
    "BCF Topics",
    BCFTopics.uuid,
  );

  readonly list = new DataMap<string, Topic>();
  readonly documents = new DataMap<
    string,
    InternalDocumentReference | ExternalDocumentReference
  >();

  /**
   * The project the topics belong to: the `project.bcfp` of the archive.
   * {@link load} sets it when the archive has one, and {@link export} writes
   * it when it is set. `null` by default, and then no `project.bcfp` is
   * written.
   */
  project: BCFProject | null = null;

  readonly onSetup = new Event();
  isSetup = false;
  setup(config?: Partial<BCFTopicsConfig>) {
    if (this.isSetup) return;

    const fullConfig = { ...this._defaultConfig, ...config };

    this.config.version = fullConfig.version;
    this.config.author = fullConfig.author;
    this.config.types = fullConfig.types;
    this.config.statuses = fullConfig.statuses;
    this.config.priorities = fullConfig.priorities;
    this.config.labels = fullConfig.labels;
    this.config.stages = fullConfig.stages;
    this.config.users = fullConfig.users;
    this.config.includeSelectionTag = fullConfig.includeSelectionTag;
    this.config.updateExtensionsOnImport = fullConfig.updateExtensionsOnImport;
    this.config.strict = fullConfig.strict;
    this.config.includeAllExtensionsOnExport =
      fullConfig.includeAllExtensionsOnExport;

    this.config.fallbackVersionOnImport =
      fullConfig.fallbackVersionOnImport || "";

    this.config.ignoreIncompleteTopicsOnImport =
      fullConfig.ignoreIncompleteTopicsOnImport;

    this.config.schemaCompliantExport = fullConfig.schemaCompliantExport;

    this.isSetup = true;
    this.enabled = true;
    this.onSetup.trigger();
  }

  readonly onBCFImported = new Event<Topic[]>();

  /**
   * Creates a new BCFTopic instance and adds it to the list.
   *
   * @param data - Optional partial BCFTopic object to initialize the new topic with.
   * If not provided, default values will be used.
   * @returns The newly created BCFTopic instance.
   */
  create(data?: Partial<BCFTopic>) {
    const topic = new Topic(this.components);
    if (data) {
      topic.guid = data.guid ?? topic.guid;
      topic.set(data);
    } else {
      this.list.set(topic.guid, topic);
    }
    return topic;
  }

  readonly onDisposed = new Event();

  /**
   * Disposes of the BCFTopics component and triggers the onDisposed event.
   *
   * @remarks
   * This method clears the list of topics and triggers the onDisposed event.
   * It also resets the onDisposed event listener.
   */
  dispose() {
    this.list.dispose();
    this.onDisposed.trigger();
    this.onDisposed.reset();
  }

  /**
   * Retrieves the unique set of topic types used across all topics.
   *
   * @returns A Set containing the unique topic types.
   */
  get usedTypes() {
    const types = [...this.list].map(([_, topic]) => topic.type);
    return new Set(types);
  }

  /**
   * Retrieves the unique set of topic statuses used across all topics.
   *
   * @returns A Set containing the unique topic statuses.
   */
  get usedStatuses() {
    const statuses = [...this.list].map(([_, topic]) => topic.status);
    return new Set(statuses);
  }

  /**
   * Retrieves the unique set of topic priorities used across all topics.
   *
   * @returns A Set containing the unique topic priorities.
   * Note: This method filters out any null or undefined priorities.
   */
  get usedPriorities() {
    const priorities = [...this.list]
      .map(([_, topic]) => topic.priority)
      .filter((priority) => priority);
    return new Set(priorities);
  }

  /**
   * Retrieves the unique set of topic stages used across all topics.
   *
   * @returns A Set containing the unique topic stages.
   * Note: This method filters out any null or undefined stages.
   */
  get usedStages() {
    const stages = [...this.list]
      .map(([_, topic]) => topic.stage)
      .filter((stage) => stage);
    return new Set(stages);
  }

  /**
   * Retrieves the unique set of users associated with topics.
   *
   * @returns A Set containing the unique users.
   * Note: This method collects users from the creation author, assigned to, modified author, and comment authors.
   */
  get usedUsers() {
    const users: string[] = [];
    for (const [_, topic] of this.list) {
      users.push(topic.creationAuthor);
      if (topic.assignedTo) users.push(topic.assignedTo);
      if (topic.modifiedAuthor) users.push(topic.modifiedAuthor);
      for (const [_, comment] of topic.comments) {
        users.push(comment.author);
        if (comment.modifiedAuthor) users.push(comment.modifiedAuthor);
      }
    }
    return new Set(users);
  }

  /**
   * Retrieves the unique set of labels used across all topics.
   *
   * @returns A Set containing the unique labels.
   */
  get usedLabels() {
    const labels: string[] = [];
    for (const [_, topic] of this.list) labels.push(...topic.labels);
    return new Set(labels);
  }

  /**
   * Updates the set of extensions (types, statuses, priorities, labels, stages, users) based on the current topics.
   * This method iterates through each topic in the list and adds its properties to the corresponding sets in the config.
   */
  updateExtensions() {
    for (const [_, topic] of this.list) {
      for (const label of topic.labels) this.config.labels.add(label);
      this.config.types.add(topic.type);
      if (topic.priority) this.config.priorities.add(topic.priority);
      if (topic.stage) this.config.stages.add(topic.stage);
      this.config.statuses.add(topic.status);
      this.config.users.add(topic.creationAuthor);
      if (topic.assignedTo) this.config.users.add(topic.assignedTo);
      if (topic.modifiedAuthor) this.config.users.add(topic.modifiedAuthor);
      for (const [_, comment] of topic.comments) {
        this.config.users.add(comment.author);
        if (comment.modifiedAuthor)
          this.config.users.add(comment.modifiedAuthor);
      }
    }
  }

  /**
   * Updates the references to viewpoints in the topics.
   * This function iterates through each topic and checks if the viewpoints exist in the viewpoints list.
   * If a viewpoint does not exist, it is removed from the topic's viewpoints.
   */
  updateViewpointReferences() {
    const viewpoints = this.components.get(Viewpoints);
    for (const [_, topic] of this.list) {
      for (const viewpointID of topic.viewpoints) {
        const exists = viewpoints.list.has(viewpointID);
        if (!exists) topic.viewpoints.delete(viewpointID);
      }
    }
  }

  /**
   * Exports the given topics to a BCF (Building Collaboration Format) zip file.
   *
   * @param topics - The topics to export. Defaults to all topics in the list.
   * @returns A promise that resolves to a Blob containing the exported BCF zip file.
   */
  async export(topics: Iterable<Topic> = this.list.values()) {
    const zip = new JSZip();

    // The spec's own test files and docs write VersionId as "3.0", not "3", and
    // clients that match the version exactly mis-detect the archive otherwise.
    const isV3 = this.config.version === "3";
    const versionId = isV3 ? "3.0" : this.config.version;
    const schemaRelease = isV3 ? "release_3_0" : "release_2_1";

    zip.file(
      "bcf.version",
      `<?xml version="1.0" encoding="UTF-8"?>
    <Version VersionId="${versionId}" xsi:noNamespaceSchemaLocation="https://raw.githubusercontent.com/buildingSMART/BCF-XML/${schemaRelease}/Schemas/version.xsd"
    xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
    </Version>`,
    );

    for (const [guid, doc] of this.documents.entries()) {
      if (doc.type === "external") continue;
      zip.file(
        this.config.version === "2.1" ? doc.fileName : `documents/${guid}`,
        doc.data,
      );
    }

    if (this.config.version === "3") {
      const docTags: string[] = [];
      for (const [guid, doc] of this.documents.entries()) {
        const { type, description } = doc;
        if (type === "external") continue;
        docTags.push(`<Document Guid="${XML.escape(guid)}">
        <Filename>${XML.escape(doc.fileName)}</Filename>
        ${description ? `<Description>${XML.escape(description)}</Description>` : ""}
      </Document>`);
        // zip.file(`documents/${guid}`, doc.data);
      }

      if (docTags.length > 0) {
        zip.file(
          "documents.xml",
          `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
  <DocumentInfo xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="documents.xsd">
    <Documents>
      ${docTags.join("\n")}
    </Documents>
  </DocumentInfo>`,
        );
      }
    }

    if (this.project) {
      zip.file("project.bcfp", this.serializeProject(this.project));
    }

    // The spec requires this file to be named extensions.xml at the archive
    // root. Strict readers resolve it by name and won't find "bcf.extensions".
    zip.file("extensions.xml", this.serializeExtensions());
    const viewpoints = this.components.get(Viewpoints);
    for (const topic of topics) {
      const topicFolder = zip.folder(topic.guid) as JSZip;
      topicFolder.file("markup.bcf", topic.serialize());
      const topicViewpoints = [...topic.viewpoints]
        .map((viewpointID) => viewpoints.list.get(viewpointID))
        .filter((viewpoint) => viewpoint) as Viewpoint[];
      // The markup (Topic.serialize) references the same names.
      const fileNames = getViewpointFileNames(
        topicViewpoints,
        this.config.schemaCompliantExport,
      );
      for (const viewpoint of topicViewpoints) {
        topicFolder.file(
          fileNames.get(viewpoint.guid)!,
          await viewpoint.serialize(),
        );

        const snapshotData = viewpoints.snapshots.get(viewpoint.snapshot);
        if (!snapshotData) continue;
        const snapshotFileName = snapshotData
          ? viewpoint.snapshot
          : viewpoint.guid;
        const snapshotExtension = viewpoints.getSnapshotExtension(
          viewpoint.snapshot,
        );
        topicFolder.file(
          `${snapshotFileName}.${snapshotExtension}`,
          snapshotData,
          {
            binary: true,
          },
        );
      }
    }
    const content = await zip.generateAsync({ type: "blob" });
    return content;
  }

  private serializeProject(project: BCFProject) {
    const attribute = `ProjectId="${XML.escape(project.projectId)}"`;
    const name = (value?: string) =>
      value === undefined ? "" : `<Name>${XML.escape(value)}</Name>`;
    if (this.config.version === "3") {
      // 3.0 requires Name.
      return `<?xml version="1.0" encoding="UTF-8"?>
<ProjectInfo>
  <Project ${attribute}><Name>${XML.escape(project.name ?? "")}</Name></Project>
</ProjectInfo>`;
    }
    // 2.1 requires ExtensionSchema; Name is optional.
    return `<?xml version="1.0" encoding="UTF-8"?>
<ProjectExtension>
  <Project ${attribute}>${name(project.name)}</Project>
  <ExtensionSchema></ExtensionSchema>
</ProjectExtension>`;
  }

  /** Reads a project.bcfp: 2.1 `ProjectExtension` or 3.0 `ProjectInfo`. */
  private parseProject(xml: string): BCFProject | null {
    const data = BCFTopics.xmlParser.parse(xml);
    const project = (data.ProjectInfo ?? data.ProjectExtension)?.Project;
    if (!project || project.ProjectId === undefined) return null;
    const result: BCFProject = { projectId: String(project.ProjectId) };
    if (project.Name !== undefined && project.Name !== "") {
      result.name = String(project.Name);
    }
    return result;
  }

  /**
   * Reads the markup `Header`. Both layouts are accepted whatever the
   * version: 2.1 `Header/File` with `isExternal`, 3.0 `Header/Files/File`
   * with `IsExternal`.
   */
  private getMarkupHeaderFiles(markup: any) {
    const header = markup.Header;
    if (!header || typeof header !== "object") return [];
    let data = header.Files?.File ?? header.File;
    if (data === undefined) return [];
    data = Array.isArray(data) ? data : [data];
    const files: BCFHeaderFile[] = [];
    for (const entry of data) {
      const file: BCFHeaderFile = {};
      files.push(file);
      if (!entry || typeof entry !== "object") continue;
      const text = (value: any) =>
        value === undefined || value === "" ? undefined : String(value);
      const ifcProject = text(entry.IfcProject);
      if (ifcProject) file.ifcProject = ifcProject;
      const element = text(entry.IfcSpatialStructureElement);
      if (element) file.ifcSpatialStructureElement = element;
      const isExternal = entry.IsExternal ?? entry.isExternal;
      if (isExternal !== undefined) {
        file.isExternal = isExternal === true || isExternal === "true";
      }
      const filename = text(entry.Filename);
      if (filename) file.filename = filename;
      const date = text(entry.Date);
      if (date && !Number.isNaN(new Date(date).getTime())) {
        file.date = new Date(date);
      }
      const reference = text(entry.Reference);
      if (reference) file.reference = reference;
    }
    return files;
  }

  private serializeExtensions() {
    // Values are escaped so "&" or "<" in a type, label, etc. stays data.
    const tag = (name: string, value: string) =>
      `<${name}>${XML.escape(value)}</${name}>`;

    const types = [...this.config.types]
      .map((type) => tag("TopicType", type))
      .join("\n");

    const statuses = [...this.config.statuses]
      .map((status) => tag("TopicStatus", status))
      .join("\n");

    const priorities = [...this.config.priorities]
      .map((priority) => tag("Priority", priority))
      .join("\n");

    const labels = [...this.config.labels]
      .map((label) => tag("TopicLabel", label))
      .join("\n");

    const stages = [...this.config.stages]
      .map((stage) => tag("Stage", stage))
      .join("\n");

    const users = [...this.config.users]
      .map((user) => tag("User", user))
      .join("\n");

    // The XML declaration must be the very first characters of the file, or
    // the file is not well-formed XML.
    const root = this.config.schemaCompliantExport
      ? "<Extensions>"
      : `<Extensions xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="your-schema-location.xsd">`;
    return `<?xml version="1.0" encoding="UTF-8"?>
      ${root}
        ${types.length !== 0 ? `<TopicTypes>\n${types}\n</TopicTypes>` : ""}
        ${statuses.length !== 0 ? `<TopicStatuses>\n${statuses}\n</TopicStatuses>` : ""}
        ${priorities.length !== 0 ? `<Priorities>\n${priorities}\n</Priorities>` : ""}
        ${labels.length !== 0 ? `<TopicLabels>\n${labels}\n</TopicLabels>` : ""}
        ${stages.length !== 0 ? `<Stages>\n${stages}\n</Stages>` : ""}
        ${users.length !== 0 ? `<Users>\n${users}\n</Users>` : ""}
      </Extensions>
    `;
  }

  private processMarkupComment(markupComment: any) {
    const {
      Guid,
      Date: CommentDate,
      Author,
      Comment: CommentText,
      Viewpoint,
    } = markupComment;
    if (!(Guid && CommentDate && Author && (Comment || Viewpoint))) return null;
    const comment = new Comment(this.components, CommentText ?? "") as Comment;
    comment.guid = Guid;
    comment.date = new Date(CommentDate);
    comment.author = Author;
    comment.viewpoint = Viewpoint?.Guid;
    comment.modifiedAuthor = markupComment.ModifiedAuthor;
    comment.modifiedDate = markupComment.ModifiedDate
      ? new Date(markupComment.ModifiedDate)
      : undefined;
    return comment;
  }

  private getMarkupComments(markup: any, version: BCFVersion) {
    let data: any;
    if (version === "2.1") data = markup.Comment;
    if (version === "3") data = markup.Topic.Comments?.Comment;
    if (!data) return [];
    data = Array.isArray(data) ? data : [data];
    const comments = data
      .map((comment: any) => this.processMarkupComment(comment))
      .filter((comment: any) => comment) as Comment[];
    const array = Array.isArray(comments) ? comments : [comments];
    return array;
  }

  private getMarkupLabels(markup: any, version: BCFVersion) {
    let data: any;
    if (version === "2.1") data = markup.Topic.Labels;
    if (version === "3") data = markup.Topic.Labels?.Label;
    if (!data) return [];
    const labels: string[] = Array.isArray(data) ? data : [data];
    return labels;
  }

  private getMarkupViewpoints(markup: any, version: BCFVersion) {
    let data: any;
    if (version === "2.1") data = markup.Viewpoints;
    if (version === "3") data = markup.Topic.Viewpoints?.ViewPoint;
    if (!data) return [];
    data = Array.isArray(data) ? data : [data];
    return data;
  }

  private getMarkupRelatedTopics(markup: any, version: BCFVersion) {
    let data: any;
    if (version === "2.1") data = markup.Topic.RelatedTopic;
    if (version === "3") data = markup.Topic.RelatedTopics?.RelatedTopic;
    if (!data) return [];
    const topics: { Guid: string }[] = Array.isArray(data) ? data : [data];
    return topics.map((topic) => topic.Guid);
  }

  private getMarkupDocumentReferences(markup: any, version: BCFVersion) {
    let data: any;
    if (version === "2.1") data = markup.Topic.DocumentReference;
    if (version === "3")
      data = markup.Topic.DocumentReferences?.DocumentReference;
    if (!data) return [];
    const references: any[] = Array.isArray(data) ? data : [data];
    return references;
  }

  /**
   * Loads BCF (Building Collaboration Format) data into the engine.
   *
   * @param world - The default world where the viewpoints are going to be created.
   * @param data - The BCF data to load.
   *
   * @returns A promise that resolves to an object containing the created viewpoints and topics.
   *
   * @throws An error if the BCF version is not supported.
   */
  async load(data: Uint8Array) {
    const {
      fallbackVersionOnImport,
      ignoreIncompleteTopicsOnImport,
      updateExtensionsOnImport,
    } = this.config;
    const zip = new JSZip();
    await zip.loadAsync(data);

    const files = Object.values(zip.files);

    // Get BCF Version from incomming data
    let version = fallbackVersionOnImport;
    const versionFile = files.find((file) => file.name.endsWith(".version"));
    if (versionFile) {
      const versionXML = await versionFile.async("string");
      const bcfVersion = String(
        BCFTopics.xmlParser.parse(versionXML).Version.VersionId,
      );
      // BCF 3.0 archives declare "3.0", which is what we now write too. Older
      // archives (including ones we exported before) say "3". Both mean 3.
      version = (bcfVersion === "3.0" ? "3" : bcfVersion) as BCFVersion;
    }

    if (!(version && (version === "2.1" || version === "3"))) {
      throw new Error(`BCFTopics: ${version} is not supported.`);
    }

    // Get BCF Extensions file. The spec names it extensions.xml; accept the
    // legacy "bcf.extensions" too so archives exported by older versions of
    // this library still import.
    const extensionsFile = files.find(
      (file) =>
        file.name.endsWith("extensions.xml") ||
        file.name.endsWith(".extensions"),
    );

    if (updateExtensionsOnImport && extensionsFile) {
      const extensionsXML = await extensionsFile.async("string");
      extensionsImporter(this, extensionsXML);
    }

    const projectFile = files.find((file) => file.name === "project.bcfp");
    if (projectFile) {
      const project = this.parseProject(await projectFile.async("string"));
      if (project) this.project = project;
    }

    // Viewpoints must be processed first as they don't care about the topic, but the topic and comments care about them
    const createdViewpoints: Viewpoint[] = [];
    const viewpoints = this.components.get(Viewpoints);
    const viewpointFiles = files.filter((file) => file.name.endsWith(".bcfv"));
    for (const viewpointFile of viewpointFiles) {
      const xml = await viewpointFile.async("string");
      const visualizationInfo =
        BCFTopics.xmlParser.parse(xml).VisualizationInfo;
      if (!visualizationInfo) {
        console.warn("Missing VisualizationInfo in Viewpoint");
        continue;
      }

      const bcfViewpoint: Partial<BCFViewpoint> = {};

      const {
        Guid,
        ClippingPlanes,
        Components,
        OrthogonalCamera,
        PerspectiveCamera,
      } = visualizationInfo;

      if (Guid) bcfViewpoint.guid = Guid;

      if (Components) {
        const components: ViewpointComponents = {
          selection: [],
          coloring: [],
          visibility: {
            default_visibility: false,
            exceptions: [],
            view_setup_hints: {
              spaces_visible: false,
              space_boundaries_visible: false,
              openings_visible: false,
            },
          },
        };
        bcfViewpoint.components = components;
        const { Selection, Visibility } = Components;
        if (Selection && Selection.Component) {
          const selectionComponents = Array.isArray(Selection.Component)
            ? Selection.Component
            : [Selection.Component];
          components.selection = selectionComponents
            .map((component: any) => {
              if (!component.IfcGuid) return null;
              return { ifc_guid: component.IfcGuid };
            })
            .filter((data: any) => data !== null);
        }
        if (Visibility && "DefaultVisibility" in Visibility) {
          components.visibility.default_visibility =
            Visibility.DefaultVisibility;
        }
        if (
          Visibility &&
          Visibility.Exceptions &&
          "Component" in Visibility.Exceptions
        ) {
          const { Component } = Visibility.Exceptions;
          const exceptionComponents = Array.isArray(Component)
            ? Component
            : [Component];
          components.visibility.exceptions = exceptionComponents
            .map((component: any) => {
              if (!component.IfcGuid) return null;
              return { ifc_guid: component.IfcGuid };
            })
            .filter((data: any) => data !== null) as ViewpointComponent[];
        }
        let ViewSetupHints;
        if (version === "2.1") {
          ViewSetupHints = Components.ViewSetupHints;
        }
        if (version === "3") {
          ViewSetupHints = Components.Visibility?.ViewSetupHints;
        }
        if (ViewSetupHints) {
          if ("OpeningsVisible" in ViewSetupHints) {
            components.visibility.view_setup_hints.openings_visible =
              ViewSetupHints.OpeningsVisible;
          }
          if ("SpacesVisible" in ViewSetupHints) {
            components.visibility.view_setup_hints.spaces_visible =
              ViewSetupHints.SpacesVisible;
          }
          if ("SpaceBoundariesVisible" in ViewSetupHints) {
            components.visibility.view_setup_hints.space_boundaries_visible =
              ViewSetupHints.SpaceBoundariesVisible;
          }
        }
        const { Coloring } = Components;
        if (Coloring && Coloring.Color) {
          const colors = Array.isArray(Coloring.Color)
            ? Coloring.Color
            : [Coloring.Color];
          for (const colorData of colors) {
            const { Color } = colorData;
            // BCF 3.0 wraps a colour's components in <Components>; 2.1 does not.
            const Component =
              colorData.Components?.Component ?? colorData.Component ?? [];
            if (!(Color.length === 6 || Color.length === 8)) continue;
            const color = Color.length === 6 ? Color : Color.slice(2);
            const colorComponents = Array.isArray(Component)
              ? Component
              : [Component];
            const guids = colorComponents
              .map((component: any) => {
                if (!component?.IfcGuid) return null;
                return { ifc_guid: component.IfcGuid };
              })
              .filter((data: any) => data !== null) as ViewpointComponent[];
            components.coloring.push({
              color,
              components: guids,
            });
          }
        }
      }

      if (OrthogonalCamera || PerspectiveCamera) {
        const camera =
          visualizationInfo.PerspectiveCamera ??
          visualizationInfo.OrthogonalCamera;
        const { CameraViewPoint, CameraDirection, CameraUpVector } = camera;

        // Passed on in BCF axes as format_version 2 (below); Viewpoint.set()
        // converts them to the three.js axes.
        const vector = (v: any) => ({
          x: Number(v?.X ?? 0),
          y: Number(v?.Y ?? 0),
          z: Number(v?.Z ?? 0),
        });

        const viewpointCamera: ViewpointCamera = {
          camera_view_point: vector(CameraViewPoint),
          camera_direction: vector(CameraDirection),
          aspect_ratio: "AspectRatio" in camera ? camera.AspectRatio : 1,
          camera_up_vector: vector(CameraUpVector),
        };

        if ("ViewToWorldScale" in camera) {
          bcfViewpoint.orthogonal_camera = {
            ...viewpointCamera,
            view_to_world_scale: camera.ViewToWorldScale,
          };
        }

        if ("FieldOfView" in camera) {
          bcfViewpoint.perspective_camera = {
            ...viewpointCamera,
            field_of_view: camera.FieldOfView,
          };
        }
      }

      if (ClippingPlanes) {
        const planes: any[] = Array.isArray(ClippingPlanes.ClippingPlane)
          ? ClippingPlanes.ClippingPlane
          : [ClippingPlanes.ClippingPlane];
        // BCF-XML tags are <Location><X>...</X>, kept as they are by the parser.
        const clippingPlanes: ViewpointClippingPlane[] = planes
          .filter((plane) => plane?.Location && plane?.Direction)
          .map(({ Location, Direction }) => {
            return {
              location: {
                x: Number(Location.X),
                y: Number(Location.Y),
                z: Number(Location.Z),
              },
              direction: {
                x: Number(Direction.X),
                y: Number(Direction.Y),
                z: Number(Direction.Z),
              },
            };
          });
        bcfViewpoint.clipping_planes = clippingPlanes;
      }

      // The values above are BCF's own: Z up, model coordinates, clipping
      // plane directions pointing to the clipped half.
      bcfViewpoint.format_version = Viewpoint.jsonFormatVersion;

      const viewpoint = new Viewpoint(this.components, bcfViewpoint);
      // Like Viewpoints.create(), so go() works on imported viewpoints. Their
      // clipping planes are made the first time go() runs with a world.
      viewpoint.world = viewpoints.world;
      createdViewpoints.push(viewpoint);
    }

    // Process markup files
    const topicRelations: { [guid: string]: Set<string> } = {};
    const topics: Topic[] = [];
    const markupFiles = files.filter((file) => file.name.endsWith(".bcf"));
    for (const markupFile of markupFiles) {
      const xml = await markupFile.async("string");
      const markup = BCFTopics.xmlParser.parse(xml).Markup;
      const markupTopic = markup.Topic;
      const {
        Guid,
        TopicType,
        TopicStatus,
        Title,
        CreationDate,
        CreationAuthor,
      } = markupTopic;

      // Required Data
      if (ignoreIncompleteTopicsOnImport) {
        if (
          !(
            Guid &&
            TopicType &&
            TopicStatus &&
            Title &&
            CreationDate &&
            CreationAuthor
          )
        )
          continue;
      }

      const topic = new Topic(this.components);
      topic.guid = Guid ?? topic.guid;
      const relatedTopics = this.getMarkupRelatedTopics(markup, version);
      topicRelations[topic.guid] = new Set(relatedTopics);
      topic.type = TopicType ?? topic.type;
      topic.status = TopicStatus ?? topic.status;
      topic.title = Title ?? topic.title;
      topic.creationDate = CreationDate
        ? new Date(CreationDate)
        : topic.creationDate;
      topic.creationAuthor = CreationAuthor ?? topic.creationAuthor;

      // Optional Data
      topic.serverAssignedId = markupTopic.ServerAssignedId;
      topic.priority = markupTopic.Priority;
      topic.index = markupTopic.Index;
      topic.modifiedDate = markupTopic.ModifiedDate
        ? new Date(markupTopic.ModifiedDate)
        : undefined;
      topic.modifiedAuthor = markupTopic.ModifiedAuthor;
      topic.dueDate = markupTopic.DueDate
        ? new Date(markupTopic.DueDate)
        : undefined;
      topic.assignedTo = markupTopic.AssignedTo;
      topic.description = markupTopic.Description;
      topic.stage = markupTopic.Stage;
      const labels = this.getMarkupLabels(markup, version);
      for (const label of labels) topic.labels.add(label);
      topic.files = this.getMarkupHeaderFiles(markup);

      // Comments
      const comments = this.getMarkupComments(markup, version);
      for (const comment of comments) topic.comments.set(comment.guid, comment);

      // Viewpoints
      const markupViewpoints = this.getMarkupViewpoints(markup, version);
      for (const markupViewpoint of markupViewpoints) {
        if (!(markupViewpoint && markupViewpoint.Guid)) continue;
        const viewpoint = viewpoints.list.get(markupViewpoint.Guid);

        if (!viewpoint) continue;
        topic.viewpoints.add(viewpoint.guid);

        // Snapshot processing
        const snapshotName = `${topic.guid}/${markupViewpoint.Snapshot}`;
        const snapshotFile = files.find(({ name }) => name === snapshotName);
        if (snapshotFile) {
          const buffer = await snapshotFile.async("arraybuffer");
          const bytes = new Uint8Array(buffer);
          // Use viewpoint GUID as the snapshot key since snapshot file names are often identical.
          // A viewpoint can only have one snapshot, so using its GUID as the key is sufficient.
          viewpoints.snapshots.set(viewpoint.guid, bytes);
          viewpoint.snapshot = viewpoint.guid ?? null;
        }
      }

      // Document references
      const markupDocReferences = this.getMarkupDocumentReferences(
        markup,
        version,
      );

      // Get Documents list file. Only for version 3.0
      const documentsFile = files.find((file) => file.name === "documents.xml");
      let documentsData: any[] = [];
      const documentsListXML = await documentsFile?.async("string");
      if (documentsListXML) {
        const data =
          XML.parser.parse(documentsListXML).DocumentInfo?.Documents?.Document;
        documentsData = Array.isArray(data) ? data : [data];
      }

      for (const reference of markupDocReferences) {
        const {
          Description: description,
          // From 3.0
          DocumentGuid,
          Url: url,
          // From 2.1
          isExternal,
          ReferencedDocument,
        } = reference;
        if (DocumentGuid && documentsData.length > 0) {
          const docInfo = documentsData.find(
            ({ Guid }) => Guid === DocumentGuid,
          );
          const docFile = files.find((file) =>
            file.name.endsWith(DocumentGuid),
          );
          const data = await docFile?.async("uint8array");
          if (!(docInfo && data)) continue;
          const { Description: description, Filename: fileName } = docInfo;
          this.documents.set(DocumentGuid, {
            type: "internal",
            fileName,
            description,
            data,
          });
          topic.documentReferences.add(DocumentGuid);
        }
        if (url) {
          const docGuid = this.documents.add({
            type: "external",
            url,
            description,
          });
          topic.documentReferences.add(docGuid);
        }
        if (ReferencedDocument) {
          let docGuid: string | null = null;
          if (isExternal) {
            docGuid = this.documents.add({
              type: "external",
              url: ReferencedDocument,
              description,
            });
          } else {
            const splitPath = ReferencedDocument.split("/");
            const fileName = splitPath[splitPath.length - 1];
            const docFile = files.find((file) => file.name.endsWith(fileName));
            const data = await docFile?.async("uint8array");
            if (!data) continue;
            docGuid = this.documents.add({
              type: "internal",
              fileName,
              data,
              description,
            });
          }
          topic.documentReferences.add(docGuid);
        }
      }

      this.list.set(topic.guid, topic);
      topics.push(topic);
    }

    for (const topicID in topicRelations) {
      const topic = this.list.get(topicID);
      if (!topic) continue;
      const relations = topicRelations[topicID];
      for (const guid of relations) {
        topic.relatedTopics.add(guid);
      }
    }

    this.onBCFImported.trigger(topics);
    return { viewpoints: createdViewpoints, topics };
  }
}

export * from "./src";
