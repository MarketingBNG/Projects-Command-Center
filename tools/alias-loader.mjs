// Resolves the '@/' path alias for the test suites, so a ROUTE HANDLER can be imported
// and executed by plain Node.
//
// WHY THIS EXISTS. The 898 assertions in this directory were all pure functions from
// lib/. Not one of them invoked a route handler, so every authorisation gate in the app
// was verified by reading the code rather than by running it — which is exactly how the
// missing focus ring and the div-as-button survived: nothing looked there. The blocker was
// mechanical rather than deep: app/api/**/route.ts imports '@/lib/...', tsconfig maps that
// alias, and Node does not read tsconfig.
//
// So: a resolve hook, twelve lines, no new dependency. The suites keep running as plain
// Node processes with native type stripping, exactly as the others do.
//
// The '@/' -> repo-root mapping is the same one tsconfig.json declares. If that ever
// changes, this changes with it.

import { fileURLToPath, pathToFileURL } from 'node:url';
import { existsSync } from 'node:fs';
import path from 'node:path';

// A trailing separator matters: without it, new URL() treats the last segment as a file
// and resolves the alias against the parent directory.
const ROOT = pathToFileURL(path.resolve(import.meta.dirname, '..') + path.sep).href;

// next/server resolves through an exports map whose conditions Node does not select on
// its own ("Did you mean to import next/server.js?"), so it is pointed at the real file.
// The module itself is plain JS built on web-standard Request/Response and imports fine.
const DIRECT = { 'next/server': 'next/server.js' };

// TEST SUBSTITUTIONS, opt-in via BNG_TEST_STUBS=1 so a normal run of any other suite
// resolves the real modules.
//
// This is what makes ROUTE HANDLERS testable. Without it, importing any route fails at
// lib/auth.ts, which builds a next-auth GoogleProvider at module scope and dies under
// Node's CJS interop ("GoogleProvider is not a function"). Redirecting that one specifier
// to a stub replaces the session SEAM and nothing else — the roster, the scope rules and
// every permission comparison stay the real ones, so a test's verdict is computed by the
// same code production runs. See tools/stubs/auth.ts.
const STUBS = process.env.BNG_TEST_STUBS === '1'
  ? { 'lib/auth': 'tools/stubs/auth.ts' }
  : {};

// Route handlers write '@/lib/http' with no extension, because the bundler adds it. Node
// does not, so the alias resolution appends it. .tsx is tried as well: a route could
// legitimately import a component module.
const EXTS = ['', '.ts', '.tsx', '.mjs', '.js'];

// ASYNC, because nextResolve returns a promise: a missing module arrives as a REJECTION,
// not a synchronous throw, so a try/catch around a bare call never fires and the
// extension retry below silently did nothing.
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const target = STUBS[specifier.slice(2)] ?? specifier.slice(2);
    const base = new URL(target, ROOT);
    // Already extensioned: pass through as-is.
    if (/[.](ts|tsx|mjs|js|json)$/.test(base.pathname)) return nextResolve(base.href, context);
    for (const ext of EXTS) {
      const candidate = new URL(base.href + ext);
      if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
    }
    return nextResolve(base.href, context);   // let Node produce the real error
  }
  if (DIRECT[specifier]) return nextResolve(DIRECT[specifier], context);

  // RELATIVE extensionless imports, for the same reason as the aliased ones: lib/prisma.ts
  // imports './generated/prisma/client', which the bundler resolves and Node does not.
  // Tried only AFTER the default resolver has failed, so nothing that already works
  // changes behaviour and a genuine missing module still reports itself as one.
  if (specifier.startsWith('.')) {
    try {
      return await nextResolve(specifier, context);
    } catch (err) {
      if (err?.code !== 'ERR_MODULE_NOT_FOUND' || !context.parentURL) throw err;
      for (const ext of EXTS.slice(1)) {
        const candidate = new URL(specifier + ext, context.parentURL);
        if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
      }
      throw err;
    }
  }

  return nextResolve(specifier, context);
}
