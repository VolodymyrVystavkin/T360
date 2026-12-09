# Engineering Workbench — System Architecture

**Status:** Implemented CAD baseline with proposed extensions

**Updated:** 2026-12-06

**Scope:** Native sketch and solid modeling, DXF and STEP exchange, tolerance analysis, engineering evidence agents, and optional CFD/GPU workflows.

> The CAD implementation follows ADR-011. The engineering agent and simulation sections describe proposals. `PROJECT_PLAN.md` tracks delivery and verification, `AGENTS.md` guides repository work, and `ADR.md` records accepted decisions.

## 1. Goals and non-goals

### Goals

1. Create, edit and measure native sketches beside solids in the CAD viewport at `/cad`.
2. Preserve native sketch geometry, constraints and feature history in versioned project data. Offer DXF as optional 2D interchange.
3. Provide a validated Python tolerance-analysis service with worst-case, RSS, and seeded Monte Carlo calculations.
4. Convert **explicitly selected, validated closed 2D profiles** into parametric 3D solids using build123d/OpenCASCADE; support STEP import/export.
5. Render 3D models with Three.js using tessellated meshes while keeping precise engineering geometry on the backend.
6. Add a source-grounded, approval-aware engineering AI agent layer in Week 5 and a reproducible CFD workflow in Week 6.
7. Ensure traceability, deterministic tests, secure file processing, reproducible builds, and clean-room open-source provenance.

### Non-goals for the initial release

- Full AutoCAD, FreeCAD, or SolidWorks feature parity.
- Guaranteed conversion of arbitrary multi-view DXF/PDF/raster engineering drawings into complete 3D solids.
- Treating dimension annotations as automatically enforceable geometric constraints.
- Browser-side CAD kernel or unrestricted arbitrary Python/CAD code execution.
- Automatically certifying GD&T, PMI, simulation results, or manufacturability.

## 2. Architecture principles

- **Separation of concerns:** Angular owns interaction; FastAPI owns file validation, persistence, and engineering services.
- A CAD document owns exact entities, constraints, revisions and feature recipes. The persistent Three.js scene owns their display, camera and pointer projection.
- **Engineering correctness:** Units, tolerances, revisions, provenance, and assumptions are explicit. Never infer an unspecified dimension as a verified measurement.
- **Interchange vs. native state:** DXF and STEP are interchange formats. Native JSON/database state preserves stable entity IDs, edit commands, feature intent, and revision history.
- **AI as orchestrator:** Agents call deterministic, validated services and must not fabricate geometry, calculations, or sources.
- **Incremental delivery:** Start with a narrow working editor and tolerance engine before adding CAD, agents, CFD, and GPU services.
- **Clean-room development:** Research public functionality and permitted OSS; do not copy protected UI/source or upload confidential CAD without authorization.

## 3. Technology choices

| Layer | Proposed technology | Responsibility | Stage |
|---|---|---|---|
| Frontend | Angular + TypeScript | Routes, forms, application state, project UI | Weeks 1–2 |
| UI | Angular Material | Toolbars, dialogs, property panels, tables | Weeks 1–2 |
| Sketch interaction | Angular + Three.js | Work-plane selection, sketch commands and presentation in the persistent CAD viewport | ADR-011 |
| Backend | FastAPI + Pydantic | Typed REST endpoints, uploads, errors, schemas | Week 1 |
| DXF I/O | ezdxf | Read/write DXF entities, layers, annotations | DXF MVP |
| 2D geometry | NumPy, Shapely where appropriate | Geometric predicates, distances, intersections | Weeks 1–2 |
| Constraints | SciPy + NumPy | Connected geometric solves and rank diagnostics | Implemented |
| Units | Pint | Dimensional analysis and conversion | Week 1 |
| Tolerance analysis | NumPy + SciPy | Worst-case, RSS, Monte Carlo, optimization | Weeks 1–2 |
| Parametric 3D | build123d on OpenCASCADE/OCCT | B-Rep solids, booleans, volumes, STEP I/O | Weeks 3–4 |
| CAD visualization | Three.js | One scene for exact-kernel tessellation, sketch curves, reference geometry and previews | ADR-011 |
| Database | PostgreSQL | User projects, optimistic revision checks and study records | Implemented |
| File storage | Local managed directory initially; object storage later | DXF, STEP, mesh, reports | Progressive |
| Background work | Bounded worker process; Celery + Redis if needed | CAD/CFD jobs, cancellation, resource caps | Weeks 3–6 |
| Agent orchestration | LangGraph | Planning, tool routing, checkpoints, approval | Week 5 |
| Retrieval | LanceDB or Qdrant (decision pending) | Versioned engineering evidence search | Week 5 |
| CFD | OpenFOAM or SU2 (decision pending) | Reproducible numerical simulation | Week 6 |
| GPU experiments | NVIDIA Warp, optional PhysicsNeMo | Measured acceleration or surrogate experiments | Week 7 |
| Deployment | Docker Compose, reverse proxy | Reproducible local development and deployment | Progressive |

