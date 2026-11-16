# Sketch Phase 0 — feature gap audit

Audited 2026-11-16. Scope: the complete supplied Inventor-style 2D sketch request,
Phase 0 only. No application code, routes, dependencies or geometry were changed.
Phase 1 requires separate authorization under the task's explicit phase boundary.

## Evidence and scope

Read `AGENTS.md` (empty), `ARCHITECTURE.md`, `PROJECT_PLAN.md`, all six records in
`ADR.md`, README, and the existing architecture, DXF, annotation, precision,
polyline/arc and tolerance workflow guides. Inspected the Angular components,
models, geometry helpers, service, FastAPI models/services/routes and test suites
identified below. The architecture and project plan include proposed work; those
proposals are not treated as implemented features.

The supplied [video reference](https://www.youtube.com/watch?v=gNFjl5uWYvM) was
opened, but no usable transcript or video content was available through the web
tool. No claim of watching it or checking Inventor parity is made. This matrix
uses the supplied functional requirements and repository evidence.

The actual Sketch workspace is `DxfEditor`, mounted at existing hash `#dxf` and
labeled “2D CAD Editor”. Preserve it and the `#tolerance`, `#dashboard`, `#settings`
navigation. There is no separate parametric Sketch application to replace.
All current geometry is model XY: +X right, +Y up, screen Y inverted; angles are
degrees counterclockwise from +X. Native arcs use a CCW locus; clockwise creation
canonicalizes by swapping endpoints. Arbitrary 3D planes are outside this task.

Statuses: **Implemented** means the stated bounded feature has executable code
and baseline test evidence; **Partial** means only a subset exists; **Missing**
means no executable workflow exists; **Unsupported** means the current schema or
interchange contract explicitly excludes the capability. Automated evidence does
not establish real-browser pointer behavior or external CAD interoperability.

## Feature matrix

| Requirement | State | Current behavior and gap |
|---|---|---|
| Start / Finish / Edit Sketch; plane selection | Partial | New drawing, local save/restore and reopening the current draft exist. No explicit sketch lifecycle or plane field/selector; XY only. |
| X/Y axes and origin | Partial | Axes cross at model origin; no dedicated origin snap or labeled origin interaction. |
| Line | Implemented | Two clicks, live preview, zero-distance rejection, undo; no continuous-line workflow. |
| Construction Line / construction toggle | Missing | No construction metadata, exclusion policy or display convention. A layer alone is insufficient. |
| Polyline | Implemented | Draft vertices, live preview, open/closed completion, numeric points, vertex edits, one commit. Straight segments only. |
| Rectangle | Partial | Opposite corners produce a closed four-vertex polyline. No rectangle intent, width constraint or independent nonzero width/height check. |
| Center Rectangle | Missing | No centered creation workflow. |
| Circle by Center and Radius | Partial | Center plus radial click and live preview; exact radius is editable after creation, not entered in a creation panel. |
| Circle by Center and Diameter / Three-Point Circle | Missing | No dedicated construction workflows; editing radius is not either tool. |
| Three-Point Arc | Implemented | Pure construction through known points, preview, exact coordinates and collinear rejection. |
| Arc by Center/Start/End | Implemented | Equivalent Start, Center, End method projects end direction to the known circle. |
| Tangent Arc | Partial | Start, End, Direction constructs from an explicit outgoing tangent direction; no picking an existing curve and preserving tangency. |
| Other arc creation methods | Implemented | Start/Center/Angle, Start/Center/chord Length, Start/End/Angle, Start/End/Radius. Seven methods total. |
| Ellipse / Polygon / Slot / Point | Missing | No entity kinds or dedicated creation tools. A manually closed polyline is not a parametric polygon or slot. |
| Fillet / Chamfer | Missing | No geometry operation or picking workflow. |
| Move / Stretch | Partial | Numeric entity point and polyline vertex edits only; no command, handles, selection transform or transform preview. |
| Copy / Rotate / Scale | Missing | No commands; editing arc start/end angles is not rotating a selection. |
| Trim / Extend / Split / Offset | Missing | No geometry operations or previews. |
| Delete | Partial | Removes primary entity or selected annotation, undoable; Shift multiselection does not delete the whole set. Orphan annotations are flagged. |
| Coincident / Collinear / Concentric | Missing | No constraint model, equations or application workflow. |
| Parallel / Perpendicular / Horizontal / Vertical | Missing | Orthogonal drawing is a placement aid, not persistent enforcement. |
| Tangent / Equal / Symmetry / Fix / Midpoint constraints | Missing | No persistent relationships or solver. |
| General / Horizontal / Vertical / Aligned dimensions | Partial | Linked measured annotations and auto-dimensioning exist; all are reference measurements, never driving parameters. |
| Angular / Radius / Diameter dimensions | Partial | Reference annotations, proper symbols/rendering and supported DXF dimensions exist; no driving equivalents. |
| Center-to-Center Dimension | Missing | Current linear reference dimensions accept lines/polylines, not two circle centers. |
| Rectangular Pattern / Circular Pattern / Mirror | Missing | No commands or dependency semantics. |
| Measure Distance | Implemented | Two picked points, distance and projected deltas in model units. |
| Measure Angle / Radius / Diameter | Partial | Via reference annotations and selected geometry properties; no dedicated inspect commands for every measurement. |
| DOF / constraint diagnostics | Missing | No solver, residuals, Jacobian rank, redundancy/conflict reporting or constraint state colors/glyphs. |
| Show/hide dimensions | Partial | Annotation layer can be hidden; no separate dimensional/construction/constraint visibility controls. |
| Show/hide constraints | Missing | No constraints to visualize. |
| Project Geometry | Missing | No source-selection projection or associative projected references. |
| Selection / multiselection / model browser | Partial | Click, Shift selection and entity explorer; no box/crossing selection or Ctrl+A. Primary selection and selectionIds are separate. |
| Pan / Zoom / Fit | Implemented | Canvas pan mode, wheel/button zoom, fit-to-view and model-space measurements. |
| Live preview and cursor instructions | Partial | Draft overlay for existing creation tools, strongest prompts for polyline/arc; no consistent command contract across all tools. |
| Absolute / relative XY; length/angle input | Partial | Polyline/arc accept `x,y`, `@dx,dy`, `@length<angle`; line/rectangle/circle lack that creation panel. Arc scalar inputs exist. |
| Escape / Enter / Backspace | Partial | Escape cancels, polyline Enter finishes and Backspace removes draft vertices; arc confirmation supported. Arc Backspace is not handled as a general draft action. |
| Undo / redo shortcuts | Partial | Ctrl/Cmd+Z and Shift+Z path, snapshot buttons; Ctrl+Y absent, shortcut checks are case-sensitive. Input/select/textarea guarded, contenteditable is not. Polyline/arc Escape intentionally works from input focus. |
| Context menu / tooltips / properties / status | Partial | Polyline draft context menu, tooltips, numeric properties, panels and coordinates exist; no general CAD context menu or grouped requested ribbon. |
| Endpoint / Midpoint / Center / Nearest / Grid snaps | Implemented | Pure candidate calculations, hidden geometry excluded, deterministic priority, pixel threshold divided by zoom. Quadrant snap also exists. |
| Intersection / Tangent / Perpendicular / Origin snaps | Missing | No such candidate kinds. Grid may capture (0,0), but is not an independent origin snap. |
| Native entity contract | Partial | Stable IDs, optional entity revision, layers, model-space parameters, drawing units and drawing revision. Four-kind flat union; no sketch membership field, construction flag, constraint collection or dimension-reference collection on entities. Annotation refs point back to entities. |
| Single authoritative state / history | Partial | Editor owns active sketch; shared service captures cloned working snapshot for navigation/analysis. Snapshot undo/redo (100 history entries), drafts outside entities. Mutation and annotation synchronization still live partly in renderer. |
| Save / load / revisions | Partial | LocalStorage working drawing, explicit Save/Restore slot, analysis draft and monotonic captured drawing revisions. No downloadable native project workflow, project collection, server revision archive or concurrency control; undo history is not persisted. |
| Constraint solver / driving dimensions | Missing | No solve endpoint, numerical solver dependency or driving dimension schema. Changing a dimension label cannot change geometry. |
| Annotation layout / moving labels | Implemented | Dimension/extension lines, arrows, symbols, manual label positioning, collision flags; collision avoidance is approximate, not complete. |
| Closed rectangles/circles/polylines | Partial | Closure metadata, circle geometry, rectangle auto-dimension recognition and bounded polyline validation exist, but no general profile graph/report. |
| Line-and-arc loops / nested and internal loops | Missing | No topology assembly or nesting validation. |
| Gaps / overlaps / self-intersections / degeneracy | Partial | Polyline duplicate checks and analysis-only crossing/area validation exist. No universal pre-commit report or mixed-entity contour diagnostics. |
| DXF LINE / CIRCLE / ARC | Implemented | Supported XY geometry import/export and independent round-trip tests. |
| DXF LWPOLYLINE / POLYLINE | Partial | Straight vertices/closure supported; exported as LWPOLYLINE, original POLYLINE encoding not preserved. Bulges/widths omitted with warnings. |
| DXF ELLIPSE / SPLINE | Unsupported | Not native geometry types; generic omitted-content warnings, no geometry-preserving round trip. |
| DXF blocks and properties | Partial | Bounded recursive INSERT flattening with transforms/layer inheritance. No block identity round trip, arrays, non-XY geometry, arbitrary styles, paper space or nonuniformly transformed circular geometry. |
| DXF units / layers / metadata | Partial | Supported unit codes, explicit unknown units, layers, visibility and T360 XDATA IDs/revisions/annotation links. Not arbitrary DXF fidelity; imported drawing identity is new. |
| Add selected dimension to tolerance analysis | Partial | Analyze Tolerances extracts current drawing, then user selects feature rows. Entity/annotation IDs, measurement type, units, nominal, explicit tolerances, signatures and drawing revision exist. No selected-dimension action or explicit sketch ID / general measurement-direction object. |
| Source edits and analysis invalidation | Partial | Capture detects stale revision; refresh remeasures, clears results and flags changes; API validates signatures. No automatic recomputation during geometry editing. |
| Hole-to-edge / hole-to-hole definitions | Missing | No durable nearest-edge/center/contact relationship model; circle radius/diameter alternatives are separate extracted features. |
| Arbitrary 3D planes / 3D modeling | Unsupported | Outside scope; disabled future workspace must remain separate. |

## Reuse and integration boundaries

- `frontend/src/app/dxf/model.ts` and `backend/app/dxf/models.py`: extend with
  migration, not replacement. Drawing-level units are already authoritative;
  avoid copying independently mutable units into every entity. Decide whether
  current drawing_id maps to one sketch or gains explicit sketch membership.
- `drawing-tools.ts`, `snapping.ts`: pure model-space math, existing tolerances and
  independently expected geometry fixtures. Keep preview/commit on the same math.
- `editor.ts` / `editor.html`: preserve Konva canvas, selection explorer, layers,
  overlay and fit controls. Extract command transactions before adding more
  mutations. `render()` currently synchronizes annotations; make that an explicit
  model-update step so rendering eventually becomes read-only.
- `annotations.ts` / `dimension-renderer.ts`: retain measurement definitions,
  label placement, independent tolerances and reference rendering. Add driving
  parameters separately; never reinterpret manufacturing tolerance as constraint.
- `cad-draft.service.ts`, `cad-features.ts`, `backend/app/cad_analysis.py`: retain
  capture/merge/signatures, source validation and explicit signed stack semantics.
  New measurement types require exhaustive extraction and source-navigation tests.
- `backend/app/dxf/service.py`, `dimensions.py`, `api.py`: keep current endpoints,
  ezdxf adapters, 5 MiB upload cap, bounded worker and unsupported-content warnings.
  New native entities require explicit import/export policy before enabling tools.
- `backend/app/tolerance.py`: reuse the deterministic engine without altering
  formulas. Existing mapping starts coefficients at +1; geometry does not imply
  subtraction or manufacturing tolerances.

## Safest implementation sequence

Maintain the user's phases and stop after each tested, documented boundary.
Existing ADR-005/006 are compatible with this incremental approach. The earlier
`parametric-sketch-plan.md` describes an older, incomplete request and historical
inventory; this audit is the current Phase 0 assessment, not retroactive evidence
that its future gates were delivered.

1. **Phase 1 — core.** Add versioned, discriminated native schemas and migration
   fixtures for the existing four geometry kinds first. Define XY and construction
   policy, sub-element references, typed tool state and atomic command application.
   Unify model ownership through the existing service without maintaining a second
   writable sketch. Add complete multiselect/delete, requested keyboard guards,
   common numeric placement and unified geometry validation. Extend snapping in
   tested increments; benchmark before quadratic intersection searches. Gate on
   old saves/DXF/analysis compatibility, draft isolation and atomic undo/redo.
2. **Phase 2 — creation/editing.** Add tools in bounded vertical slices: centered
   rectangles and circle variants; point/polygon/ellipse/slot; transforms and
   patterns; trim/extend/split/offset and fillet/chamfer. Each includes schema,
   math, picking, preview, numeric input, validation, undo and explicit DXF adapter
   or rejection. Preserve IDs for edits; copies get new IDs. Define orphan/ref
   diagnostics now, so constraints can use the same command path in Phase 3.
3. **Phase 3 — constraints.** Evaluate maintained OSS solvers and numerical
   libraries using primary documentation, license/deployment review and fixtures
   before selection. Compare dedicated sketch solvers (e.g. SolveSpace-based
   integration) against the architecture's proposed SymPy/SciPy approach; none is
   adopted or compatibility-verified in this audit. Record an ADR before adding a
   custom solver. Start with horizontal/vertical/fix/coincident and driving circle
   diameter, then rectangle width and remaining relationships. Solve only the
   affected connected component on a clone; bound iterations, validate scaled
   residuals and rank, reject conflicts/non-convergence and commit once. Preserve
   valid constraints; expose DOF and redundant/conflicting references explicitly.
4. **Phase 4 — intelligence.** Extend reference measurement definitions, diagnostics
   and constraint visualization; assemble analytic line/arc contour graphs,
   classify nested loops and report gaps/overlaps/crossings. Establish documented
   scale-aware tolerances rather than treating existing absolute 1e-8 predicates
   as universal robustness. Exclude construction geometry from profiles.
5. **Phase 5 — interchange/tolerance.** Finish native project serialization and
   revision contract; extend DXF round trips by supported entity kind while keeping
   constraints/driving intent in native state. Add selected-dimension handoff and
   durable hole-to-edge/hole-to-hole measurement definitions, revision invalidation
   and optional recalculation. Missing tolerance stays missing. Preserve every
   existing route and manual-analysis behavior.
6. **Phase 6 — UI/verification.** Group implemented controls into the requested
   ribbon; hide or visibly disable unsupported actions with a reason. Finish
   annotation layout, browser pointer/keyboard workflows, performance fixtures and
   regression evidence. No claim of Inventor parity from rendering or unit tests.

Persistence and adapter tests belong to each earlier vertical slice, even though
the complete project and interchange workflows finish in Phase 5. Phase 2's
editing transactions must be extended to enforce constraints once Phase 3 lands.

## Acceptance-test coverage against the supplied list

| Requested tests | Baseline evidence / remaining verification |
|---|---|
| 1 line creation/edit; 2 rectangle | Editor numeric/history fixtures and rectangle annotation fixtures; full browser rectangle creation workflow still needs an explicit test. |
| 3 rectangle driving width 100→120; 4 circle driving diameter 40→50 | Missing solver and driving parameters. Radius property edits are not substitutes. |
| 5 known three-point arc; 6 collinear rejection | `drawing-tools.spec.ts`, `drawing-interaction.spec.ts` cover both. |
| 7–14 constraints, conflict, under/full constraint status | Missing; orthogonal placement and perpendicular angle measurements do not satisfy these tests. |
| 15–19 trim, offset, mirror, rectangular/circular pattern | Missing operations/tests. |
| 20 closed profile; 21 open profile; 22 self-intersection | Partial: polyline closure/validation and rectangle recognition; no mixed-entity/nested topology fixtures. |
| 23 zoom-independent snapping; 24 undo/redo | Existing snapping and editor/interaction tests. |
| 25 native save/reload | Local browser snapshot tests; portable versioned native-project acceptance still missing. |
| 26 DXF round trip | Python tests reopen/audit supported geometry and annotations, IDs/revisions/units/closure. Unsupported curves are not covered as successful round trips. |
| 27 selected dimensions to analysis | Extraction/mapping tests exist; selected-dimension action not implemented. |
| 28 source change invalidation | Backend source-signature tests and frontend draft stale/refresh tests. |
| 29 unsupported errors | DXF warning/rejection tests exist; future commands need their own capability errors. |
| 30 existing DXF editor regression | Current automated suites/build; real-browser and external viewer checks outstanding. |

Engineering fixtures independently check quarter-circle construction (radius 10),
CW/major arcs, relative coordinates, rejection of impossible geometry, snapping
across zoom, and tolerance nominal +0.20 mm with worst-case [-0.05,+0.45] mm.
The documented uniform-model RSS index is sqrt(0.12²+0.05²+0.08²), approximately
0.15395 mm; it is not a Gaussian confidence interval. No new solver or geometry
correctness claim is inferred from the production build.

## Phase 0 verification and handoff

Baseline commands were run with existing installed dependencies, without package
installation.

- Frontend: `cd frontend && npm test` — **80 passed**, 10 test files, zero failed.
- Production build: `cd frontend && npm run build` — **passed**.
- Backend: `.venv/bin/python -m pytest -q` — **89 passed**, zero failed,
  78 dependency deprecation warnings. The sandboxed run stalled after three tests
  at FastAPI TestClient; a bounded diagnostic run timed out at the same test.
  The approved run outside the sandbox completed in 3.34 seconds. The original
  stalled process was interrupted; its partial output is not a passing suite.
- `git diff --check` — passed; only this new audit is present in working changes.
- Docker/proxy smoke, real-browser canvas interaction, performance benchmarks and
  external CAD viewer validation were not run. `tests/smoke.py` requires a running
  deployment and is not included as a successful check.

Files modified by this phase: only this audit. Dependencies introduced: none.
Functionality implemented: none (audit-only scope). Remaining tasks: Phase 1–6
above, including the missing/partial acceptance coverage. Stop here until Phase 1
is authorized, per the immediate instruction in the supplied task.
