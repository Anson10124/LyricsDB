import { config } from "@repo/eslint-config/react-internal";

/** @type {import("eslint").Linter.Config[]} */
export default [
  { ignores: [".wxt/**", ".output/**"] },
  ...config,
];
