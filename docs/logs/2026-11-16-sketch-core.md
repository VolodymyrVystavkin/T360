# Sketch Phase 1 — core interaction increment

Continued after the user's authorization to proceed from the Phase 0 audit.
This delivers a bounded sketch-core increment and stops before Phase 2 tools or
Phase 3 solver work. It does not complete the entire parametric Sketch request.

## Delivered functionality

- Mouse and exact coordinate placement share creation/commit logic for lines,
  rectangles, circles, polylines and arcs. Distance measurement also accepts exact
  points. Absolute XY, relative XY and relative length/angle input reuse the pure
  coordinate parser. Exact input bypasses grid/orthogonal aids, as before.
- Circle center can be picked or entered, followed by an explicit radius or
  diameter and Enter/Create circle. A diameter of 40 creates radius 20; this is
  numeric creation, not a driving constraint. Pointer circle preview still follows
  the cursor; the size panel commits its explicit value.
- Pure model-space validation rejects invalid coordinates/radii/sweeps and
  zero-length segments, including flat rectangles. Rejected creation preserves
  the first point for correction. Property edits validate a clone before commit,
  preserving geometry, revision and redo on failure. Tolerance is absolute 1e-8
  drawing units, coordinate/radius bounds 1e9; robust general topology validation
  is reserved for Phase 4.
- Ctrl/Cmd+A selects visible geometry. Shift deselection updates the primary
  selection correctly. Delete removes the entire selected geometry set in one
  undo step; linked dimensions become visibly orphaned and undo restores refs.
- Ctrl/Cmd+Y and case-insensitive Ctrl/Cmd+Shift+Z redo work alongside existing
  undo. Text inputs, select/textarea, nested contenteditable and role=textbox are
  guarded. Existing Escape cancellation from polyline/arc inputs remains.
  Backspace resets first points or removes an uncommitted arc/polyline point.
- Independent origin snapping uses the existing zoom-converted pixel threshold.
  Existing endpoint/midpoint/center/quadrant/nearest/grid snapping remains.
- XY plane and default construction metadata migrate additively in native schema
  version 1. New entities initialize revision 1. Unsupported planes and future
  schema versions are rejected rather than reinterpreted. Failed explicit restore
  does not create a history entry.
- A construction checkbox affects new geometry; selected entities can be converted
  undoably in properties. Dashed rendering distinguishes construction geometry.
  Browser persistence and supported T360 DXF XDATA preserve the flag. DXF exports
  include the actual geometry and the UI discloses that external tools may ignore
  the metadata. No arbitrary external DXF construction convention is inferred.
- Construction geometry and its linked dimensions are excluded from tolerance
  extraction. Automatic annotations skip construction; manual references and snaps
  remain possible. Existing signed-stack semantics and missing tolerances remain.

## Files modified / introduced

| Files | Change |
|---|---|
| `frontend/src/app/dxf/editor.ts`, `editor.html` | Unified placement, exact size controls, selection, shortcuts, atomic property validation, construction UI/rendering |
| `frontend/src/app/dxf/geometry-validation.ts` (new) | Pure validation of the supported geometry subset |
| `frontend/src/app/dxf/model.ts` | Additive XY/construction/revision defaults and unsupported-version guard |
| `frontend/src/app/dxf/snapping.ts` | Origin snap candidate and priority |
| `frontend/src/app/dxf/annotations.ts` | Exclude construction from automatic annotation generation |
| `frontend/src/app/cad-draft.service.ts` | Exclude cached construction features from selected analysis rows |
| `backend/app/dxf/models.py`, `service.py`, `api.py` | Native metadata validation, construction XDATA round trip, invalid line/arc export checks |
| `backend/app/cad_analysis.py` | Construction-aware source extraction and diagnostics |
| `frontend/src/app/dxf/sketch-core.spec.ts` (new) | 11 numeric, interaction, persistence and transaction regressions |
| `tests/backend/test_dxf.py`, `test_cad_analysis.py` | Three independent metadata/export/extraction regressions |
| `ADR.md`, this log | Decision, verification and limitations |

No dependencies introduced, installed or upgraded. Existing routes and the DXF
editor are retained. No 3D development or solver implementation was performed.

## Verification

- `cd frontend && npm test`: **91 passed**, 11 files, **0 failed**.
- `cd frontend && npm run build`: **passed** production build.
- `.venv/bin/python -m pytest -q`: **92 passed**, **0 failed**, 90 existing
  dependency deprecation warnings. Ran outside the sandbox with approval because
  Phase 0 established the sandboxed FastAPI TestClient hang.
- `git diff --check`: passed.

Engineering checks include an exact line from (1.25,2.5) at length 10 / 90° ending
at (1.25,12.5), a 100×40 closed rectangle, rejection of a 100×0 rectangle, circle
diameter 40 → radius 20 at (10,20), origin snapping at zoom 0.5/10/100, failed-edit
redo preservation, atomic multidelete/orphan restoration, legacy normalization,
browser construction save/reload, XY rejection and independently reopened/audited
DXF coordinates/metadata. Existing arc, DXF, dimension and analysis suites pass.
Rendering/build success is not used as geometric correctness evidence.

## Limitations and remaining tasks

The Phase 1 core is improved, but the broader architecture gate in the Phase 0
recommendation remains partial: entity models still use the four-kind flat schema,
not a new discriminated schema; tool state remains component-owned, and annotation
synchronization still occurs in render. No duplicate writable model was added.
Before accepting new entity kinds, finish exhaustive adapters, schema migration
fixtures and the model-update/render separation. Per-entity sketch membership and
constraint references await the actual multi-sketch/constraint design; no unused
fields suggesting solver support were added.

Box/crossing selection, intersection/tangent/perpendicular snapping and spatial
indexing remain pending. This increment adds origin snapping only. No general
profile recognition, nesting/overlap solver or constraint DOF reporting exists.
Start/Finish/Edit lifecycle, driving dimensions, constraint solver, additional
creation/modify/pattern commands and selected-dimension tolerance handoff remain
later work. Construction must be excluded from any future profile builder.

LocalStorage remains a single-browser working drawing and explicit save slot,
with no native downloadable project workflow, multi-sketch project store or
server concurrency. Undo history is session-only. Real-browser visual/pointer,
deployment smoke, large-drawing performance and external CAD viewer checks were
not executed. Automated UI tests use the existing Angular/jsdom setup.
