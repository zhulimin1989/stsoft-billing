import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { parser: tsparser, plugin: tseslint } = require("../../scripts/load-typescript-eslint.cjs");

export default [
  {
    files: ["tests/**/*.ts", "playwright.config.ts"],
    languageOptions: {
      parser: tsparser,
      parserOptions: {
        sourceType: "module",
      },
    },
    plugins: {
      "@typescript-eslint": tseslint,
    },
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/no-explicit-any": "warn",
      "no-console": "off",
    },
  },
  {
    ignores: ["node_modules/", "test-results/", "playwright-report/"],
  },
];
