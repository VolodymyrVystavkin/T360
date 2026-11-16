# Professional Parametric 2D Sketch — master-prompt Phase 0 audit

Date: 2026-11-16. Scope: the newly supplied **CODEX MASTER PROMPT**, sections
1–23. This is the current audit of the working tree, including the previously
authorized core increment. No application changes are made in this audit.

Subsequent authorized workspace changes are recorded in
[the Phase 1 workspace delivery log](logs/2026-11-16-sketch-workspace.md). The
inventory below remains the pre-workspace-change baseline, not the latest status.

The new prompt explicitly requests Phase 0 first and an authorization pause before
Phase 1. Its nine-phase numbering supersedes the previous request's implementation
sequence for future work. Existing implementation and uncommitted changes are
preserved. The earlier `sketch-phase-0-audit.md` records an older baseline;
`logs/2026-11-16-sketch-core.md` records the subsequent implemented increment.
Neither is evidence of completing the new Phase 1 workspace requirements.

## Executive assessment

T360 has a working nonparametric XY DXF editor with precision placement, reference
dimensions and source-linked signed 1D tolerance analysis. It does **not** yet have
a parametric sketch engine. The largest gaps are persistent geometric constraints,
driving dimensions, lifecycle/project state, geometry operations and topology.
The expanded requirements also add spline variants, text geometry, sketch blocks,
associative patterns, automatic constraint inference, G2 continuity, projection
references and named parameter expressions; these are not implemented.

Retain the existing Angular/Konva editor. A wholesale editor replacement would
discard working DXF, annotation, source-mapping and persistence contracts.
Broader tolerance/mechanism/3D features in planning documents are proposals;
the current calculation workflow is a signed 1D measurement stack, not a general
2D tolerance/assembly relationship solver.

## Inspected architecture and evidence

- `AGENTS.md` exists and is empty. Reviewed `ARCHITECTURE.md`, `PROJECT_PLAN.md`,
  `ADR.md` (ADR-001 through ADR-007), README and existing guides/audits. Architecture
  suggestions are distinguished from installed dependencies and executable code.
- Angular 21 standalone components, template-driven forms, signals and RxJS;
  Konva 10 renderer; Angular Material and local token/icon system. Vitest/jsdom
  tests run through Angular's test builder. Actual versions/ranges are in
  `frontend/package.json` and the lockfile.
- Python FastAPI, Pydantic, NumPy, Pint and ezdxf are the current runtime stack.
  Runtime pins are in `backend/requirements.txt`. SciPy, SymPy, Shapely and a sketch
  constraint kernel are not listed runtime dependencies.
- `frontend/src/app/app.ts` preserves hash workspaces `#dxf`, `#tolerance`,
  `#dashboard`, `#settings`. `DxfEditor` is the existing “2D CAD Editor”; future
  3D/assistant navigation is disabled. No separate Sketch route is needed.
- `frontend/src/app/dxf/`: `model.ts`, `editor.ts/html`, `drawing-tools.ts`,
  `geometry-validation.ts`, `snapping.ts`, `annotations.ts`,
  `dimension-renderer.ts` and their tests are reusable boundaries.
- `CadDraftService`, `CadFeatures` and `backend/app/cad_analysis.py` connect current
  native snapshots to validated measured features, revisions and source signatures.
  `backend/app/tolerance.py` is the reusable deterministic calculation engine.
- `backend/app/dxf/models.py`, `service.py`, `dimensions.py`, `api.py` validate
  native data and perform bounded ezdxf interchange. Implemented routes include
  `/api/v1/drawings/import-dxf`, `/export-dxf`, `/api/v1/analysis/import-drawing`,
  `/calculate`, the existing manual tolerance API and health route. Proposed
  sketch solve/project/revision APIs are not present.

Coordinates are model XY: X right, Y up; screen Y is inverted. Angles are degrees
CCW from +X; CW creation canonicalizes the stored CCW arc locus. Current local
creation checks use absolute 1e-8 drawing-unit tolerance and 1e9 coordinate/radius
bounds. These limits do not establish robust multiscale topology or solver error
bounds. Units are drawing-authoritative; assignment does not convert coordinates.

