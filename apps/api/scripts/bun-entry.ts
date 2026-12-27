/**
 * Standalone Bun executable entry shim.
 *
 * Assets embedded with `compile.assets` live under `import.meta.dir`
 * (`B:/~BUN/root` on Windows) inside the virtual filesystem. The application
 * code resolves several runtime files from its own `__dirname`, which still
 * points at the build-time directory, so this shim redirects those lookups to
 * the embedded copies before the app is loaded:
 *
 *   - Prisma query engine (PRISMA_QUERY_ENGINE_LIBRARY + process.dlopen shim)
 *   - geoip-lite databases (GEODATADIR + fs sync-open shim for embedded files)
 *   - invoice template assets (globalThis.__BUN_EMBEDDED_ROOT__)
 */
import { join } from 'node:path';
import { PassThrough } from 'node:stream';

// In regular --compile builds import.meta.dir is the virtual root
// (B:/~BUN/root); with bytecode builds the module runs in CJS mode where
// Bun.main points at the executable inside the same virtual root.
const bunMain = String((Bun as any).main ?? '');
const embeddedRoot = bunMain.includes('~BUN') ? join(bunMain, '..') : import.meta.dir;
const embeddedFiles: Array<{ name: string }> = (Bun as any).embeddedFiles ?? [];

const req = require as NodeRequire;

// --- Prisma: embedded native query engine ----------------------------------
const prismaEngine = embeddedFiles.find((file) => /^(lib)?query_engine[-.].*\.node$/.test(file.name));
if (prismaEngine) {
  process.env.PRISMA_QUERY_ENGINE_LIBRARY =
    process.env.PRISMA_QUERY_ENGINE_LIBRARY || join(embeddedRoot, prismaEngine.name);
}

const originalDlopen = process.dlopen;
let loadingEmbeddedAddon = false;
(process as any).dlopen = function patchedDlopen(module: any, filename: any, flags?: any) {
  const raw = String(filename ?? '');
  const normalized = raw.startsWith('\\\\?\\') ? raw.slice(4) : raw;
  if (normalized.includes('~BUN') && !loadingEmbeddedAddon) {
    // Bun's require() sets up embedded-addon extraction and then calls
    // process.dlopen again; let that nested call fall through to the original.
    loadingEmbeddedAddon = true;
    try {
      module.exports = req(normalized);
    } finally {
      loadingEmbeddedAddon = false;
    }
    return;
  }
  return (originalDlopen as any).call(process, module, filename, flags);
};

// --- geoip-lite: embedded data directory -----------------------------------
process.env.GEODATADIR = process.env.GEODATADIR || join(embeddedRoot, 'data');

const fs = req('node:fs') as typeof import('node:fs');
const embeddedFds = new Map<number, Buffer>();
let nextEmbeddedFd = 1_000_000_000;

function isEmbeddedVirtualPath(path: unknown): path is string {
  return typeof path === 'string' && (path.startsWith(embeddedRoot) || path.includes('~BUN'));
}

const originalOpenSync = fs.openSync;
fs.openSync = function patchedOpenSync(path: any, flags: any, mode?: any) {
  try {
    return originalOpenSync.call(fs, path, flags, mode);
  } catch (error: any) {
    if (isEmbeddedVirtualPath(path) && (error?.code === 'ENOENT' || error?.code === 'EBADF')) {
      const data = fs.readFileSync(path);
      const fd = nextEmbeddedFd++;
      embeddedFds.set(fd, data);
      return fd;
    }
    throw error;
  }
} as typeof fs.openSync;

const originalFstatSync = fs.fstatSync;
fs.fstatSync = function patchedFstatSync(fd: any, options?: any) {
  const embedded = typeof fd === 'number' ? embeddedFds.get(fd) : undefined;
  if (embedded) {
    return { size: embedded.length, isFile: () => true, isDirectory: () => false } as any;
  }
  return (originalFstatSync as any).call(fs, fd, options);
} as typeof fs.fstatSync;

const originalReadSync = fs.readSync;
fs.readSync = function patchedReadSync(
  fd: number,
  buffer: NodeJS.ArrayBufferView,
  offset?: number,
  length?: number,
  position?: number | null,
) {
  const embedded = embeddedFds.get(fd);
  if (!embedded) {
    return (originalReadSync as any).call(fs, fd, buffer, offset, length, position);
  }
  const target = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const start = typeof offset === 'number' ? offset : 0;
  const maxLength = typeof length === 'number' ? length : embedded.length - start;
  const pos = typeof position === 'number' ? position : 0;
  const count = Math.max(0, Math.min(maxLength, embedded.length - pos));
  if (count === 0) return 0;
  embedded.copy(target, start, pos, pos + count);
  return count;
} as typeof fs.readSync;

const originalCloseSync = fs.closeSync;
fs.closeSync = function patchedCloseSync(fd: number) {
  if (embeddedFds.delete(fd)) return;
  return (originalCloseSync as any).call(fs, fd);
} as typeof fs.closeSync;

// ExcelJS reads the invoice template via fs.createReadStream, which cannot
// open embedded files either; feed embedded content through a PassThrough.
const originalCreateReadStream = fs.createReadStream;
fs.createReadStream = function patchedCreateReadStream(path: any, options?: any) {
  if (isEmbeddedVirtualPath(path)) {
    try {
      const data = fs.readFileSync(path);
      const stream = new PassThrough();
      stream.end(data);
      (stream as any).close = () => stream.destroy();
      return stream as any;
    } catch {
      // fall through to the native implementation
    }
  }
  return (originalCreateReadStream as any).call(fs, path, options);
} as typeof fs.createReadStream;

// --- invoice assets: redirect __dirname-based lookup to embedded root -------
(globalThis as any).__BUN_EMBEDDED_ROOT__ = embeddedRoot;

// --- boot the Nest application ---------------------------------------------
// Literal require() so Bun's bundler includes the compiled application.
require('../dist/billing-main.js');
