/**
 * Load @typescript-eslint with the classic TypeScript 6 compiler API.
 *
 * The project compiles with TypeScript 7 (native Go compiler), whose npm
 * package intentionally no longer exports the classic JavaScript compiler API.
 * @typescript-eslint 8.x still imports that API for its syntax parser. The
 * TypeScript 6 copy already installed for @nestjs/cli is used for the lifetime
 * of the ESLint process only; application code and tsc use TypeScript 7.
 */
const path = require('node:path');
const Module = require('node:module');

const nestCliPackage = require.resolve('@nestjs/cli/package.json');
const classicTypeScriptDir = path.join(path.dirname(nestCliPackage), 'node_modules', 'typescript');
const classicTypeScriptEntry = require.resolve(path.join(classicTypeScriptDir, 'lib', 'typescript.js'));
const originalResolveFilename = Module._resolveFilename;

Module._resolveFilename = function resolveWithClassicTypeScript(
  request,
  parent,
  isMain,
  options,
) {
  if (
    typeof request === 'string' &&
    (request === 'typescript' || request.startsWith('typescript/'))
  ) {
    const parentFile = parent && parent.filename
      ? parent.filename.replace(/\\/g, '/')
      : '';
    if (
      parentFile.includes('/node_modules/') &&
      !parentFile.includes('/node_modules/typescript/')
    ) {
      const suffix = request.slice('typescript'.length);
      return originalResolveFilename.call(
        this,
        suffix ? path.join(classicTypeScriptDir, suffix) : classicTypeScriptEntry,
        parent,
        isMain,
        options,
      );
    }
  }
  return originalResolveFilename.call(this, request, parent, isMain, options);
};

const parser = require('@typescript-eslint/parser');
const plugin = require('@typescript-eslint/eslint-plugin');

module.exports = { parser, plugin };
