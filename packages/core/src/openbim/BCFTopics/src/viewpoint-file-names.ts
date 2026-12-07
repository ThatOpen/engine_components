import { Viewpoint } from "../../../core/Viewpoints";

/**
 * The .bcfv file name of each viewpoint of a topic, keyed by viewpoint guid.
 * Both the archive entry (BCFTopics.export) and the markup reference
 * (Topic.serialize) use it, so they always match.
 *
 * With `byGuid`, every file is named by guid. Otherwise a viewpoint keeps the
 * name used so far, its title, unless the title cannot be a file name in the
 * topic folder (empty, holds a path separator, or already taken by another
 * viewpoint of the same topic): then it falls back to the guid instead of
 * writing a nested path or overwriting the other viewpoint.
 */
export function getViewpointFileNames(
  viewpoints: Iterable<Viewpoint>,
  byGuid: boolean,
) {
  const names = new Map<string, string>();
  const taken = new Set<string>();
  for (const viewpoint of viewpoints) {
    const { title, guid } = viewpoint;
    let base = guid;
    if (!byGuid && title !== undefined && title !== null) {
      const safe = title.length > 0 && !/[\\/]/.test(title);
      if (safe && !taken.has(title)) base = title;
    }
    taken.add(base);
    names.set(guid, `${base}.bcfv`);
  }
  return names;
}
