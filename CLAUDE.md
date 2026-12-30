# Vecto

Vector drawing web app (PWA) for iPad and Apple Pencil, aimed at precise illustration: Bézier pen, node editing, boolean operations, vector eraser and knife, gradients, live text, layers, SVG/PDF/PNG export. Personal tool, developed on Windows, so everything must work without a Mac.

Claude mode: visible.

## Commands

```powershell
npm install
npm run dev          # dev server; `npx vite --host` to open it from an iPad on the same Wi-Fi
npm test             # vitest, Node only (no DOM)
npm run typecheck
npm run build        # typecheck + production build in dist/
npm run preview      # serve dist/, the only way to exercise the service worker locally
```

Every push to `main` runs the tests, builds, and deploys to https://lucastabary.github.io/vecto/ (`.github/workflows/deploy.yml`). Work on `feat/...` or `fix/...` branches.

## Structure

- `src/core/`: geometry, paths, document, curve fitting, offsets, rounded corners, gradients, text layout, snapping, SVG and PDF writers. Pure functions, no DOM.
- `src/editor.ts`: application state, history, and every operation the UI and tools can trigger.
- `src/tools/`: one class per tool, plus `input.ts` (pointer events, gestures, palm rejection).
- `src/render/`: Canvas 2D. `renderer.ts` paints the scene, `overlay.ts` has the handle and guide helpers.
- `src/ui/`: Preact components, styled in `src/style.css`.
- `src/storage.ts` (IndexedDB: drawings, fonts, images) and `src/files.ts` (export, backups).
- `src/svg-import.ts`: SVG import; the browser resolves styles and transforms in a shadow tree, after sanitising.
- `src/fonts.ts`, `src/fonts/`: bundled OFL fonts (Latin subset, TTF because opentype.js cannot read woff2) and imported ones.
- `vite.config.ts`: also generates the service worker (`sw.js`).

## Rules to keep

- **The document is immutable.** Edits return a new tree that shares untouched nodes. Undo and the `Path2D`/bounds caches rely on object identity, so never mutate a shape.
- **Tools use `editor.preview()` during a gesture and `editor.commit()` on release.** A gesture is one undo step, and `cancel()` must leave the document untouched: a second finger can interrupt any gesture to pinch.
- **Every shape is a list of Bézier subpaths.** Transforms are baked into the points; there is no transform matrix or live rectangle.
- **Draw, hit-test and export `outlineOf(shape)`, not `shape.subpaths`**: rounded corners are a radius on the anchors, applied only there.
- **A text shape stores its outlines and its recipe (`text`).** Use `withPaths()` for any other change of geometry: it drops the recipe, so the shape becomes a plain path.
- **A gradient is placed by three document points** (`from`, `to`, `side`) that form an affine frame. Transform them with the shape.
- **Handles are absolute positions**, and `null` means retracted (straight segment).
- Hit radii and tolerances are screen distances: divide by `view.zoom`.
- Only `core/ops.ts` may import Paper.js. It is loaded on demand, like opentype.js.
- The file format is versioned in `files.ts`, the database in `storage.ts`. Drawings already stored on the iPad must stay readable: new fields of `Doc` are optional.

## Pitfalls

- Read Shift and Alt from the pointer event, and combine them with `editor.modifiers` (the on-screen buttons).
- Service worker lookups need `ignoreVary`, and precaching needs `cache: 'reload'`; without them the app breaks offline or after an update.
- A new version is downloaded in the background and only takes over once the app has been fully closed.
- `offset.ts` contours may self-cross, but every part must turn the same way: `ops.ts` relies on the nonzero rule to resolve them.
- Keep `base: './'`: the site is served from a subpath.
- `navigator.share` and the service worker need HTTPS (or localhost), so they are missing over plain Wi-Fi.
- Scripted pointer events need a `pointerId` other than 1, which the real mouse uses.
- Not measured yet: latency and frame rate on a real iPad. The whole scene is repainted at each frame of a drag.
