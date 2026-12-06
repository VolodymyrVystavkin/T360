# T360 repository guidance

- Keep `/cad` as the modeling workspace. Model, sketch-plane selection, sketch editing, feature configuration, feature preview and Inspect are interactions within that workspace. Keep the Three.js scene and WebGL renderer mounted across these modes.
- Render native sketches, previews and engineering marks in the shared scene. Use DOM overlays for projected labels and controls. ADR-011 supersedes the Konva overlay and standalone DXF editor design. Keep migration code only until the corresponding native behavior passes regression tests.
- Keep camera orientation, projection, plane choice, commands and selection independent of document edits. Resolve sketch pointers with the shared camera ray and the assigned work plane. Use exact native entities and transactions for snapping, editing, constraints and persistence.
- The backend accepts world XY sketches only. Map native sketch units to kernel millimeters at the scene and solid boundaries. Preserve schema-1 projects, drawing and entity identities, and ordered feature recipes. Treat arbitrary face attachment, XZ and YZ as subsequent geometry contract work.
- Keep DXF and STEP as optional interchange. Retain FastAPI, ezdxf, SciPy and the build123d/OpenCASCADE kernel. Record technical and license evidence before introducing a production dependency.
- Use the independently verifiable corrective steps in [PROJECT_PLAN.md](PROJECT_PLAN.md#native-viewport-correction). Run focused regressions after each increment and the documented frontend, backend, build and smoke checks at integration.
