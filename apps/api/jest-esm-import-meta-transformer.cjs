/**
 * Jest transformer backed by SWC.
 *
 * TypeScript 7 no longer ships the classic JS compiler API required by ts-jest,
 * so SWC transpiles project TypeScript (including Nest decorator metadata) and
 * ESM-only node_modules packages to CommonJS for Jest. Files from node_modules
 * that use `import.meta.url` to build a `createRequire` are patched before
 * compilation, because TypeScript itself cannot emit CommonJS for `import.meta`.
 */
const crypto = require('node:crypto');
const swc = require('@swc/core');

const IMPORT_META_URL_REPLACEMENT = 'require("url").pathToFileURL(__filename).href';
const TRANSFORMER_VERSION = 'swc-cjs-v2';

function patchImportMeta(sourceText, sourcePath) {
  if (!sourcePath.includes('node_modules')) {
    return sourceText;
  }
  return sourceText
    // In CommonJS the module-local `require` is already anchored to the file.
    // Drop a local `const require = createRequire(import.meta.url)` declaration
    // so it neither shadows nor duplicates the wrapper's `require`.
    .replace(
      /\bconst\s+require\s*=\s*createRequire\(\s*import\.meta\.url\s*\)\s*;?/g,
      '/* jest: use CommonJS require */',
    )
    .replace(/\bcreateRequire\(\s*import\.meta\.url\s*\)/g, 'require')
    .replace(/\bimport\.meta\.url\b/g, IMPORT_META_URL_REPLACEMENT);
}

const JEST_HOISTABLE_METHODS = new Set([
  'mock',
  'unmock',
  'deepUnmock',
  'enableAutomock',
  'disableAutomock',
]);
const JEST_HOIST_HINT = /\bjest\s*\.\s*(?:mock|unmock|deepUnmock|enableAutomock|disableAutomock)\b/;

function isJestObjectExpression(node) {
  if (!node) return false;
  if (node.type === 'Identifier' && node.value === 'jest') return true;
  return node.type === 'CallExpression' && isHoistableJestCall(node);
}

function isHoistableJestCall(node) {
  if (!node || node.type !== 'CallExpression') return false;
  const callee = node.callee;
  if (!callee || callee.type !== 'MemberExpression' || callee.computed) return false;
  if (!callee.property || callee.property.type !== 'Identifier') return false;
  if (!JEST_HOISTABLE_METHODS.has(callee.property.value)) return false;
  return isJestObjectExpression(callee.object);
}

function isHoistableJestStatement(item) {
  return item?.type === 'ExpressionStatement' && isHoistableJestCall(item.expression);
}

/**
 * jest.mock()/jest.unmock() calls must execute before the test file imports the
 * module under test. ts-jest performed this hoisting through TypeScript's AST;
 * SWC emits imports first, so hoist matching top-level calls above the require
 * calls here (keeping the directive prologue, e.g. "use strict", at the top).
 */
function hoistJestCalls(code, sourcePath) {
  if (!JEST_HOIST_HINT.test(code)) return code;
  const ast = swc.parseSync(code, {
    syntax: 'ecmascript',
    jsx: sourcePath.endsWith('.jsx'),
    decorators: true,
    dynamicImport: true,
    comments: true,
  });
  const body = ast.body;
  if (!Array.isArray(body)) return code;
  let directiveCount = 0;
  while (
    directiveCount < body.length &&
    body[directiveCount]?.type === 'ExpressionStatement' &&
    body[directiveCount]?.expression?.type === 'StringLiteral'
  ) {
    directiveCount += 1;
  }
  const hoisted = [];
  const remaining = [];
  for (const item of body.slice(directiveCount)) {
    if (isHoistableJestStatement(item)) hoisted.push(item);
    else remaining.push(item);
  }
  if (hoisted.length === 0) return code;
  ast.body = [...body.slice(0, directiveCount), ...hoisted, ...remaining];
  return swc.printSync(ast, { sourceMaps: 'inline', filename: sourcePath }).code;
}

function isTypeScriptFile(sourcePath) {
  return /\.(?:ts|tsx|mts|cts)$/.test(sourcePath);
}

function transform(sourceText, sourcePath) {
  const patched = patchImportMeta(sourceText, sourcePath);
  const isTypeScript = isTypeScriptFile(sourcePath);
  const result = swc.transformSync(patched, {
    filename: sourcePath,
    configFile: false,
    swcrc: false,
    sourceMaps: 'inline',
    jsc: {
      target: 'es2022',
      parser: isTypeScript
        ? {
            syntax: 'typescript',
            tsx: sourcePath.endsWith('.tsx'),
            decorators: true,
            dynamicImport: true,
          }
        : {
            syntax: 'ecmascript',
            jsx: sourcePath.endsWith('.jsx'),
            decorators: true,
            dynamicImport: true,
          },
      transform: isTypeScript
        ? {
            legacyDecorator: true,
            decoratorMetadata: true,
          }
        : undefined,
      keepClassNames: true,
    },
    module: {
      type: 'commonjs',
      strict: true,
      strictMode: true,
      lazy: false,
      noInterop: false,
    },
  });
  return { code: hoistJestCalls(result.code, sourcePath) };
}

module.exports = {
  process(sourceText, sourcePath) {
    return transform(sourceText, sourcePath);
  },
  processAsync(sourceText, sourcePath) {
    return Promise.resolve(transform(sourceText, sourcePath));
  },
  getCacheKey(sourceText, sourcePath) {
    return crypto
      .createHash('sha1')
      .update(TRANSFORMER_VERSION)
      .update('\0')
      .update(sourcePath)
      .update('\0')
      .update(sourceText)
      .digest('hex');
  },
};