Consult the ADRs and package manifests for adopted technologies and the release audit for applicable distribution terms. [Dependency audit](docs/compliance/dependency-license-audit.md)

## 4. Logical architecture

The diagram includes the proposed agent and simulation paths alongside the implemented CAD and engineering services.

```mermaid
flowchart TB
    User[Engineer / reviewer] --> Angular[Angular application]
    subgraph Browser
      Angular --> Document[CAD document and sketch transactions]
      Document --> Viewer[Persistent Three.js CAD viewport]
      Angular --> Chat[Engineering agent UI]
    end
    Angular -->|HTTPS / JSON / files| API[FastAPI API]
    subgraph Python Backend
      API --> DXF[DXF service / ezdxf]
      API --> Sketch[Sketch + constraint service]
      API --> Tol[Tolerance service / Pint + NumPy + SciPy]
      API --> CAD[CAD service / build123d + OCCT]
      API --> Jobs[Bounded job runner]
      API --> Agent[LangGraph agent]
      Agent -->|validated tool calls| Tol
      Agent -->|validated tool calls| CAD
      Agent -->|approved jobs| Jobs
      Agent --> Retrieval[Evidence retrieval]
      Jobs --> CFD[CFD solver / OpenFOAM or SU2]
    end
    API --> DB[(Project and revision database)]
    DXF --> Files[(Managed file storage)]
    CAD --> Files
    Jobs --> Files
    Retrieval --> Vector[(Versioned vector index)]
    CAD -->|tessellated faces and edges| Viewer
```

The CAD document is the source for Sketch, Model, project persistence and analysis. The backend validates native geometry and handles DXF interchange. DXF imports report unsupported semantics.

## 5. Current CAD repository boundaries

| Current files | Responsibility and disposition |
|---|---|
| `frontend/src/app/app.routes.ts`, `workspace-paths.ts`, `workbench.{ts,html}`, `ui/workspace-nav.ts` | **Keep.** The verified workbench has one CAD navigation destination at `/cad`. `/sketch` and `/dxf` open Sketch, while `/3d` and `/3d-model` open Model in the same workspace. The Workbench keys the CAD component to the account and project scope. Changing modes inside that scope keeps the viewport mounted. |
| `frontend/src/app/solid/workspace.{ts,html,scss}`, `workspace-state.ts`, `view-orientations.ts`, `view-cube.ts` | **Keep the workspace and camera behavior. Refactor coordination.** The workspace controller holds Model, Inspect, plane selection, Sketch, feature configuration and feature preview as internal modes. The ViewCube has a Canvas 2D navigation widget. It draws orientation controls independently of the CAD render surface. |
| `frontend/src/app/solid/viewport.ts`, `work-plane-three.ts`, `engineering-references.ts`, `sketch-graphics.ts`, `sketch-previews.ts`, `sketch-annotations.ts` | **Keep and extend.** The viewport owns scene and renderer lifetime, pointer dispatch, a single active camera with the corresponding controls, and scene resource cleanup. Projection changes may replace the camera and reconnect controls. The same scene contains principal-plane picking meshes, a solid and the XY model grid. Committed sketch groups are keyed by drawing ID and use the owning plane and units. In Sketch, ray intersections, drawing previews, control points, snaps, dimensions, labels and the sketch grid follow the active work plane. The Model feature form selects a recognized closed profile by ID. |
| `frontend/src/app/cad-document/{model,store,project-payload,work-plane,release-one}.ts`, `core/workspace-storage.ts`, `cad-draft.service.ts` | **Keep.** The store owns immutable part snapshots and ordered, owned feature recipes. Sketch editing stages a targeted copy with guarded publication. Account and project scope keep drafts separate from scratch. The legacy reader migrates old data in memory. Engineering APIs use one explicitly identified sketch for each request. |
| `frontend/src/app/dxf/{model,drawing-tools,snapping,line-edit,geometry-validation,sketch-workspace,sketch-transactions,sketch-edit-session,sketch-file-storage,annotations,dimension-paths}.ts` | **Migrate the native modules.** These files implement the native model, precision input, tools, snapping, measurement geometry, staged history and native JSON. Their historical directory name does not imply DXF conversion. Move the reusable code behind a native sketch boundary and preserve its types, schema and semantic behavior. |
| `frontend/src/app/dxf/sketch-editor.{ts,html,scss}`, `sketch-ribbon.ts`, `constraint-panel.{ts,html}`, `geometry-api.ts`, `frontend/src/app/ui/cad-ribbon.{ts,html,scss}` | **Refactor.** The deferred and reused `SketchEditor` exposes commands and browser, property, status and viewport templates. It has no drawing canvas. The Model and Sketch panes currently mount separate instances of the same ribbon component. Sketch entity IDs, solid picks and annotation selections also have distinct presentation state. The target is one mounted contextual ribbon and one selection owner operating on typed native references. |
| `frontend/src/app/gdt/{model,presentation,workspace}.ts`, `cad-features.*`, `ui/reports.ts`, `backend/app/{gdt_api,geometry_api,measurements,cad_analysis,tolerance}.py` | **Keep.** Exact native references support tolerance extraction, geometry witnesses, reports and structural GD&T validation. The GD&T workspace edits document records. Its viewport marks are derived by the shared sketch annotation renderer. |
| `frontend/src/app/accounts/{projects,projects-page}.ts`, `backend/app/accounts/projects.py` | **Keep.** New empty project and Create project from current draft are distinct actions. Project saves send a revision token and return a visible save status. Verified user scope and the authenticated project API control reads and writes. |
| `frontend/src/app/solid/model.ts`, `backend/app/{solid_models,solid_kernel,solid_api,constraints,profiles}.py`, `backend/app/dxf/{models,api}.py` | **Keep.** Native sketches feed profile recognition, SciPy constraints and typed feature recipes. The part kernel builds from XY, XZ and YZ sketches. build123d/OpenCASCADE returns exact properties and display tessellation. ezdxf runs at the DXF boundary. The frontend exchange requests are currently issued by the native editor and can move behind a dedicated exchange adapter. |
| Legacy `DxfEditor`, Konva stage, Konva dimension renderer and standalone editor layout | **Retired.** These have no production source or npm manifest and lockfile entries. References in historical ADRs and migration notes describe the earlier implementation. |

