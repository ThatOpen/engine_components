/* eslint-disable import/no-extraneous-dependencies */
import * as fs from "fs";
import * as path from "path";
import { defineConfig } from "vite";
import { globSync } from "glob";

const writeIndexHTML = () => {
  let links: string = "";
  const examplePaths = globSync("packages/**/src/**/example.html");
  for (const examplePath of examplePaths) {
    const directory = path.dirname(examplePath);
    const packageNameMatch = directory.match(/packages[\\\/]([^\\\/]+)/);
    if (!(packageNameMatch && packageNameMatch.length > 1)) continue;
    const packageName = packageNameMatch[1];
    const exampleName = path.basename(directory);
    links += `<a style="width: fit-content;" href="./${examplePath}">${packageName}/${exampleName}</a>\n`;
  }
  const index = `
  <!DOCTYPE html>
  <html lang="en">
  
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Examples Index</title>
    <style>
      * {
        margin: 0;
      }
  
      html {
        font-family: sans-serif;
      }
  
      body {
        padding: 1rem;
      }
    </style> 
  </head>
  
  <body>
    <div style="display: flex; flex-direction: column; gap: 1rem;">
      <h3>Choose an example</h3>
      ${links}
    </div>
  </body>
  
  </html>
      `;
  fs.writeFileSync("./index.html", index);
};

const createIndex = () => ({
  name: "create-index",
  configureServer() {
    // fs.watch("./packages", { recursive: true }, writeIndexHTML);
    writeIndexHTML();
  },
});

// WebGPU mode for the examples: `yarn dev-webgpu` (vite --mode webgpu).
// The examples are written once; in this mode the dev server
// 1. resolves `three` to its WebGPU build, and the WebGL-only line and
//    postprocessing addons to the shims in packages/front/webgpu, and
// 2. passes `mode: "webgpu"` to every renderer an example creates.
// Without `--mode webgpu` nothing here applies.
const rendererCall =
  /new (OBC\.SimpleRenderer|OBF\.PostproductionRenderer|OBF\.RendererWith2D)\(\s*components,\s*container\s*(\)|,\s*\{)/g;

const webgpuExamples = () => ({
  name: "examples-webgpu-mode",
  enforce: "pre" as const,
  transform(code: string, id: string) {
    const file = id.split("?")[0].replace(/\\/g, "/");
    if (!/\/packages\/[^/]+\/src\/.*\/example\.ts$/.test(file)) return null;
    const out = code.replace(rendererCall, (_, renderer, end) =>
      end === ")"
        ? `new ${renderer}(components, container, { mode: "webgpu" })`
        : `new ${renderer}(components, container, { mode: "webgpu", `,
    );
    return out === code ? null : { code: out, map: null };
  },
});

const webgpuAlias = () => {
  const shims = path.resolve(__dirname, "packages/front/webgpu");
  return [
    { find: /^three$/, replacement: "three/webgpu" },
    {
      find: /^three\/(examples\/jsm|addons)\/lines\/(Line2|LineSegments2|LineMaterial|Wireframe)(\.js)?$/,
      replacement: `${shims}/lines.mjs`,
    },
    {
      find: /^three\/(examples\/jsm|addons)\/postprocessing\/.*$/,
      replacement: `${shims}/webgl-addons-stub.mjs`,
    },
  ];
};

export default defineConfig(({ mode }) => {
  const webgpu = mode === "webgpu";
  return {
    plugins: webgpu ? [createIndex(), webgpuExamples()] : [createIndex()],
    resolve: {
      // Workspaces install their own copy of three; without dedupe the dev
      // server serves two or three instances and three.js prints the
      // "Multiple instances of Three.js being imported" warning.
      dedupe: ["three"],
      ...(webgpu ? { alias: webgpuAlias() } : {}),
    },
  };
});
