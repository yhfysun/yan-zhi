# Third-Party Notices

## CLI-Anything 3MF harness

- Project: CLI-Anything
- Upstream: https://github.com/HKUDS/CLI-Anything
- Inspected commit: `34f5195`
- License: Apache License 2.0
- Local use: The 3MF mesh statistics, repair heuristics, cross-section hole
  detection, and radial hole-resize workflow in
  `apps/server/src/plugins/cnc-studio/threemf.ts` were adapted from the
  upstream 3MF harness into an in-process TypeScript implementation.

The adapted implementation was changed for Yan Zhi: it adds structured ZIP/XML
preservation, archive and mesh limits, explicit unit conversion, derived-file
output, CNC Studio job integration, and local-only execution policy. The
upstream license text is distributed beside this notice as
`CLI-Anything-LICENSE.txt`.

The desktop professional-software adapter conventions in
`apps/server/src/plugins/desktop-app-adapters/` are informed by CLI-Anything's
harness methodology, especially its real-backend-only, JSON-for-agents,
output-verification, and missing-dependency rules. The Inkscape/Blender command
wrappers and Blender Python inspection/export script are implemented locally
for Yan Zhi and do not install or import the upstream Python harnesses.
