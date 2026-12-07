# Architecture Decision Records

## ADR-012 — Versioned multi-sketch parts and ordered replay

**Implemented 2026-12-07 for STEP-07.** The versioned project and modeling contracts passed the kernel and Chromium regressions. The restored-copy rehearsal verified legacy read/write and version-2 recovery through the dual reader. [STEP-07.1 baseline](docs/roadmap/step-07-multi-sketch-audit.md) [Implementation checklist](PROJECT_PLAN.md#step-07--multiple-sketches-and-parametric-parts)

### Native document and project payload

Keep one `CadDocumentStore` and one persistent `/cad` viewport. Use a version-2 project payload in the existing `project_data` JSONB column. The project envelope, document and native sketch have separate version fields. The document moves to version 2 because sketch records gain names and visibility, the lifecycle representation changes, and units are part-wide. The inner `sketch` continues to use the existing version-1 native geometry schema and validation.

```json
{
  "schema_version": 2,
  "document": {
    "schema_version": 2,
    "document_id": "part-001",
    "name": "Mounting plate",
    "revision": 1,
    "units": "mm",
    "sketches": [],
    "active_sketch_id": null,
    "features": [],
    "parameters": {}
  }
}
```

| Field | Version-2 contract |
|---|---|
| `document.sketches[]` | `{name, visible, sketch}`. `name` is a nonempty string and `visible` is a boolean. `sketch` is the full schema-1 `Sketch`, including `drawing_id`, `revision`, `plane`, units, entity and reference data, warnings and `edit_state`. `sketch.edit_state` is the sole persisted lifecycle value. Migrate the browser draft's `finishedSketchIds` into that field. |
| `document.active_sketch_id` | The selected sketch's `drawing_id`, or `null` for an empty document. It is saved as the last editing context. Selection alone neither advances content revisions nor marks the project dirty. An explicit Save may persist the selection and advance the server project revision. |
| `document.features[]` | One ordered array of `{sketch_id, recipe}` with the existing typed `SolidFeature` recipes. Feature IDs are unique in the part. Entity, dimension, constraint and annotation references remain scoped to their `drawing_id`. `parameters` preserves the existing metadata map with finite values. |
| `document.units` | One of `mm`, `cm`, `m`, `in`, `ft`, or an unresolved `null` for a legacy drawing with unknown units. Newly created empty parts default to `mm` and can choose units before creating geometry. A new sketch inherits the part unit. An unresolved legacy drawing can be preserved and requires an explicit unit assignment before modeling or adding another sketch. |

Keep equal units across a v2 part and its sketches. Reject a mismatched or unresolved DXF import into a unit-assigned part with the required unit named in the error. Accept an explicit unit for an initially unresolved part before adding geometry. Step 7 leaves numeric conversion of imported geometry and dimensions for a later capability. Preserve angular values in degrees and apply Pint conversion at the exact kernel boundary to coordinates and lengths. Render in millimeters as today.

`drawing_id` survives edits and renames. Duplicate allocates a new drawing ID and remaps internal record IDs and references as one operation. Dependent features stay with the original sketch. Deletion of a referenced sketch reports the dependent feature IDs and leaves the part intact. Hiding a sketch affects only its display and excludes it from unrelated sketch interaction. Layer state and visibility remain distinct from feature inputs.

### Legacy project migration and rollback

Keep accepting unversioned `{drawing_name, sketch, features}`. Validate the stored payload before migrating it in memory. Use the project UUID as the migrated document ID, preserve the sketch's `drawing_id`, revision, geometry, units, record IDs and `edit_state`, and wrap each legacy feature with that sketch's ID in its original order. A legacy empty row becomes an empty part. For a legacy stored sketch missing a drawing ID, derive it deterministically from the project UUID before native validation. Preserve flagged annotations accepted by the existing native schema. Report malformed records without overwriting the row. Preserve the database owner and project revision. A read never rewrites a legacy row.

Use `GET /api/v1/projects/{id}?payload_version=2` as the newer client's capability to read either format. Keep the existing response for legacy rows. A version-2 row requested without that capability returns `409 project_payload_version_conflict` with an update message. The versioned body is the capability on `POST` and `PUT`. Existing v1 writes continue to work on v1 rows. A current-revision v1 `PUT` against a v2 row returns the same format conflict under the existing owner-scoped row lock. Keep `409 project_revision_conflict` for stale revisions. Project lists continue returning summary metadata. This preserves the current CSRF and authorization boundaries and prevents truncation by stale clients.

The new client serializes the complete v2 envelope on explicit save. New empty projects can use the legacy empty envelope until their first save. The existing JSONB table retains the 5 MiB serialized project limit. Legacy project and browser-draft readers remain available. Native part import creates a separate project from the same v2 envelope and keeps the original project and tab draft available. The `{name, sketch}` file remains an individual-sketch exchange format. DXF import adds a sketch and keeps the existing recipes. DXF export projects a single selected sketch through schema-1 exchange. STEP import stays an inspection preview, and STEP export replays the selected native feature result.

Release the dual-reader backend before enabling v2 writes. Keep new authoring gated until save, replay, references and browser regression pass. Turning off authoring can leave the dual reader available for new rows. A pre-STEP-07 backend cannot be relied on to deserialize v2 JSONB, and v2 to v1 is lossy for multiple sketches and metadata. Retain the previous artifact and a verified backup before enablement. Rehearse rollback on a database copy. Prefer rolling back the new UI with the dual-reader backend still available. Recovering from a database backup is a separate, explicit operation that must account for newer saved rows and studies. A v2 project is never automatically downgraded to one sketch.

### Modeling request and replay

Use the existing `/api/v1/solids/model` and `/api/v1/solids/export-step` routes for both versions. Continue accepting the unversioned `{sketch, features, display_id?}` shape and returning the legacy result. A v2 request has `schema_version: 2`, `document_id`, `document_revision`, `units`, `sketches` as schema-1 sketches and `features` as the ordered ownership/recipe records, with optional `display_id`. Reject mixed legacy and canonical shapes. Both versions normalize to one feature replay engine. The existing STEP import contract remains independent.

Replay uses indexes by sketch ID for profiles and entity references. Extrusion, revolution and hole geometry come from the owning sketch. Hole, Boolean and edge finishing find their base and tool results in the earlier part history. Boolean operands are distinct. For operations with only solid operands, the workspace records the base result's sketch lineage as the default owner. The dependency validator resolves global earlier IDs regardless of owner. Use the profile IDs returned by geometry inspection. Validate unsupported references before publication. Retain the display selection contract in which `display_id` selects one feature result and the default is the final recipe.

The v2 result adds `schema_version: 2`, `document_id`, `document_revision` and `source_sketches` as `{drawing_id, revision}` entries in first-use order. Each feature summary adds `sketch_id` beside the existing `parent_ids`, local `entity_ids`, exact properties and display data. The legacy top-level `drawing_id` and `revision` are null in a v2 part result. Consumers distinguish v2 parts from the unversioned STEP import result before using those fields. B-rep properties and STEP remain exact kernel outputs.

Bound a part and its v2 modeling request to 32 sketches, 10,000 aggregate entities and 30 ordered features, retaining the existing per-sketch and per-entity caps. The entity and feature limits preserve the current total work budget. Bound v2 modeling JSON to 5 MiB before dispatch to the worker. Preserve existing process isolation, deadlines, preview limits and STEP file bounds. Existing legacy limits and payloads stay supported.

### Publication, revisions and study sources

Keep one staged edit with explicit source ID, base snapshot and scope. Creating a sketch allocates a staged ID with a unique name and leaves the committed document untouched until Finish or Save Sketch. Undo and redo operate in the staged target. Committing a change advances the document content revision and only the affected native sketches' revisions. Names and visibility change part metadata without changing that sketch's geometry revision. The server's optimistic revision remains independent of both.

Finish validates native geometry and constraints. Geometry edits to a sketch used by a recipe replay the candidate ordered part history before the store publishes it. Compare-and-swap against the committed content snapshot and scope captured at edit start. Keep active-selection metadata outside that commit token. A valid unused sketch can commit without replay. A rejected feature append or invalid regenerated sketch leaves the last valid committed part and display intact. Keep the failed edit open for correction or cancellation. Canonical replay errors carry the existing code/message and identify the feature and sketch when known. Unresolved edge or profile references require explicit correction. Validate asynchronous replies against the submitted request and scope.

**STEP-07.9 refinement.** GD&T editing stages engineering records for one explicit source sketch against its committed revision. Apply publishes only those validated records through `CadDocumentStore` and advances the document and source revisions. The cache key for the derived preview compares document and sketch IDs, exact geometry and profile eligibility, ordered recipes, units and the chosen result. Reuse the last valid preview across routes when its inputs still match in the same scope. Kernel requests and study sources retain and validate full revisions. A cached result reports the revision used when the kernel built it.

Keep calculation and solve endpoints single-sketch. A drawing-based study on a v2 project identifies its `document_id`, `sketch_id` and `sketch_revision` in a `source` object beside the original `input`. The existing project ID in the path and `project_revision` in the request complete the association. Require the submitted sketch to equal the normalized saved sketch at that exact source. Preserve `source` metadata in the study's existing JSONB input alongside the geometry recipe or signed mappings. Keep the previous legacy request path for legacy rows and keep historical study inputs/results readable. Source links target the correct sketch and retain dimension/entity signatures. A change of CAD selection leaves a study's source pinned.

Step 7 supports independent XY sketches and ordered part modeling with one displayed result. XZ/YZ, offset and face attachment, assemblies, arbitrary reordering, topology remapping, full multi-body management and associative cross-sketch tolerance stacks are future geometry-contract work. The existing stack and license audit remain in effect. [Distribution follow-up](docs/compliance/dependency-license-audit.md#release-follow-up)

## ADR-011 — Native sketches in the persistent CAD scene

**Accepted 2026-12-05.** Supersedes the Konva renderer and overlay decisions in ADR-001, ADR-004, ADR-005, ADR-006, ADR-007 and the T360-004/T360-005 presentation. The earlier decisions still govern compatible geometry, annotation and transaction behavior.

T360 displays the model and its sketches in the same persistent Three.js scene at `/cad`. Keep the workspace header, ViewCube, Model Browser, Properties and status bar mounted through mode changes. The viewport owns one renderer, the active camera and pointer dispatch. Work plane selection resolves the native sketch basis. Changing the view leaves the document and editing mode independent. Top looks down on world XY in orthographic projection, and starting or editing a sketch saves the model camera for restoration on exit.

Exact sketch-local coordinates and stable IDs remain in the shared CAD document. A camera ray intersects the assigned plane and the resulting coordinates are expressed in sketch units. Three.js geometry represents display curves, highlights, construction geometry, dimensions, constraints and previews. Projected DOM labels share the same camera. Solid bodies are opaque by default. During sketch editing the user can choose opaque, transparent or hidden solid display. The last valid solid remains available if replay fails.

The first correction supports the world XY work plane and the existing sketch. The Release 1 adapter continues to read and write the current one-sketch server payload. Face attachment and XZ/YZ editing require later changes to the geometry and feature contracts. Finish/Save publish a validated transaction. Cancel and workspace exit discard it. Native modeling uses the existing SciPy solver and the build123d/OpenCASCADE kernel. ezdxf remains the DXF exchange boundary.

The native renderer and interaction shipped before the legacy drawing surface and Konva dependency were retired. The current implementation uses the locked Three.js package. T360 uses the public planar-sketch, normal-to-plane and Finish/Cancel workflows as references for its own interface. [Inventor sketch workflow](https://help.autodesk.com/cloudhelp/2026/ENU/Inventor-Help/files/GUID-E96FB3C4-136B-4551-BF45-F54594543ECB.htm) [Onshape sketch orientation](https://cad.onshape.com/help/Content/View/orient_normal_to_sketch_on_edit.htm)

**CAD-005.1 audit, 2026-12-06.** The active editor is `SketchEditor`, which supplies commands and projected UI to `SolidViewport`. `CadDocumentStore` owns committed geometry. The remaining integration work is to separate native sketch modules from exchange, provide a profile-highlight presentation, consolidate selection ownership, and keep a single contextual ribbon instance mounted. Preserve the schema-1 project and feature contracts while closing those gaps. [Current architecture](ARCHITECTURE.md#5-current-cad-repository-boundaries) [Stage gates](PROJECT_PLAN.md#cad-005-current-implementation-and-stage-gates)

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