The supplied video URL was opened during the earlier audit, but no usable video
content/transcript was available. No video walkthrough or Inventor parity claim
is made. This inventory compares actual code to the supplied functional checklist.

## Capability matrix

**Implemented** means the bounded behavior exists with automated evidence.
**Partial** means a reusable subset exists. **Missing** means no executable
workflow. **Unsupported** means excluded by current schema/interchange or scope.
These labels do not imply real-browser or external CAD viewer verification.

### Creation and interaction

| Requested tool / variant | Status | Actual support / gap |
|---|---|---|
| Standard Line | Implemented | Two points, pointer preview, absolute/relative/polar exact input, validation and undo. |
| Connected Line | Partial | Polyline supports connected straight segments as one logical entity; no continuous independent-line command. |
| Midpoint Line | Missing | No symmetric midpoint construction workflow. |
| Construction Line | Implemented | Line tool plus construction checkbox; dashed native flag, undo, browser/DXF metadata persistence and analysis exclusion. Not an infinite construction axis. |
| Line/Arc continuation | Missing | No shared chained line/arc intent or automatic tangency. |
| Two-Point Rectangle | Implemented | Closed four-vertex polyline from opposite corners, exact input and flat-rectangle rejection. No persistent rectangle feature. |
| Three-Point Rectangle | Missing | No oriented three-point construction. |
| Two-Point / Three-Point Center Rectangle | Missing | Neither centered variant is implemented. |
| Center Point Circle | Implemented | Center and radial click, preview, numeric center/radius/diameter. |
| Numerical radius / diameter circle | Implemented | Explicit size panel; diameter 40 creates radius 20. This is creation input, not a driving dimension. Numeric size does not drive the pointer preview. |
| Tangent Circle | Missing | No tangent-reference construction/solution selection. |
| Three-Point Arc | Implemented | Validated circumcircle construction, known numeric fixtures, CW/major handling and collinear rejection. |
| Center Point Arc | Implemented | Start/Center/End plus angle/chord-length variants; end direction is projected onto the circle. |
| Tangent Arc | Partial | Start/End/Direction uses a supplied outgoing tangent direction. No picking an existing curve and enforcing tangency. |
| Arc continuation | Missing | Seven independent arc methods exist; no associative continuation. |
| Center-to-Center / Overall / Center Point / Three-Point Arc Slot | Missing | No slot model, boundaries, oriented construction or arc-slot workflow. |
| Ellipse / Polygon | Missing | No native kinds or dedicated tools; a manually closed polyline is not polygon intent. |
| Interpolation / Control Vertex Spline | Missing | Neither spline model, editable knots/control points nor creation methods exist. |
| Sketch Point / Center Point | Missing | Point tuples exist inside entities; no standalone point entity/tool. |
| Sketch Fillet / Chamfer | Missing | No topology-aware corner operation. |
| Sketch Text / Geometry Text | Missing | No text entity, font/placement contract or conversion into editable engineering geometry. |
| Dropdown variants | Partial | Arc dropdown exists; circle numeric size modes exist. No general Create ribbon/variant architecture. |
| Precise input | Partial | Absolute XY, @relative XY, @length<angle and circle size work. No separate line length/angle fields, unit suffix parser or dynamic dimension entry. |
| Preview / commit / cancellation | Partial | Existing tools use a draft overlay and commit one entity; no common typed command/tool-state protocol across future tools. |
| Selection | Partial | Click, Shift multiselection, visible Ctrl+A, atomic multidelete; no box/crossing/lasso or sub-element picking model. |
| Keyboard / view | Implemented | Escape, Delete, Ctrl/Cmd+Z, Y/Shift+Z, A; input/contenteditable guards; pan/zoom/fit. Polyline/arc Escape intentionally cancels from inputs. |

### Modify, constraints, dimensions and patterns

