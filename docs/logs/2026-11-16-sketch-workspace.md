# Master-prompt Phase 1 — Sketch Workspace

Implemented after the user's authorization to make changes following the updated
Phase 0 audit. This phase improves the existing `#dxf` workspace and stops before
Phase 2 creation-tool expansion. Previous core changes remain intact.

## Functionality delivered

- Added a grouped, responsive ribbon for Sketch Management, Create, Modify,
  Inspect and Format, alongside the reference Dimension group. Create includes
  line, polyline, rectangle, circle and arc with an arc-method dropdown. Modify
  exposes existing selection, delete and properties. Inspect exposes measurement,
  pan and fit. Format controls construction preference, grid and dimension display.
  Unsupported Constrain/Pattern commands are not presented as working controls.
- Introduced Start 2D Sketch, Finish Sketch and Edit Sketch on the explicitly
  supported XY plane. The sketch browser/status/canvas show editing or finished
  state. Starting a replacement drawing preserves the previous snapshot in Undo;
  this remains a single-current-sketch application, not a multi-sketch project.
- Finish refuses pending point/arc/polyline drafts without discarding them. It
  validates geometry and dimension references on a clone, reports entity/annotation
  IDs for errors and leaves failed state/history unchanged. It does not claim to
  validate closed profiles or mathematical constraints.
- Successful Finish stores `edit_state: finished` in the native sketch and captures
  it through `CadDraftService`. Finished geometry/dimensions cannot be edited via
  tools, properties, Delete, programmatic editing handlers or annotation drag.
  Selection, measurement, view changes, save, DXF export and tolerance analysis
  remain available. Edit Sketch reopens the same IDs and geometry. Both transitions
  are undoable; undo/redo cancels the active tool and returns to selection.
- Browser Save/Restore and navigation captures preserve lifecycle state. Legacy
  sketches default to editing; unsupported lifecycle values are rejected by native
  normalization and the backend. DXF exports geometry and does not represent native
  edit state; a newly imported DXF starts editable, consistent with interchange.
- Restricted tool IDs to the implemented typed set. Unsupported commands report an
  error. Activating a drawing/measurement tool reveals its numeric input panel.
- Separated annotation synchronization/collision checks from repaint and fit into
  model-update/persistence boundaries. Zoom, pan, selection and repaint do not
  recompute model annotations. Existing property edits still update derived values.
- Extracted the ribbon into a presentation component with typed state/actions.
  It contains no geometry or snapshot store. Existing editor/service ownership,
  routes, rendering math, snapping and tolerance formulas remain in place.

## Files modified / introduced this phase

| File | Purpose |
|---|---|
| `frontend/src/app/dxf/editor.ts` | Lifecycle, editing guards, ribbon dispatch, typed tools, model-update/render separation |
| `frontend/src/app/dxf/editor.html`, `editor.scss` | Ribbon integration, current sketch/status, finished-state properties and diagnostics |
| `frontend/src/app/dxf/sketch-ribbon.ts`, `.html`, `.scss` (new) | Presentation component for functional ribbon groups |
| `frontend/src/app/dxf/sketch-workspace.ts` (new) | Tool type/capabilities and nonmutating Finish validation |
| `frontend/src/app/dxf/sketch-workspace.spec.ts` (new) | Eight lifecycle, persistence, validation, rendering and actual Angular ribbon regressions |
| `frontend/src/app/dxf/model.ts` | Additive native lifecycle defaults/validation |
| `frontend/src/app/dxf/editor.spec.ts` | Updated a partial canvas mock to support tool reset during undo |
| `backend/app/dxf/models.py` | Validate/preserve native lifecycle field without breaking existing API payloads |
| `tests/backend/test_dxf.py` | Finished native export, legacy defaults and invalid-state rejection |
| `ADR.md`, this report, master audit pointer | Design, evidence and phase handoff |

Dependencies introduced/installed/upgraded: **none**. No 3D modeling, alternate
editor, new route, new database or constraint-solving package was introduced.

## Verification

- `cd frontend && npm test`: **99 tests passed**, 12 files; **0 failed** in the
  final run. An intermediate run found one old canvas mock missing `draggable`
  after undo began resetting the tool. The mock now matches the required interface;
  the complete suite was rerun and passes.
- `.venv/bin/python -m pytest -q`: **93 passed**, **0 failed**, 92 dependency
  deprecation warnings. Used the approved execution outside the sandbox because
  the earlier audit established that sandboxed FastAPI TestClient hangs.
- `cd frontend && npm run build`: **passed**, with no final budget warning.
  Intermediate stylesheet warnings were resolved by extracting ribbon presentation
  styles and removing unused/duplicate rules; budget thresholds were not increased.
- `git diff --check`: passed.

Engineering verification exercises a line ending at (100,0), finish/edit without
changing IDs, blocked coordinate/dimension/unit/construction changes, a read-only
distance measurement from (0,0) to (3,4) returning 5, draft preservation, degenerate
geometry and orphan diagnostics, lifecycle undo/redo, replacement sketch undo,
browser/navigation reload, legacy migration and unknown-tool rejection. The real
Angular ribbon template is tested for correct groups and disabled/enabled creation
across Finish/Edit. Backend tests independently reopen finished-circle DXF and
verify radius 25. Existing DXF, reference dimension and tolerance tests pass.

## Limitations and remaining work

No solver, driving dimensions, automatic constraint inference, new shape family,
transform/pattern operation, blocks, parameter expressions or general profile
recognition was implemented. These remain the later master-prompt phases. “Finished”
is an editing lifecycle state, not “fully constrained” or “valid manufacturing
profile”. Units may still be unspecified; exporting/analyzing continues to require
the existing explicit assignment rules.

The native geometry union still supports the existing four kinds. Tool IDs and
capabilities are typed, but full per-tool state machines and the versioned
discriminated geometry redesign must precede accepting new geometry kinds. Existing
snapshot history remains the command/history mechanism rather than a new generalized
parametric command engine. The lifecycle field is additive under schema version 1,
following ADR-001/006/007 migration conventions.

Storage is browser-local, with no multi-sketch store, portable project collection,
server revision archive or persistent undo history. Captured lifecycle changes can
conservatively mark analysis stale under the existing whole-snapshot revision
policy. The editor preserves all geometry; stale analysis must be refreshed through
the existing workflow.

Automated UI tests use Angular/jsdom with canvas initialization stubbed. Actual
browser pointer/visual layout checks, deployment smoke, large-drawing benchmarks
and external CAD viewer comparison were not executed. Successful rendering/build
is not treated as proof of geometry correctness.

Recommended next phase: **Phase 2 — Create Tools**. Begin with schema/adapters and
independent migration fixtures, then connected/midpoint line and rectangle variants;
do not add unsupported entity types by widening the current enum alone. Stop at
this Phase 1 boundary as required by the master prompt.
