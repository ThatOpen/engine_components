/// <reference types="vitest/config" />
/* eslint-disable import/no-extraneous-dependencies */
import { mergeConfig } from "vite";
import config from "./vite.config";

export default mergeConfig(config, {
  test: { include: ["tests/ids-conformance.suite.ts"] },
});
