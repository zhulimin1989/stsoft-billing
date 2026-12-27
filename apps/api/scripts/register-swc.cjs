/**
 * Lightweight TypeScript require hook for CLI scripts after the TypeScript 7
 * migration. TypeScript 7 no longer ships the classic JavaScript compiler API
 * used by ts-node; SWC transpiles the same files with Nest-compatible legacy
 * decorators and decorator metadata.
 */
const fs = require('node:fs');
const swc = require('@swc/core');

const COMPILER_OPTIONS = {
  jsc: {
    target: 'es2022',
    parser: {
      syntax: 'typescript',
      tsx: false,
      decorators: true,
      dynamicImport: true,
    },
    transform: {
      legacyDecorator: true,
      decoratorMetadata: true,
    },
    keepClassNames: true,
  },
  module: {
    type: 'commonjs',
    strict: true,
    strictMode: true,
    lazy: false,
    noInterop: false,
  },
  sourceMaps: 'inline',
};

function compileTypeScript(module, filename) {
  const source = fs.readFileSync(filename, 'utf8');
  const { code } = swc.transformSync(source, {
    ...COMPILER_OPTIONS,
    filename,
    configFile: false,
    swcrc: false,
  });
  module._compile(code, filename);
}

require.extensions['.ts'] = compileTypeScript;
require.extensions['.tsx'] = compileTypeScript;
require.extensions['.mts'] = compileTypeScript;
require.extensions['.cts'] = compileTypeScript;
