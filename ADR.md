# Architecture Decision Records

## ADR-011 — Native sketches in the persistent CAD scene

**Accepted 2026-12-05.** Supersedes the Konva renderer and overlay decisions in ADR-001, ADR-004, ADR-005, ADR-006, ADR-007 and the T360-004/T360-005 presentation. The earlier decisions still govern compatible geometry, annotation and transaction behavior.

T360 will display the model and its sketches in the same persistent Three.js scene at `/cad`. Editing uses a contextual ribbon and the existing Model Browser and Properties area. The viewport owns the camera, projection and pointer dispatch. Work plane selection resolves the native sketch basis. Changing the view leaves the document and editing mode independent. Top looks down on world XY in orthographic projection, and starting or editing a sketch saves the model camera for restoration on exit.

Exact sketch-local coordinates and stable IDs remain in the shared CAD document. A camera ray intersects the assigned plane and the resulting coordinates are expressed in sketch units. Three.js geometry represents display-only curves, highlights, construction geometry, dimensions, constraints and previews. Projected DOM labels share the same camera. The viewport renders solid bodies in a muted, transparent style during sketch editing and keeps the previous solid display available throughout the transaction.

The first correction supports the world XY work plane and the existing sketch. The Release 1 adapter continues to read and write the current one-sketch server payload. Face attachment and XZ/YZ editing require later changes to the geometry and feature contracts. Finish/Save publish a validated transaction. Cancel and workspace exit discard it. Native modeling uses the existing SciPy solver and the build123d/OpenCASCADE kernel. ezdxf remains the DXF exchange boundary.

The migration ports and regression-tests geometry, annotations and interaction before removing the legacy drawing surface and dependency. It uses the locked Three.js package and adds no production dependency. The workflow references are public product behavior, implemented with T360's existing interface. [Inventor sketch workflow](https://help.autodesk.com/cloudhelp/2026/ENU/Inventor-Help/files/GUID-E96FB3C4-136B-4551-BF45-F54594543ECB.htm) [Onshape sketch orientation](https://cad.onshape.com/help/Content/View/orient_normal_to_sketch_on_edit.htm) [Corrective steps](PROJECT_PLAN.md#native-viewport-correction)

## ADR-010 — Modeling and engineering workspaces

**Date:** 2026-12-02

**Status:** Implemented for the documented workspace subsets.

Keep schema-1 XY sketches and make constraints, GD&T records, feature roles and DXF import reports additive. Use stable IDs for vertices, geometry, annotations and derived features. Keep constraints in the existing sketch snapshots so geometry, driving values and dependent annotations commit together. Use bounded SciPy solves on connected geometry with NumPy rank diagnostics. Compute geometry measurements and coordinate-based variation on the server and return model-space witnesses for the sketch renderer.

Use build123d/Open CASCADE as the single solid kernel. Replay typed feature recipes in an isolated worker. Keep exact B-reps and STEP independent of the Three.js display mesh. The Python 3.13 wheel links to GL and X11 libraries, which the backend image now installs and tests at build time.

Study OpenCADStudio for architecture and workflow concepts and implement T360’s changes independently. [Source mapping and licensing ledger](docs/reference/opencadstudio-analysis.md), [workspaces and acceptance fixtures](docs/cad-workspaces.md)

## ADR-009 — Automatically remove orphan annotations

**Date:** 2026-11-16
**Status:** Implemented at the user's explicit request; supersedes earlier editor
behavior that retained orphan labels after deleting source geometry.

Remove annotations with missing geometry references during editor model updates,
load/restore, save/capture, export and analysis handoff. Determine missing references
from entity IDs rather than trusting a cached status. Keep annotations whose
geometry exists but whose measurement is invalid, so those problems remain visible.
Finish validation applies the same cleanup to its validation clone. Rendering
remains read-only. Geometry deletion and annotation cleanup share the original
snapshot checkpoint; Undo restores both and Redo removes both. Backend validation
still rejects orphan references submitted independently of the editor.

Verification: 101 frontend tests passed; production build and diff checks passed.
No dependency or backend behavior changed. Regression coverage checks partial
multi-entity references, invalid-but-present geometry, deletion undo/redo and old
orphan cleanup during Restore/Finish/Save. Existing phase logs describe historical
orphan behavior; this record describes the current policy.