The public landing preview and the ViewCube serve different purposes and have separate presentation code. The landing preview uses its own renderer outside the CAD route. Within `/cad`, all editable geometry uses `SolidViewport`.

## 6. Native sketch editing and DXF interoperability

### 6.1 User workflow

1. Select Top to look down on world XY in orthographic projection. Use Start 2D Sketch and select XY, or Edit Sketch to open the existing drawing. The viewport saves the model camera, aligns to XY and displays sketch tools beside the Model Browser and Properties area.
2. Commands edit a staged native document with its own undo history. Finish Sketch validates and commits to the working document. Save Sketch also saves the open project. Cancel Sketch and leaving the CAD workspace discard the staged edit. Returning to Model restores the model camera.
3. Model displays committed sketches alongside solid bodies. Profile inspection enables modeling from recognized closed profiles. The exact kernel replays feature recipes and returns display geometry.
4. Optional DXF import uses FastAPI and ezdxf to normalize supported entities. DXF export derives interchange output from native geometry and reports unsupported semantics.

### 6.2 Initial supported entities

**MVP:** `LINE`, `CIRCLE`, `ARC`, `LWPOLYLINE` (including closed profiles), basic layers, units, and selected `TEXT`/`MTEXT`/`DIMENSION` display as supported by the chosen implementation.

**Later:** blocks/inserts, splines, hatches, leaders, advanced dimension styles, external references, complex transforms, and robust annotation editing. Each entity type must have a documented import/export support level.

### 6.3 Native sketch data model

The schema-2 browser `CadDocument` contains a document ID, name, content revision, stable part units, sketches, an active sketch ID, ordered recipes with source sketch IDs, and parameter metadata. Each sketch entry carries its name, visibility and a native schema-1 `Sketch`. The sketch holds its own `drawing_id`, revision, `edit_state`, plane, units, geometry, layers, constraints, annotations, GD&T and optional DXF import metadata. STEP-08.3 accepts principal XY, XZ and YZ metadata and defaults legacy omissions to XY. Native entity kinds are `line`, `circle`, `arc` and `polyline`. Rectangles and regular polygons use closed polylines. Circles and arcs retain analytic radii and angles. [Document model](frontend/src/app/cad-document/model.ts) [Sketch model](frontend/src/app/dxf/model.ts)

The browser reader migrates schema-1 drafts and folds `finishedSketchIds` into each native sketch's `edit_state`. A read leaves the original draft in storage until the next write. Selection updates the tab draft without advancing the part revision or changing recipe order. Targeted edit sessions publish one sketch using a scope-bound content token. The Model Browser supports selection, editing, names, visibility, duplication and guarded deletion. [Document operations](frontend/src/app/cad-document/store.ts) [Sketch edit session](frontend/src/app/dxf/sketch-edit-session.ts)

