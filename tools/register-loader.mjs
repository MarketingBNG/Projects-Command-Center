// Registers tools/alias-loader.mjs the SUPPORTED way, via --import.
//
// The suites used to be launched with `--experimental-loader ./tools/alias-loader.mjs`,
// which works but warns on every run:
//
//   ExperimentalWarning: `--experimental-loader` may be removed in the future;
//   instead use `register()`
//
// A warning on every CI run is noise that trains people to ignore CI output, and a flag
// Node says it may remove is a build that breaks on a future Node bump — CI pins
// `node-version: 22`, which floats to the latest 22.x. module.register() is the stable
// API that replaces it.
//
// Used as: node --import ./tools/register-loader.mjs tools/test_routes.mjs

import { register } from 'node:module';
import { pathToFileURL } from 'node:url';

register('./alias-loader.mjs', pathToFileURL(import.meta.filename));