| Requested capability | Status | Actual support / gap |
|---|---|---|
| Move / Stretch / Edit Properties | Partial | Numeric coordinates, radius, angles, layers, construction and polyline vertices can be edited. No transform command or stretch window. |
| Drag Geometry | Missing | Annotation labels are draggable; geometry is not. Canvas dragging in Pan mode is not model editing. |
| Copy / Rotate / Scale | Missing | No selected-geometry transforms, base-point input or previews. |
| Trim / Extend / Split / Offset | Missing | No intersection/topology commands. Circle 20+5→25 offset is not implemented. |
| Delete | Implemented | One undoable operation removes selected geometry; affected reference dimensions become visibly orphaned. |
| Coincident / Collinear / Concentric | Missing | No persistent constraint records or enforcement. |
| Parallel / Perpendicular / Horizontal / Vertical | Missing | Orthogonal placement and angular measurements are not constraints. |
| Tangent / Smooth G2 / Equal / Symmetry / Fix / Midpoint | Missing | No equations, solve transaction or curve-continuity contract. G2 requires supported curve derivatives and curvature first. |
| Constraint inspect/edit/delete/glyphs | Missing | No constraint UI or model to inspect. |
| Automatic inference / toggle / acceptance | Missing | Snap indicators and orthogonal tracking exist; they create no relationships. No inferred-constraint acceptance/conflict transaction. |
| Under/full/over/conflict state and DOF | Missing | No solver, residual verification, numerical rank or conflict explanation. |
| General Dimension | Partial | Selection-based reference measurement/auto annotations; no driving/general dimensional intent. |
| Horizontal / Vertical / Aligned / Angular / Radius / Diameter | Partial | Linked reference annotations, measurement synchronization and supported DXF dimensions. No driving variants. |
| Center-to-Center / Point-to-Line | Missing | No explicit endpoint/center/projected-line measurement definition and picking workflow. Bounding extents are not substitutes. |
| Driving dimensions / dependency recomputation | Missing | Editing label text or entity radius does not create an enforced parameter. |
| Double-click edit / unit-aware expressions | Missing | Property editing exists; no dimension double-click dialog, parameter AST, dependency graph or unit-aware expression evaluator. |
| Named parameters / cycle detection | Missing | No definitions such as width, holeOffset=width/4, evaluated dependency data or cycle diagnostics. |
| Show/hide dimensions / move labels | Implemented | Annotation-layer visibility, draggable/manual label positions and styles; collisions are approximate. |
| Rectangular Pattern | Missing | No direction/count/spacing preview, generated instances, associative feature or suppression. |
| Circular Pattern | Missing | No distribution, instance/reference model or associative editing. |
| Mirror | Missing | No reflection operation or constraint-remapping policy. |

### Projection, format, management, profiles and integration