## ADR-008 — Native XY sketch lifecycle and presentation-only ribbon

**Date:** 2026-11-16
**Status:** Implemented for master-prompt Phase 1.

Add defaulted `edit_state: editing | finished` to the existing schema-1 native
sketch. Legacy/native imports default to editing; explicit browser saves and
working-drawing captures preserve finished state. DXF remains geometric
interchange and does not carry this editing lifecycle. Python accepts the native
field so finishing does not break export or tolerance extraction.

Start creates a new XY drawing through existing snapshot history. Finish rejects
pending drafts, invalid supported geometry and invalid/orphan dimension references;
validation inspects a clone so failure cannot change the model/history. It is
not a closed-profile or constraint-solvability check. Successful Finish records
an undoable state transition and captures the working drawing. Edit reopens the
same geometry and IDs. Finished sketches allow selection, measurement, view
changes, export and analysis; geometry/dimension handlers and label dragging
require editing. Undo/redo can explicitly restore either lifecycle state.

Keep the original editor authoritative. `SketchRibbon` takes display-state inputs
and emits typed actions; it never receives or stores geometry. Only implemented
actions appear. Constrain and Pattern controls await real implementation. Typed
tool identifiers reject unknown commands without falling through to line creation.
Derived annotation synchronization/collision checks run at model-update and
persistence/exchange boundaries, rather than rendering, zooming or fit. The shared
draft service continues to capture native snapshots; no second geometry store or
new dependency is introduced.

## ADR-007 — Sketch core validation and construction intent

**Date:** 2026-11-16
**Status:** Implemented bounded Phase 1 core increment.

Retain Angular/Konva, the existing four native geometry kinds, browser snapshot
history and FastAPI/ezdxf routes. Use one point-entry path for mouse and numeric
placement and pure `geometry-validation.ts` checks before new geometry/property
edits commit. Validate a cloned property candidate before checkpointing so failed
edits preserve geometry, revisions and the redo branch. Keep imported invalid
geometry inspectable, but reject degenerate line/arc exports explicitly.

Add defaulted `plane: XY` and entity `construction: false` to schema version 1.
These are additive fields following ADR-001/006's migration convention; no new
entity kinds or solver fields are introduced. Normalize legacy entity revisions
to 1. Reject unsupported planes/schema versions in native normalization; Python
accepts only XY. Units remain drawing-authoritative, avoiding mutable duplicates.
The versioned discriminated redesign needed for future entity kinds is deferred
to their schema gate; this increment does not claim that redesign is complete.

Construction intent is independent of layer, displayed dashed, saved with native
snapshots and retained in supported T360 DXF XDATA round trips. Export includes
the underlying geometry; external tools may ignore/remove metadata. Construction
geometry remains available for snapping and manual reference dimensions, but is
excluded from automatic dimension generation and tolerance feature extraction,
including linked dimensions. Future profile recognition must exclude it too.

Add origin as an independent pixel-bounded snap between center and quadrant in
the existing deterministic priority. No solver or new numerical dependency is
needed; snapping remains a placement aid. See the Phase 1 delivery log for tests,
limitations and remaining work.

## ADR-006 — Polyline drafts and canonical arc construction

**Date:** 2026-11-11
**Status:** Implemented for the seven fully specified arc methods and polyline workflow.

Reuse existing polyline/arc entities, Konva geometry/interaction layers, snapshot
history and ezdxf interchange. Keep draft vertices separate from native entities;
commit one stable-ID entity in one history checkpoint. Use pure TypeScript
calculations in `drawing-tools.ts` for arc construction, numeric input and local
vertex validation. The same arc calculation drives preview and commit. Retain
canonical CCW native arcs; signed/CW construction swaps endpoints when necessary.
Define Length as chord length and Direction as a tangent leaving the start,
explicitly in the controls and guide. Do not infer the unspecified eighth method.

Add optional typed consecutive line-segment records and entity revision metadata
to schema version 1 with defaults/migration for legacy data. Sketch units remain
the single unit authority. Python validates segment records; DXF regenerates them
from vertices/closure and XDATA preserves entity IDs/revisions. Native invalid
geometry stays inspectable; DXF export rejects degenerate polyline segments and
insufficient closing vertices. No new rendering library or geometry kernel is
needed. See [workflow, conventions and tests](docs/polyline-arc-tools.md).

