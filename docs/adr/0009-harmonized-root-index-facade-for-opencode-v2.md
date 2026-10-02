# 9. Harmonized Root Index Facade for OpenCode v2 Directory Plugin Resolution

OpenCode v2's compiled plugin loader (`PluginModule.load` / `ConfigPluginSource`) requires configured local plugins to be registered as directory paths rather than file paths (`configured plugin path must be a directory`) and locates the server entrypoint by calling `Bun.resolveSync(path.resolve(dir, "index"), dir)`, bypassing `package.json`'s declared `"main": "./src/index.ts"`. We introduced a root `index.ts` facade re-exporting `./src/index.js` and aligned `package.json` `"main": "./index.ts"`, establishing total consistency across Node/Bun package tooling and the OpenCode v2 runtime.

## Status

Accepted

## Considered Options

- **Retain `"main": "./src/index.ts"` with Root Facade**: Keep `package.json` pointing to `src/index.ts` while leaving `index.ts` at the root for OpenCode v2. Rejected because having `package.json` declare a different entrypoint than what the harness runtime actually resolves causes tooling confusion and breaks directory imports.
- **Move Entire `src/` to Root**: Flatten the repository so `index.ts` and all guards live at the root level. Rejected because it pollutes the repository root and complicates build, lint, and packaging configurations.
- **Harmonized Root Index Facade (Selected)**: Keep source code modular under `src/`, provide a clean 2-line root `index.ts` facade (`export * from "./src/index.js"; export { default } from "./src/index.js"`), and set `package.json` `"main": "./index.ts"`.

## Consequences

- OpenCode v2 resolves the plugin directory cleanly without warnings or missing entrypoint errors.
- External package consumers, bundlers, and tests resolve the identical canonical entrypoint.