Projects saves the complete schema-2 document in a version-2 or version-3 envelope. The existing owner-scoped JSONB row keeps its independent optimistic revision. A `GET` with `payload_version=3` reads all three project formats. The client maps legacy drawings into an in-memory part with the project UUID and preserves native IDs, revisions and ordered recipes. An explicit save serializes that part. Part JSON files use the same envelope and require version 3 for XZ or YZ sketches. DXF import interprets eligible file geometry in local 2D and stages a new sketch on the chosen authoring plane. It checks units against the part before publication. Export writes the selected sketch’s U/V coordinates as file X/Y. The full part envelope carries plane assignment and feature history. [Project payload](frontend/src/app/cad-document/project-payload.ts) [Project API](backend/app/accounts/projects.py) [Versioning decision](ADR.md#compatibility-and-rollback)

### 6.4 Geometry and editor correctness

- Define world-to-screen transforms and keep drawing coordinates independent of zoom/pan.
- Support snapping with tolerance expressed in screen pixels, then convert appropriately to model coordinates.
- Measure using model-space coordinates and explicit units, not pixel lengths.
- Use stable IDs for entity selection, edit commands, and revision comparisons.
- Detect self-intersections and invalid/ambiguous closed profiles before extrusion.
- Validate constraints, residuals, degrees of freedom, and non-convergence; do not claim a sketch is fully constrained based only on dimension labels.
- Preserve unsupported DXF content only if a verified round-trip strategy exists; otherwise report loss before save/export.

### Shared native viewport

The viewport maps pointer positions from CSS pixels to normalized device coordinates. The active camera ray intersects the editing sketch's plane in the rebased scene. Adding the render origin and applying the inverse sketch frame and unit conversion produces local coordinates. Snap tolerances and selection operate against exact entities. A reverse camera projection positions dimension labels and controls. Angular templates provide the precision input and labels. [Viewport](frontend/src/app/solid/viewport.ts) [Work plane](frontend/src/app/cad-document/work-plane.ts)

During Sketch, the viewport routes primary pointer events to the sketch command, reserves pan and zoom, and suspends orbit and solid picking. It keeps committed groups keyed by drawing ID, highlights the selected sketch and substitutes staged geometry for the current edit. One renderer and scene span both modes, even when projection changes replace the active camera. Browser checks exercise this identity. Unit tests cover floating origin, units, pointer ownership, resource cleanup and camera restoration. [ADR-011](ADR.md#adr-011--native-sketches-in-the-persistent-cad-scene) [Viewport tests](frontend/src/app/solid/viewport.spec.ts)

XY, XZ and YZ pass through the origin of a right-handed, Z-up world. The viewport applies the sketch frame and unit to local 2D coordinates, then subtracts the render origin. The sketch camera looks along the negative normal with local V up. Model navigation retains the engineering axes and may use Y-up for presentation. The model ground grid uses XY and the sketch grid follows the active sketch. [Coordinate contract](docs/work-plane-coordinate-system.md)

### 6.5 Implemented annotation subset

See [ADR-001](ADR.md) and the [annotation guide](docs/annotations.md). The original annotation increment used Angular/Konva and FastAPI/ezdxf. The annotation model and validation remain in `frontend/src/app/dxf/` and `backend/app/dxf/`. ADR-011 replaces its rendering method.

The native schema now has separate `entities` and `annotations`, explicit deduplicated `layers`, and persistent `hidden_layers`. Every drawing includes `Geometry` and `ASME Y14.5`. The latter is a dedicated annotation layer, not a claim of ASME certification. Legacy browser sketches receive default empty annotation state during load.

Annotations have stable IDs, a restricted type, geometry references, derived nominal measurements, explicit units, precision, style, placement and collision state, creation mode, optional asymmetric tolerance and separate text override, plus revision metadata. Deterministic TypeScript calculations synchronize values. Geometry deletion removes orphan annotations in the same transaction, and remaining invalid geometry is flagged. Manual positions remain fixed. Geometry and annotations share snapshot undo/redo and participate in native project saves.

Auto Dimension handles circles (diameter), arcs (radius), lines (horizontal, vertical or aligned), closed-profile bounding extents and isolated axis-aligned four-line rectangles. Manual tools add radius, diameter, projected/aligned and two-line angular dimensions. Parallel/coincident/zero-length angular pairs are rejected. Closed polylines are treated as bounding profiles, not assumed rectangles. Dimensions never become geometric constraints.

Annotation lines, leaders, extensions, arrows and labels are presentation objects. Deterministic placement tries increasing offsets and reports approximate label-box collisions. Leaders may still overlap and require manual adjustment. Label and arrow pixel clamps preserve readability without changing model measurements. Layer visibility, manual placement, precision, styles, explicit tolerances and visibly marked overrides are editable.

Python validates measurements independently of client-provided nominal values before DXF export. Existing endpoints exchange real DXF DIMENSION entities with anonymous graphical blocks for linear, aligned, radius, diameter and two-line angular cases. T360 XDATA preserves validated native geometry and annotation links. External dimensions with unambiguous supported references and unit-scale styles are imported. Unsupported or ambiguous definitions and styles receive warnings. Export rejects invalid or orphan annotations and unspecified drawing units. Native GD&T records support datum identifiers, reference frames and feature control frames with structural validation. [CAD workspace guide](docs/cad-workspaces.md#solid-modeling-and-gdt)

## 7. 2D-to-3D CAD workflow

```mermaid
flowchart LR
    Sketch[Editable sketch] --> Select[Select closed profile]
    Select --> Validate[Validate topology / units / constraints]
    Validate --> Parameters[Feature parameters: extrusion / cut / revolve]
    Parameters --> Build[build123d + OCCT]
    Build --> STEP[STEP export]
    Build --> Mesh[Mesh tessellation / GLB]
    Mesh --> Three[Angular Three.js]
```

- Only validated profiles and explicitly chosen operations create solids.
- Geometry inspection recognizes closed straight-edged polylines, isolated four-line rectangles and circles explicitly marked as boundaries. A valid open sketch can be saved. If an edited profile or edge no longer resolves, replay reports the invalid reference and the workspace keeps the last valid solid available for inspection and retry.
- An arbitrary DXF engineering sheet with orthographic views, hidden lines, and annotations is **not** automatically an extrudable profile.
- Store one ordered history of `{sketch_id, recipe}` entries. Replay resolves profiles and entities in the owning sketch and resolves base and tool operands from earlier results across the part.
- Rebuild a proposed sketch edit before publication when it changes a feature source. The display signature uses the document and source sketch IDs, each owner's plane, exact geometry, profile eligibility, ordered recipes, units and displayed feature. Kernel requests and responses still validate the full source revisions. A scope-bound cache holds one validated preview across route changes, so annotation-only revisions can reuse it. The preview retains the revisions of the inputs used for its original computation. A failed rebuild leaves the last valid committed part and solid available for correction or cancellation. [Model request](frontend/src/app/solid/part-model.ts) [Preview cache](frontend/src/app/solid/part-preview.ts) [Exact replay](backend/app/solid_kernel.py)
- A pending Finish belongs to one edit session, one staged snapshot and one committed base. The editor checks those identities before replay and again before publishing. A model or STEP request also captures the current workspace scope, committed content and sketch-session generation. Opening a sketch advances the generation, so a response issued before an edit and its subsequent Cancel cannot replace or export the current model. The displayed feature selection belongs to its document even when two documents use the same feature IDs. [Edit session](frontend/src/app/dxf/sketch-edit-session.ts) [Sketch publication](frontend/src/app/dxf/sketch-editor.ts) [Model and STEP request guards](frontend/src/app/solid/workspace.ts)
- The version-2 part worker recognizes profiles and tests revolution-axis crossings in local 2D. It constructs exact world-space polygon and circular wires using the owner's frame. Positive extrusions follow its normal. Revolutions use both ordered axis endpoints. Through-holes span the signed projections of the base's eight world bounding-box corners. Booleans and edge finishes consume earlier world-space solids. The legacy single-sketch request uses XY. [Exact kernel](backend/app/solid_kernel.py) [Construction contract](docs/work-plane-coordinate-system.md#exact-solid-construction)
- Use OCCT geometry for volume, bounding boxes, validity, distances, and interference; never calculate authoritative engineering clearances from display triangles.
- Record tessellation settings and acknowledge visual approximation.
- STEP preserves precise exchange geometry, but does not necessarily preserve the source application's feature history.
- STEP AP242 PMI/GD&T support must be capability-tested. Reject unsupported semantic interpretations rather than guessing.

## 8. Tolerance-analysis service

### Inputs

- Nominal dimensions, signed direction coefficients, asymmetric plus/minus tolerances, unit, source, and revision.
- Distribution assumptions for statistical methods, optional correlation information where supported, sample count and seed.
- Optional acceptance specification for failure probability.

### Outputs

- Nominal signed stack result.
- Worst-case minimum and maximum using correct sign-aware asymmetric propagation.
- RSS only under explicitly documented assumptions; no confusion with worst-case bounds.
- Seeded Monte Carlo percentiles, distribution summary, and probability of exceeding a specified limit.
- Sensitivity ranking, assumptions, warnings, reproducibility metadata, and calculation trace.

### Mandatory Week 1 reference fixture

| Component | Nominal (mm) | Tolerance (mm) | Sign |
|---|---:|---:|---:|
| Housing | 20.00 | ±0.12 | +1 |
| Shaft | 10.00 | ±0.05 | −1 |
| Spacer | 9.80 | ±0.08 | −1 |

Expected nominal: **+0.20 mm**.  
Expected worst-case interval: **[−0.05, +0.45] mm**.  
Expected RSS **3σ half-width ≈ 0.153 mm**, **only** if the stated ± component tolerances each represent independent centered Gaussian 3σ intervals.  
Monte Carlo: **100,000 samples with fixed seed** for the assignment's reference verification. Negative clearance denotes interference.

Engineering tests must independently verify at least three fixtures, including asymmetric tolerances, negative coefficients, and incompatible units.

## 9. Implemented CAD and engineering API

The workbench uses native JSON for sketch validation, geometry inspection, constraints, model replay, project saves and tolerance analysis. The engineering API requires a verified browser session. FastAPI describes these routes and their request models in its OpenAPI schema.

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/v1/drawings/validate-native` | Validate a schema-1 sketch |
| `POST` | `/api/v1/drawings/import-dxf`, `/api/v1/drawings/export-dxf` | Optional DXF exchange with normalized geometry and import warnings |
| `POST` | `/api/v1/geometry/inspect`, `/api/v1/geometry/measure`, `/api/v1/geometry/study` | Recognize profiles, measure exact references and evaluate a 2D study |
| `POST` | `/api/v1/sketches/solve` | Solve or check the proposed native constraints |
| `POST` | `/api/v1/solids/model` | Replay legacy or v2 recipes and return exact properties, source revisions and display geometry |
| `POST` | `/api/v1/solids/import-step`, `/api/v1/solids/export-step` | View STEP solids or export the exact model rebuilt from recipes |
| `GET`, `PUT` | `/api/v1/projects/{project_id}` | Use `payload_version=3` to read legacy, v2 and v3 projects. Under the owner-scoped row lock, writes check the revision, require an envelope at least as recent as the saved one and preserve the plane of existing sketch IDs. |
| `POST` | `/api/v1/projects/{project_id}/studies` | Save exact source sketch references and immutable result snapshots |
| `POST` | `/api/v1/annotations/validate` | Validate linked GD&T records |
| `POST` | `/api/tolerance/analyze` | Scalar worst-case, RSS and Monte Carlo |
| `POST` | `/api/v1/analysis/import-drawing`, `/api/v1/analysis/calculate` | Extract and calculate a source-linked tolerance stack |

## 10. AI agent architecture (Week 5)

`backend/app/agents/` contains application AI code. Root `AGENTS.md` is **Codex/developer instruction documentation**, not runtime agent implementation.

Agent workflow:

1. Retrieve versioned evidence with source IDs, hashes, and citations.
2. Parse user intent and required engineering parameters.
3. Validate units, revisions, authorization, and tool inputs.
4. Route to allowlisted deterministic tolerance/CAD/CFD services.
5. Pause for human approval when ambiguity, cost, risk, or unsupported claims require it.
6. Verify outputs against tool results and report assumptions and uncertainties.
7. Store replayable trace, source references, tool versions, approval record, and result.

Agent safeguards:

- Never execute untrusted arbitrary Python, shell, or CAD scripts from model output.
- Never fabricate a numerical engineering result, STEP feature, source, or simulation outcome.
- Abstain when PMI/GD&T semantics, dimensions, units, or source revisions cannot be verified.
- Use least-privilege access to project files and isolate confidential drawings.
- Evaluate retrieval, abstention, latency, tool failures, and at least five replayable traces.
- Keep agent outputs advisory; engineering signoff remains a human responsibility.

## 11. CFD and GPU (Weeks 6–7)

CFD runs through a restricted, asynchronous worker, not the HTTP request thread. The runner uses fixed solver images, parameter allowlists, resource/time limits, and structured output artifacts. Store mesh, boundary conditions, solver version, convergence logs, plots, and numerical validation. Compare a laminar channel case with the analytical Poiseuille profile and perform a mesh-refinement study. A refined-profile target below 5% error is conditional on documented discretization, entrance conditions, and validation setup.

GPU experiments (e.g. NVIDIA Warp) compare numerical agreement and measured runtime against a CPU baseline, including warm-up and transfer overhead. If hardware or dependencies are unavailable, record a transparent no-go or fallback; do not invent speedups.

## 12. Persistence and revision model

An authenticated account's scratch and project working documents live in tab memory. Account changes clear those drafts. `CadDocumentStore` owns the committed working part and the CAD workspace owns `SketchEditSession`. Finish publishes validated sketch geometry. Camera, commands, pending previews and selections are presentation state. Save Project sends the entire part to PostgreSQL with an optimistic revision token. A `409` leaves the working document available for copying or reloading. [Workspace storage](frontend/src/app/core/workspace-storage.ts) [Project persistence](backend/app/accounts/projects.py)

`AnnotationWorkspace` owns a separate, transient operation over the selected sketch's engineering records. It captures the sketch and the account/project content snapshot, stages only backend-validated records and uses the store's targeted edit to publish them. Apply advances the relevant document and sketch revisions while retaining geometry and sketch lifecycle. Cancel and leaving the route discard the staged records. Historical study inputs and results retain their saved source versions. A live engineering reference checks against the current sketch revision. [GD&T workspace](frontend/src/app/gdt/workspace.ts) [Annotation validator](backend/app/gdt_api.py)

DXF files, normalized sketches, temporary model tessellation and optional STEP artifacts have separate lifecycles. The server currently stores the latest native project payload and its revision, with separately saved engineering studies. Append-only CAD history, simulation artifacts and agent checkpoints remain proposed.

The version-3 project envelope protects non-XY data in the existing JSONB column. A lower-version save against a v3 row returns a format conflict even with the current project revision. Keep the compatible backend in service during frontend rollback. [Compatibility decision](ADR.md#compatibility-and-rollback) [Project rollout](docs/accounts.md#project-compatibility-and-rollback)

## 13. Security and reliability

The frontend image serves one Angular build. Nginx revalidates the SPA entry document, caches successful hashed bundles as immutable and serves missing modules as `404` with `Cache-Control: no-store`. The router and deferred workspaces offer user-initiated reload recovery with a draft-loss notice in the workbench. A tab that still references a bundle removed by a release can recover by loading the current entry document. The checked-in Actions workflow builds the images. Deployment at an external host is outside that workflow. [Frontend image](frontend/Dockerfile) [Nginx rules](frontend/nginx.conf) [CI workflow](.github/workflows/blank.yml)

- Validate content and file signatures where possible; never trust filename extensions alone.
- Restrict DXF/STEP size, parsing time, entity count, nesting, and memory; sandbox potentially expensive import operations.
- Prevent path traversal, unsafe external references, archive extraction issues, and unrestricted outbound access.
- Enforce authentication/authorization before production or multi-user deployment.
- Set explicit CORS origins; apply rate limits, quotas, and audit logging.
- Never include secrets in Git, logs, generated CAD artifacts, or AI prompts.
- Do not send customer CAD/drawings to third-party AI without explicit authorization.
- Separate generated code from execution: use vetted operations/parameters and sandbox any approved code execution.
- Protect long-running CAD/CFD tasks with timeouts, cancellation, retries only when safe, and resource limits.
- Treat imported drawing dimensions as annotations until independently validated against actual geometry and units.

## 14. Testing and acceptance

### Unit tests

- DXF entity conversion, units, layers, coordinates, and supported/unsupported cases.
- World/screen coordinate transforms, snapping, selection, undo/redo, revision conflicts.
- Geometry validation: open/closed loops, self-intersections, invalid arcs, non-finite coordinates.
- Tolerance calculations, sign reversal, asymmetry, unit incompatibility, seeded Monte Carlo.
- CAD solid validity, volume, bounding box, STEP round-trip, topology-change handling.

### Integration tests

- Import DXF → edit sketch → save revision → export DXF → re-import and compare supported geometry.
- Create closed profile → generate CAD → export STEP → re-import and compare geometric invariants.
- API validation and clear failure behavior for malformed, unsupported, or excessive files.
- Agent tool-call schema checks, human approval, citation grounding, and recovery.
- CFD mesh/BC audit and independent analytical comparison.

### Week 1 gate

- Working standalone 1D tolerance API and compact interactive calculator.
- At least **30 meaningful tests** and **three independently verified calculation fixtures**.
- Reproducible setup, CI, architecture/assumption documentation, and an **eight-minute demo**.

The native CAD and DXF exchange checks supplement the tolerance-analysis gate. [CAD-005 verification](PROJECT_PLAN.md#cad-005-current-implementation-and-stage-gates)

## 15. Delivery roadmap

| Period | Primary deliverable | Architecture emphasis |
|---|---|---|
| Week 1 | Validated 1D tolerance calculator and API | Schemas, Pint, pytest, CI, documentation |
| Week 2 | 2D constraints, mechanisms, sensitivity and optimization | SciPy/SymPy; optional initial DXF viewer/editor spike |
| Week 3 | Parametric bracket/spacer/shaft, STEP import/export | build123d, OCCT, 3D viewer |
| Week 4 | Feature binding, revision comparisons, GD&T capability matrix | Traceability, geometry tests, abstention |
| Week 5 | Versioned retrieval + LangGraph engineering agent | Agent tools, approval, evidence and replay |
| Week 6 | Reproducible CFD service | Worker isolation, analytical validation |
| Week 7 | GPU/physics-AI experiment | Measured accuracy, runtime, fallback |
| Week 8 | Integrated demos, adverse tests, deployment review | Reliability, security, final assessment |

Native CAD and DXF exchange use the independent [CAD delivery stages](PROJECT_PLAN.md#cad-005-current-implementation-and-stage-gates).

## 16. Architecture decisions to record

Suggested ADR topics (all **proposed** until accepted):

1. Angular + FastAPI as application boundaries.
2. Three.js for native sketch and solid presentation in one scene. [ADR-011](ADR.md#adr-011--native-sketches-in-the-persistent-cad-scene)
3. ezdxf for DXF import/export and internal JSON as editable native state.
4. Pint for mandatory engineering unit validation.
5. build123d/OCCT for server-side B-Rep geometry and STEP processing.
6. Build solid geometry on the server and use the resulting tessellation for display.
7. PostgreSQL and managed file storage when persistent projects are required.
8. LangGraph as a bounded orchestration layer, separate from deterministic services.
9. OpenFOAM vs SU2 and LanceDB vs Qdrant selection based on measured requirements.

Each ADR should state context, alternatives, decision, trade-offs, status, and verification criteria. Do not record an unmade decision as accepted.

## 17. External technical references

- Angular: https://angular.dev/
- Angular Material: https://material.angular.dev/
- DXF viewer reference: https://github.com/vagran/dxf-viewer
- ezdxf: https://ezdxf.readthedocs.io/
- FastAPI: https://fastapi.tiangolo.com/
- Pydantic: https://docs.pydantic.dev/latest/
- Pint: https://pint.readthedocs.io/
- SymPy: https://docs.sympy.org/latest/
- SciPy: https://docs.scipy.org/doc/scipy/
- NumPy: https://numpy.org/doc/stable/
- build123d: https://build123d.readthedocs.io/
- OpenCASCADE: https://dev.opencascade.org/
- Three.js: https://threejs.org/docs/
- LangGraph: https://docs.langchain.com/oss/python/langgraph/overview
- OpenFOAM: https://www.openfoam.com/documentation/tutorial-guide
- SU2: https://github.com/su2code/SU2
- NVIDIA Warp: https://github.com/NVIDIA/warp

## 18. Definition of architectural readiness

The architecture is ready for implementation when:

- The project plan, `AGENTS.md`, and accepted ADRs do not contradict this document.
- Week 1 acceptance criteria and engineering verification methods are explicit.
- The supported DXF entity list, native sketch schema, and import/export loss policy are agreed.
- API schemas, file-size limits, coordinate conventions, and unit conventions are documented.
- Browser rendering and authoritative geometry/calculation responsibilities are unambiguous.
- Licensing, provenance, data privacy, and execution boundaries are reviewed.

The native migration status and current evidence are recorded in the [CAD-005 stage gates](PROJECT_PLAN.md#cad-005-current-implementation-and-stage-gates).

## Historical CAD-to-tolerance bridge (2026-11-10)

The existing editor and tolerance page are connected by `CadDraftService` and the additive `CadFeatures` section. The native `Sketch` now carries a drawing ID and captured revision; legacy browser sketches receive defaults. The shared service snapshots unsaved geometry/annotations, persists the working sketch and engineering draft in browser localStorage, and provides source selections when returning to the editor. This is local persistence, not the proposed server project/revision archive.

`backend/app/cad_analysis.py` independently extracts normalized measured features from the existing Pydantic sketch. The stateless `/api/v1/analysis/import-drawing` and `/api/v1/analysis/calculate` endpoints validate source signatures, revisions, review, engineering relationships and Pint length conversion. Draft reads/edits use browser persistence. No duplicate geometry or calculation engine was introduced: the original engine moved into `backend/app/tolerance.py`, with additive asymmetric bounds and worst-case-only support; the existing endpoint retains its symmetric defaults.

Supported sources include XY LINE/CIRCLE/ARC, straight LWPOLYLINE/2D POLYLINE, bounded transformed INSERT geometry and the existing supported linked DIMENSION subset. Geometry, explicit dimensions, explicit tolerances, text overrides and reviewed user specifications remain separate. Missing tolerances never default to zero. Stale/changed sources require refresh/review; unchanged feature meaning permits preservation of user tolerances. Result traces identify the exact drawing snapshot. See [workflow, API, units, revision behavior and limitations](docs/cad-tolerance-workflow.md) and ADR-002.


The subsequent automatic relationship workflow (ADR-003) generates the signed formula from current selected rows and coefficients. Calculation with no selection selects available valid features with explicit tolerance bounds. Routine formula/specification approval gates are removed from this UI at the user's request; changed-source/override review and engineering validation remain. Server automatic mode constructs the relationship from validated terms; legacy manual API mode retains its prior contract.

## Historical presentation system (2026-11-10)

The Angular shell now uses `WorkbenchHeader`, a workspace navigation rail and real browser-local Dashboard/Settings pages. Existing `#dxf`/`#tolerance` navigation remains valid. `design-tokens.scss` centralizes semantic colors, typography, contrast-aware control/feedback states, spacing and motion. Shared SVG icons, empty/loading/error states and scoped control primitives complement the existing Angular Material controls. UI preferences are isolated from native drawing/draft storage.

The existing CAD editor remains authoritative for geometry. Collapsible panels, entity exploration, hover cues, view-only zoom buttons and save-status display are presentation additions. A CSS-to-Konva adapter supplies rendering colors without changing native entity/annotation serialization. Existing tolerance services and FastAPI contracts are unchanged. See [UI design system and limitations](docs/ui-design-system.md).

## Historical precision drawing increment (2026-11-11)

The existing Konva renderer now has a non-listening interaction layer for live
line/rectangle/circle previews and snap indicators. Pure TypeScript candidate
calculations capture visible endpoints, midpoints, centers, quadrants, nearest
points and optional one-unit grid points using a screen-pixel tolerance converted
to model units. Optional orthogonal line placement preserves fractional coordinates.
These aids introduce no implicit constraints or schema/API changes. The audited
[capability inventory and staged parametric plan](docs/parametric-sketch-plan.md)
separate implemented interaction from the pending constraint solver, discriminated
geometry schema, advanced drawing/editing and validation work. See ADR-005.

## Historical polyline and arc increment (2026-11-11)

The editor now maintains transient multi-point drafts and commits a complete
polyline or arc as one undoable entity. Pure geometry/input helpers support seven
arc methods, numeric coordinate input and local vertex validation. Polyline
segment records reference consecutive vertex indices and are validated by Python;
legacy data receives defaults. Entity revisions and IDs survive native snapshots
and supported DXF round trips. Sketch units remain authoritative. Existing Konva
previews, reference annotations, selection/property editing and tolerance services
are reused. See ADR-006 and the [tool guide](docs/polyline-arc-tools.md).
