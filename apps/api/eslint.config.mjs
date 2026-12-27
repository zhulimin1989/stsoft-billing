import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { parser: tsparser, plugin: tseslint } = require("../../scripts/load-typescript-eslint.cjs");

export default [
  {
    files: ["src/**/*.ts", "test/**/*.ts"],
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
      "no-console": "warn",
    },
  },
  {
    ignores: ["dist/", "node_modules/", "prisma/"],
  },
];