| Requested capability | Status | Actual support / gap |
|---|---|---|
| Project selected sketch geometry | Missing | No projected source references or update/invalidity lifecycle. Copy would not establish associativity. |
| Model/cut edge projection | Unsupported | No compatible 3D source exists; do not expose functional 3D projection controls. |
| Construction / Normal geometry | Implemented | Defaulted flag, dashed appearance, undoable conversion, analysis/automatic-dimension exclusion. Future profile extraction must exclude construction too. |
| Centerline / line type / line weight | Missing | No independent centerline semantics or editable per-entity stroke properties. Construction dash is a fixed display convention. |
| Layers / visibility / grid | Implemented | Explicit layers, hidden layers, model-space grid display and independent grid snapping. No configurable grid spacing/origin settings panel. |
| Show/hide constraints / inference on/off | Missing | Neither constraints nor inference exist. |
| Sketch blocks | Missing | No create/insert/edit/rename/move/rotate/copy/explode, definition-instance schema or preserved internal relations. DXF INSERT flattening is not native blocks. |
| Start / Finish / Edit Sketch | Missing | New/load drawing exists, but no explicit edit lifecycle, finish validation or state transition. |
| Rename / delete / hide sketch | Partial | Current drawing name, new/replace and entity/layer visibility; no sketch collection, sketch deletion/visibility lifecycle or browser. |
| Copy/Paste Sketch Geometry | Missing | No clipboard schema, regenerated IDs/reference mapping or paste preview. |
| Origin / coordinate system / sketch properties | Partial | XY metadata, drawn axes, origin snap, units and drawing properties. No arbitrary plane or coordinate-system editing. |
| Save/reload / project operations | Partial | Single-browser working drawing and explicit local save slot, revision capture and analysis draft. No portable native project, project collection, server revisions/concurrency or persisted undo history. |
| Rectangle/circle/polygon/closed polyline profiles | Partial | Circle/closure data, isolated rectangle annotation recognition and polyline validity checks; no region selection or general profile inventory. |
| Mixed line/arc loops / nested profiles / holes | Missing | No graph assembly, nesting/winding/containment or manufacturing region representation. |
| Tiny gaps / overlaps / duplicates / self-intersection | Partial | Local degeneracy checks and analysis-only polyline segment/area checks up to 500 vertices. No general cross-entity diagnostics or reliable multiscale topology. |
| DXF LINE / ARC / CIRCLE | Implemented | XY geometry import/export with independently reopened/audited round-trip fixtures. |
| DXF LWPOLYLINE / POLYLINE | Partial | Straight vertices/closure; export canonicalizes to LWPOLYLINE. Bulges and widths omitted with warnings. |
| DXF ELLIPSE / SPLINE | Unsupported | Schema/renderer/analysis/export do not support either kind; omission is reported. |
| DXF block transforms | Partial | Bounded INSERT expansion, layer inheritance and supported transforms. Native block identity, arrays, non-XY content and curves transformed to ellipses are not preserved. |
| DXF units/properties/metadata | Partial | Supported units, coordinates, layers/visibility and T360 XDATA for supported native IDs/revisions/construction/reference dimensions. Arbitrary styles, text/paper-space semantics and parametric state are not preserved. |
| Add selected dimension to analysis | Partial | Current Analyze Tolerances extracts the drawing, then the user selects measured rows. No selected-dimension action. |
| Hole diameter / plate extents / offsets | Partial | Circle radius/diameter alternatives, line/reference dimensions and closed-profile bounds exist. A circle is not automatically classified as a manufactured hole. |
| Center distance / hole-edge / circle-edge clearance | Missing | No durable geometric relationship objects; adding/subtracting arbitrary dimensions cannot supply these definitions. |
| Source changes invalidate results | Partial | Captured revisions and signatures detect staleness; refresh remeasures and clears results; API rejects stale mappings. No live automatic geometry-aware recalculation. |
| Tolerances / signs / statistical assumptions | Implemented | Explicit bounds, displayed signed coefficients, source review and statistical opt-in; missing tolerances stay missing. No automatic subtraction of circles. |

## Required architecture changes and dependency risks

1. **One geometry authority and command boundary.** Keep the live native sketch as
   the engineering model; service snapshots are captures for navigation/analysis.
   Extract validated command transactions, typed tool stages and draft previews
   from the large editor before adding many mutations. Move annotation sync out
   of render into model updates. Constraints, parameters and generated feature
   state must commit/undo together; do not introduce a parallel geometry store.
2. **Versioned discriminated schema.** Current flat line/circle/arc/polyline union
   cannot safely accept splines, ellipses, text, points or mixed slot boundaries
   by changing an enum. Some consumers fall through to polyline handling. Design
   explicit type-specific payloads and exhaustive frontend/backend adapters with
   old-native migration fixtures, stable sketch/entity/sub-element references and
   clear units/revisions. Preserve current schema-1 flags and existing local saves.
3. **Solver separation.** Add constraint/driving-parameter records separately from
   annotation display and manufacturing tolerances. Solve only the affected
   connected component on a clone; bound numerical work, verify residuals and
   rank/DOF, reject invalid results and preserve original state on failure. A
   minimizer returning success is not evidence that constraints are satisfied.
4. **Feature references.** Patterns, blocks and projections need stable definitions
   and instances/dependencies with an explicit generated-geometry ownership rule.
   Avoid both expanding authoritative geometry and independently editing its
   generating definition. Topology changes need reference remapping or visible
   invalidation. Suppression and explode must be undoable model operations.