## ADR-005 — Incremental precision drawing on the existing renderer

**Date:** 2026-11-11
**Status:** Implemented precision-interaction subset; parametric solver remains planned.

Retain the current Angular/Konva native editor and Python/ezdxf interchange. Extract
pure model-space candidate calculations to `dxf/snapping.ts`; convert the pixel
capture radius using the current zoom. Use deterministic endpoint, midpoint,
center, quadrant, nearest and grid priority. Exclude hidden geometry. Orthogonal
line mode takes precedence over off-axis captures. Snaps are placement aids and
never implicit driving constraints.

Use a separate non-listening Konva layer for snap feedback and drawing previews,
avoiding reconstruction of geometry and annotation synchronization on pointer
movement. Keep one-unit grid snapping independent of adaptive grid display. No
new dependency or geometry kernel is justified for this bounded increment.

The alternative of expanding all entity types and introducing a solver in one
change would expose unsupported fall-through handling in existing consumers.
Deliver schema migration, transactional numerical solving and editing in separate
verified gates. See the [inventory, risks and delivery plan](docs/parametric-sketch-plan.md).
Current search is linear in drawing size; intersection/perpendicular/tangent snaps,
spatial indexing and browser performance validation remain future work.

## ADR-001 — Geometry-linked drawing annotations

**Date:** 2026-11-10
**Status:** Implemented for the explicitly requested annotation feature; no standards certification implied.

### Context

The existing Angular/Konva editor stores editable geometry independently of ezdxf interchange. Its layers were inferred from entities and its browser saves contain schema-version-1 sketches. Automatic annotations must not create geometry or act as constraints, and old sketches must remain readable.

### Decision

Extend the native sketch additively with `annotations`, explicit `layers`, and `hidden_layers`. Initialize and deduplicate `Geometry` and `ASME Y14.5` on new/imported/restored sketches. Reserve the latter for annotations and disclose that its name is not certification. Legacy sketches migrate with empty annotations and default layers; schema version remains 1 because these are additive fields with defaults.

Keep deterministic TypeScript measurement and placement in `frontend/src/app/dxf/annotations.ts`, data types in `model.ts`, and Konva presentation in `dimension-renderer.ts`. Annotations reference stable geometry IDs. Their measured values, units, validity and source signatures update in one direction from geometry. Annotation edits never write geometry. Joint geometry/annotation snapshots support undo/redo and browser persistence. Geometry deletion flags orphan dimensions, and DXF export rejects orphan or invalid annotations.

Use Python/Pydantic validation and independent Python calculations in `backend/app/dxf/models.py` to check reference types, units and measured values before export. Keep the existing import/export endpoints and bounded worker; no new service or infrastructure is needed.

Use standard DXF DIMENSION types 0 (linear), 1 (aligned), 2 (two-line angular), 3 (diameter) and 4 (radius), with ezdxf-generated anonymous graphical blocks. ezdxf's aligned helper renders a rotated linear block; after rendering, write the aligned subtype while retaining its definition points and block. Tests check actual DIMENSION measurements and reopen/audit the DXF. T360 XDATA stores native IDs and annotation metadata for lossless supported T360 round trips. Treat XDATA as untrusted input and validate it against geometry. External dimensions are restored only when their definitions unambiguously match supported model-space geometry and their effective style uses supported units/scales. Report other cases.

### Consequences and limits

Manual text overrides remain distinct from nominal values, are visibly marked, and retain the measured value in both canvas and exported dimension text. Tolerances are explicit user input. No GD&T, datum, surface finish, or tolerance can be inferred from shape.

Placement tries eight deterministic offsets outside geometry and reports conservative label-box collisions. It is not a complete drafting layout solver; leader/extension-line overlaps still require review. Manual label positions survive geometry updates; automatic positions may be recalculated. Canvas text/arrow sizes clamp to readable pixel ranges while model measurements remain unchanged.

Units are explicitly reassigned without coordinate conversion; UI wording discloses the resulting possible physical-size change. Browser storage remains a single local sketch, not server revision persistence. Dimensions in arbitrary styles, paper space, blocks, unmatched external definitions and 3D planes remain unsupported with warnings. External CAD tools may strip XDATA, losing T360 associativity. Browser visual and independent CAD viewer checks are not verified by the automated tests.

Future annotation variants can extend the typed annotation collection and renderer/export dispatch with explicit datum, feature-control-frame and surface-texture schemas, without changing geometry types or automatically assigning design requirements.

## ADR-002 — Browser-persisted CAD analysis drafts and validated source mapping

**Date:** 2026-11-10
**Status:** Implemented for the requested DXF-to-analysis workflow.

### Context and decision

Both existing workspaces run without a project database. Reuse browser persistence through an application-scoped Angular service rather than introducing a server draft repository. Persist the current native drawing (including unsaved edits), revision, feature mapping, user specifications, approvals and result. Backend extraction/calculation endpoints remain stateless and accept the current snapshot. Existing hash navigation remains in place and browser back/forward updates the workspace.

Add normalized measurement records referencing existing entities/annotations, keeping geometry separate from engineering meaning. Require explicit tolerance bounds, per-feature review and approval of a descriptive signed 1D relationship. Selected rows and coefficients are the executable relationship. Preserve source geometry signatures and drawing revisions; recalculate measurements on refresh, retain user tolerances only for unchanged feature meaning, and clear approvals on changed sources. Never infer specifications from geometry or dimension text overrides.

Move the existing pure calculation engine to `app/tolerance.py` for reuse by both API routes. Extend it with sign-aware asymmetric bounds and an opt-out of statistical calculations. Preserve legacy symmetric behavior. Use Pint at the CAD integration boundary. The CAD workflow requires explicit independent uniform assumptions for Monte Carlo/RSS; RSS retains the documented tolerance-index meaning, with no Gaussian confidence claim.

### Consequences

No draft database, server GET/PATCH draft routes, multiuser concurrency or revision archive is claimed. LocalStorage has capacity/privacy and single-browser limits; users can export source traces and retain original CAD. A backend can validate a submitted snapshot but cannot discover newer external revisions. Unsupported/ambiguous DXF sources are reported; block geometry is flattened, not preserved as editable block semantics. Angular dimensions are reviewable but excluded from 1D length analysis. See the [workflow guide](docs/cad-tolerance-workflow.md) for supported entities, dimensions, units and verification.


## ADR-003 — Automatically generate the signed relationship

**Date:** 2026-11-10
**Status:** Implemented at the user's explicit request; supersedes ADR-002's routine manual formula and approval interaction.

The CAD UI builds a descriptive relationship from selected measurements and signed coefficients, and the server independently generates the same relationship from validated terms in `automatic_relationship` mode. Clicking Calculate submits that combination without a typed formula or routine approval checkboxes. When no rows are selected, the UI selects all valid nonremoved length rows with both tolerance bounds; it never supplies missing tolerances. All coefficients retain their displayed values (new rows default to +1); assembly topology and subtraction signs are not inferred from geometry. The UI explains these semantics and offers an explicit select-all-specified action.

Source revisions/signatures, finite bounds, supported units and geometry remain validated. Changed sources and dimension text overrides still require conditional review. Statistical assumptions remain explicitly opt-in. Existing manual API clients retain the original approval requirements by omitting `automatic_relationship` or setting it false.

## ADR-004 — Original token-based T360 presentation system

**Date:** 2026-11-10
**Status:** Implemented for the explicitly requested UI redesign.

Use semantic CSS variables, the existing Angular Material library, local SVG icons and standalone shell/state components. Preserve the existing engineering components/services instead of replacing the editor or calculation workflows. A light indigo application shell surrounds a dark technical canvas. Adobe Express is a high-level quality reference; no branding, proprietary assets or exact interface layouts are copied.

Keep display preferences in their own browser storage key. Only implemented routes are enabled; Dashboard and Settings are real local pages, while future 3D/AI workspaces are visibly disabled. CSS presentation tokens reach Konva through a read-only adapter. Geometry models, serialized annotation styles, units, IDs, backend routes and calculation formulas remain untouched. Explicit engineering warning and statistical-assumption behavior is preserved. Contrast-aware secondary text/control tokens refine the proposed palette, and reduced motion follows both system and user preferences. See the [design guide](docs/ui-design-system.md).