5. **Parameter expressions.** Use a bounded parsed grammar, typed unit quantities
   and dependency DAG, storing expressions/evaluated values separately from label
   text. Reject cycles, incompatible dimensions, invalid symbols and nonfinite
   results. Do not evaluate arbitrary Python/JavaScript or equate dimensional
   parameter input with tolerances.
6. **Geometry robustness.** Separate exact analytic curves from render sampling.
   Choose scale-aware coincidence/intersection tolerances; handle degeneracy,
   ambiguous intersections and branch selection explicitly. Current snap search
   is linear; naive pairwise intersection snapping becomes quadratic. Measure
   performance and introduce bounded spatial queries before expanding it.
7. **Interchange and persistence.** Native project state must own constraints,
   parameters, features and revisions. DXF adapters preserve supported geometry
   only; keep explicit loss reporting. XDATA may be removed by other applications.
   New style, spline/font and block dependencies need license, size, installation
   and fidelity checks before adoption.

Initial solver-library review used primary documentation, not installed packages:

| Candidate | Fit and risks to evaluate before Phase 4 |
|---|---|
| SolveSpace library | Dedicated parametric constraint engine; documentation exposes an embedding interface and identifies coupling to the application. The library page flags GPLv3 linkage implications. Verify current license/package interfaces and deployment fit before adoption; no integration or legal conclusion is claimed. [Primary library documentation](https://solvespace.com/library.pl) |
| SciPy `least_squares` | Bounded nonlinear residual minimization, explicit Jacobian support and sparse options fit a numerical prototype. T360 still must provide equations, scaling, rank/DOF diagnostics, accepted branch rules and rejection of unsatisfied residuals. Not a complete CAD solver. [Primary API documentation](https://docs.scipy.org/doc/scipy/reference/generated/scipy.optimize.least_squares.html) |
| SymPy solvers | Symbolic equation/Jacobian tooling and numerical solving may assist, consistent with the proposed architecture. Still requires an incremental sketch model and diagnostic/transaction layer; expression parsing must be restricted separately. Benchmark before making symbolic work part of interactive edits. [Primary documentation](https://docs.sympy.org/latest/modules/solvers/solvers.html) |

No solver is selected, installed, benchmarked or claimed to support the requested
constraint set. Record a selection ADR and independent fixtures before writing a
custom solver. No additional geometry/font/spline package is recommended without
evaluating whether existing pure math and ezdxf adapters suffice for a bounded tool.

## Recommended implementation order using the new phase numbering

| Phase | Coherent delivery and exit gate |
|---|---|
| 0 — Audit | This current inventory, risks and test mapping. Stop before implementation. |
| 1 — Sketch Workspace | Finish typed tool/command boundaries and model-update/render separation; explicit XY start/finish/edit state; organize only functional controls into original grouped ribbon; preserve selection/numeric input/keyboard behavior. Test lifecycle, navigation, drafts, persistence migration and all existing routes. Do not reimplement the existing core increment. |
| 2 — Create Tools | Schema/adapters first, then connected/midpoint lines, rectangle variants and circle/arc variants. Add point/polygon/ellipse and slot boundaries, then spline/text variants only with explicit model, preview, validation and DXF policy. A nonfunctional variant stays disabled/absent. Gate each family independently. |
| 3 — Modify Tools | Shared selected-entity transform math and preview, then copy/rotate/scale/stretch; intersections before split/trim/extend, then offsets and fillet/chamfer. Maintain ID/remapping/invalidation contracts. Add future constraint-aware dispatch before Phase 4 enables constraints. |
| 4 — Parametric Constraints | Select solver; start with horizontal/vertical/fix/coincident and circle driving diameter, then rectangle dimensions, perpendicular and remaining supported constraints. Every edit goes through enforcement. Add residual/rank diagnostics before showing full constraint status. Add inference only through the same validated transaction, defaulting to explicit acceptance. G2 remains disabled until curve support and fixtures exist. |
| 5 — Patterns / Advanced Sketching | Numeric rectangular/circular/mirror geometry first; then associative definitions, suppression, blocks and sketch projection source references. Test generated IDs, references, edits, undo and invalidation. No 3D source projection without a compatible source. |
| 6 — Sketch Intelligence | Analytic profile graph and region diagnostics excluding construction; nested loops/holes, measurement definitions, unit-aware parameter DAG and cycle rejection. Establish measurement descriptors in Phase 4 so dimensions do not need replacing here. |
| 7 — DXF / Tolerance Integration | Complete portable native parametric persistence, DXF coverage and loss contracts; selected-dimension handoff, explicit hole semantics/clearance definitions and source stale/recompute behavior. Include migration/export tests during every earlier phase rather than postponing compatibility. |
| 8 — Testing / UI Refinement | Complete real-browser workflows, numerical edge fixtures, performance, external viewer round trips and usability. Reconcile the capability matrix and all 15 acceptance tests. No professional-parity claim until evidence supports it. |

Phase order is preserved, with prerequisite schema, persistence and reference
contracts introduced before tools consume them. No 3D modeling or application
replacement is part of any phase. Stop at each phase boundary and report evidence.

## Mapping the new 15 acceptance workflows

| Test | Current evidence / gap |
|---|---|
| 1 rectangle 100×50 → driving width 120 | Rectangle creation/validation exists (numeric regression uses 100×40); no driving-width/constraint fixture. |
| 2 diameter 40 → driving diameter 50 | Numeric creation 40→radius20 exists; no driving edit 50→25 with dependencies. |
| 3 line length100 angle0 from origin | Polar parser/line numeric fixtures exist; add the exact specified 100/0 workflow fixture with unit-aware input when implemented. |
| 4 valid/collinear three-point arc | Covered by pure numeric and editor interaction tests, including known center/radius and major/CW cases. |
| 5 offset circle20 outward5 | Missing operation and fixture. |
| 6 persistent perpendicular | Missing solver/enforcement; angular measurements are insufficient. |
| 7 zero DOF | Missing solver/Jacobian rank/status. |
| 8 rectangular 3×2 | Missing operation and six-instance coordinate fixture. |
| 9 circular four around360 | Missing operation; must avoid duplicate start at360. |
| 10 point(10,5) mirrorY→(-10,5) | Missing mirror and standalone point model. |
| 11 closed four-line rectangle | Annotation rectangle recognition exists; dedicated closed-region graph recognition is missing. |
| 12 DXF import/edit/export/reimport | Supported-subset geometry/annotation round trips are covered; add new entity kinds and exact edited workflow as introduced. |
| 13 diameter selection→analysis→driving change | Source extraction/stale signatures are covered; selected-dimension handoff and driving change are missing. |
| 14 undo/redo geometry+constraints+references | Geometry/reference dimensions, atomic delete and failed-edit redo preservation covered; constraint/feature history missing. |
| 15 native constrained project reload | Local browser flags/annotations survive saves; no portable project, solver or persisted parametric behavior. |

## Verification, changed files and phase handoff

Most recent tests actually executed earlier in this conversation on the current
core increment: **91 frontend tests passed** (11 files), **92 backend tests passed**
(90 dependency deprecation warnings), and the Angular production build passed.
See `logs/2026-11-16-sketch-core.md` for commands and fixture values. These checks
were not rerun in this documentation-only audit and are not evidence that missing
master-prompt capabilities work. Backend checks previously required the approved
run outside the sandbox due to a TestClient hang inside it.

This audit executed repository inspection and `git diff --check` (passed). No new
tests were added, and no test failures were observed in this audit because suites
were not rerun. Browser canvas interaction, deployed proxy smoke, large-drawing
performance and independent CAD viewer comparisons remain unverified.

Files changed by this audit: this new report only. The working tree already has
the earlier core implementation changes and historical reports; they were not
reverted, overwritten or represented as new work. Dependencies introduced: none.
Implemented functionality this phase: none, as required by the audit-only scope.

Recommended next phase: **Phase 1 — Sketch Workspace**, focused on lifecycle,
command/model boundaries and a functional grouped ribbon. Wait for authorization
before beginning, as explicitly required by section 23 of the new master prompt.
