# PROJECT_PLAN — AI Engineering Readiness: 8-Week Developer Challenge

> Source: supplied **Engineering_AI_RnD_8_Week_Developer_Challenge.html** and **Developer_Assignment_8_Weeks (1)(1).html** (November 2026). This document reorganizes the assignment for VS Code/Codex. It is a plan, not evidence of completed work.

## Project mandate

Build independent, clean-room engineering research prototypes: (A) tolerance and mechanism workbench (Weeks 1–4), (B) open-source CAD core (Weeks 3–5), (C) CFD and NVIDIA physics-AI experiment (Weeks 6–8), plus (D) evidence-grounded engineering agent orchestration (Weeks 5–8).

**Duration:** 8 weeks / 48 workdays / 6 days per week / 360–400 focused hours. **Passing:** at least 80/100 AND mandatory safety, mathematics, and traceability gates.

**Daily rhythm:** 60–90 min structured learning; 4–6 h implementation; 60–90 min evaluation/debugging; 30 min engineering log and commits. Every sixth day is a mentor review and quality gate.

## Engineering and development rules

- Implement clean-room features from public descriptions only. Do not copy proprietary code, assets, screens or restricted executables.
- Never expose proprietary customer CAD or drawings to external AI without written authorization. Respect licenses and dataset permissions.
- Treat numerical solvers and independently verified tests—not LLM prose—as the source of engineering calculations. No unvalidated simulation or GD&T claims.
- Use typed schemas, explicit units, source provenance, revision identifiers, and reproducible random seeds. Reject unsupported/ambiguous inputs.
- Keep four modules logically separated; do not rewrite existing commercial/internal applications.
- AI coding tools may assist, but record prompts, bugs, fixes and independent verification in daily logs.
- Preserve existing working features and tests when implementing subsequent weeks. Do not claim a milestone complete until its evidence is verified.

## Project charters

### A — Tolerance + mechanism workbench (mandatory, Weeks 1–4)

- Dimension models: nominal, asymmetric ± tolerances, distributions, sign conventions, revisions.
- Worst-case, RSS and seeded Monte Carlo with percentiles, probability and explicit assumptions.
- 2D pin-slot/linkage, angles, kinematics and motion envelope.
- Sensitivity, scenario comparison, toy tolerance-cost optimization.
- Interactive plots and machine-readable reports with evidence/limitations.

### B — Parametric CAD geometry core (mandatory, Weeks 3–5)

- Three parametric solids via build123d or CadQuery on OCCT.
- STEP import/export, shape validity, volume, bounding box, face types.
- Simple assembly transforms, nominal clearance and interference.
- Feature-to-dimension/revision binding; viewer and sandboxed generated CAD code.
- Stretch only: supported STEP AP242 semantic PMI, with honest unsupported-feature reporting.

### C — CFD + NVIDIA physics AI (advanced, Weeks 6–8)

- OpenFOAM or SU2 canonical laminar channel/cavity case.
- Automated setup, mesh checks, solver, plots and reference validation.
- NVIDIA Warp GPU kernel vs NumPy CPU reference with fair benchmark.
- Optional PhysicsNeMo-CFD compatible surrogate; fallback documented if infeasible.

### D — Evidence-grounded agent (cross-cutting, Weeks 5–8)

- LanceDB or Qdrant indexed sources with IDs, versions, snippets and hashes.
- LangGraph retrieval, planning, deterministic tool calls, verification, approval, checkpoints.
- Compare specialist multi-agent approach with simpler baseline.
- Abstain for missing PMI, unreadable documents, unsupported formulas or unit conflicts.
- Measure citations, correctness, latency, costs, recovery and leakage.

## Canonical acceptance fixtures

### Signed 1D tolerance stack

| Contributor | Nominal (mm) | Symmetric tolerance (mm) | Coefficient |
|---|---:|---:|---:|
| Housing | 20.00 | ±0.12 | +1 |
| Shaft | 10.00 | ±0.05 | −1 |
| Spacer | 9.80 | ±0.08 | −1 |

- Formula: `clearance = housing - shaft - spacer`.
- Expected nominal clearance: **0.20 mm**.
- Expected worst-case clearance: **−0.05 to +0.45 mm**.
- RSS 3σ half-width: **approximately 0.153 mm**, ONLY if independent, centered normal input deviations with each ± tolerance equal to 3σ.
- Monte Carlo acceptance fixture: **100,000 seeded samples**, with distribution, clipping, percentiles and failure probability explained.
- Negative clearance represents interference in this simplified axial model. RSS is not worst-case.

### CFD reference

- Fully developed planar Poiseuille profile: `u(y) = 6 * Umean * (y/H) * (1 - y/H)`.
- Target: **<5% maximum velocity-profile error** on an adequately refined, physically valid case; demonstrate mesh convergence and discuss entrance/boundary effects.

### STEP / PMI reference

- Use public NIST STEP/AP242 reference cases. A STEP file may lack semantic PMI; distinguish measured geometry from encoded GD&T. Never fabricate missing annotations.

## 48-day implementation roadmap

### Week 01 — AI-native coding + the first tolerance solver

Build the mathematical foundation. Reproduce a publicly documented tolerance-analysis workflow without copying proprietary code.

#### Day 01: Software archaeology and clean-room planning

- **Study / implement:** Research public Enventive feature descriptions; inspect 3 OSS engineering repos; create clean-room feature matrix and license ledger.
- **Evidence to submit:** Repo, architecture diagram, 12 prioritized user stories, provenance register.
- **Status:** Not verified

#### Day 02: AI-first development discipline

- **Study / implement:** Set up Python/uv, Git, tests, CI; use an AI code assistant for implementation and code review; document prompts and fixes.
- **Evidence to submit:** Reproducible dev container, coding-agent rules, failing-to-passing tests.
- **Status:** Not verified

#### Day 03: Engineering units and schemas

- **Study / implement:** Build typed models for nominal, tolerance plus/minus, units, revision, direction and source; add Pint.
- **Evidence to submit:** Validated CSV/JSON input with dimensional-analysis guardrails.
- **Status:** Not verified

#### Day 04: Worst-case stack engine

- **Study / implement:** Implement signed 1D chain calculation, asymmetric tolerance bounds, min/max, sign reversal, invalid cases.
- **Evidence to submit:** Independent spreadsheet/calculator comparison for 3 fixtures.
- **Status:** Not verified

#### Day 05: RSS and Monte Carlo

- **Study / implement:** Implement independent Gaussian RSS and Monte Carlo with seed, distributions, clipping and percentile results; explain assumptions.
- **Evidence to submit:** Test reproducibility, empirical-versus-analytic comparison, failure probability estimate.
- **Status:** Not verified

#### Day 06: Week-one engineering demo

- **Study / implement:** Expose solver as FastAPI + compact UI; add Docker, CI, readme, unit tests and architecture review.
- **Evidence to submit:** Live 8-minute demonstration; 30 meaningful tests; one AI-generated bug root-cause analysis.
- **Status:** Not verified

**Week 1 acceptance gate:** A tested standalone 1D tolerance-analysis API and basic interactive calculator; minimum 30 tests, 3 independently verified cases.

### Week 02 — 2D variation + mechanism behavior

Go beyond Excel-style 1D stacks: 2D parameter equations, constraints, sensitivity and an elementary moving mechanism.

#### Day 07: Constraint models and solvers

- **Study / implement:** Use SymPy + SciPy root/least_squares; represent point, line, angle and distance constraints; define under/over constraints.
- **Evidence to submit:** Solve 3 simple sketch mechanisms; handle non-convergence.
- **Status:** Not verified

#### Day 08: 2D geometric variation

- **Study / implement:** Model a pin-in-slot or two-link geometry with X/Y offsets, angles and clearance; solve across varied dimensions.
- **Evidence to submit:** Visualize 2D fit and show counterexample where 1D approximation fails.
- **Status:** Not verified

#### Day 09: Mechanism motion

- **Study / implement:** Build a crank-slider or four-bar mini simulation, motion limits and output gap across angle.
- **Evidence to submit:** Animated mechanism plus 20 numeric points and labeled assumptions.
- **Status:** Not verified

#### Day 10: Sensitivity and contribution

- **Study / implement:** Finite-difference or automatic derivative sensitivity, ranked contributors, tolerance budget; compare analytic and numeric.
- **Evidence to submit:** Sensitivity bar chart, perturbation tests, ranked table.
- **Status:** Not verified

#### Day 11: Optimization and economics

- **Study / implement:** Use SciPy optimize for a toy tradeoff of tolerances vs synthetic manufacturing cost and failure constraints.
- **Evidence to submit:** Before/after comparison; feasibility and cost-sensitivity note.
- **Status:** Not verified

#### Day 12: Competitor benchmark challenge

- **Study / implement:** Demo clean-room implementation against a public feature checklist: 1D, 2D, what-if, RSS, Monte Carlo, sensitivity, reports.
- **Evidence to submit:** 3-minute feature video, 2 unsupported features identified honestly, 45+ tests.
- **Status:** Not verified

**Week 2 acceptance gate:** Independent 2D geometry/variation solver; 1D regression maintained; show one optimized tolerance allocation with explicit assumptions.

### Week 03 — A free parametric CAD kernel from source

Build a mechanical CAD micro-application with build123d/CadQuery over OpenCASCADE, not merely an imported model viewer.

#### Day 13: CAD kernel architecture

- **Study / implement:** Read OCCT, FreeCAD and build123d/CadQuery docs; compare B-Rep vs mesh, STEP vs STL, topology naming and licenses.
- **Evidence to submit:** One-page build-vs-reuse architecture; license-compliance ledger.
- **Status:** Not verified

#### Day 14: Parametric solid modeling

- **Study / implement:** Use Python to generate bracket, spacer and shaft; extrusions, bores, fillets, parameter changes.
- **Evidence to submit:** Versioned CAD-as-code scripts; 3 STEP outputs.
- **Status:** Not verified

#### Day 15: STEP import and interrogate

- **Study / implement:** Import STEP solids, detect units, solids, surfaces, B-Rep topology, volume, bounding box and shape validity.
- **Evidence to submit:** Geometry inspection API with 10 fixture checks.
- **Status:** Not verified

#### Day 16: Topology selection and measurement

- **Study / implement:** Select planar/cylindrical faces with robust geometric predicates; compute plane distances, centerlines and clearances.
- **Evidence to submit:** Face/axis visualization; topological naming failure log.
- **Status:** Not verified

#### Day 17: Assemblies and transforms

- **Study / implement:** Create 3-part simple assembly with transforms, mating positions and basic interference checks; note limitations.
- **Evidence to submit:** Interactive assembly with parts tree, measurements and transformations.
- **Status:** Not verified

#### Day 18: CAD core gate demo

- **Study / implement:** Package as tiny web service + visual viewer; allow edit parameters and regenerate STEP.
- **Evidence to submit:** Cold regeneration from JSON, compare output shape properties.
- **Status:** Not verified

**Week 3 acceptance gate:** Generate three parametric parts, export/import STEP, calculate bounding box and volume; automated CAD regression tests.

**Viewport foundation, Step 1.** Implemented the world XY grid with adaptive millimeter spacing, world axes and origin, and the camera-synchronized XYZ indicator. The existing Three.js viewport, orbit controls, and ViewCube work in an empty scene. This milestone covers viewport references and navigation. [Viewport controls and coordinate conventions](docs/cad-workspaces.md#solid-modeling-and-gdt)

**CAD workspace layout, Step 2.** Added the Model, Inspect, View, and Tools ribbon tabs, the Model Browser, the Properties panel, and a workspace status bar. The viewport fills the remaining desktop space. The ribbon uses the existing Sketch commands, solid operations, and camera controls. [3D workspace guide](docs/cad-workspaces.md#solid-modeling-and-gdt)

### Week 04 — Geometry, GD&T and engineering evidence

Connect nominal CAD geometry to engineering design intent, limitations of GD&T interpretation and revision tracking.

#### Day 19: Datum frames and GD&T fundamentals

- **Study / implement:** Learn datums, feature controls, position vs size tolerances, MMC/LMC conceptually; use NIST public AP242 PMI cases.
- **Evidence to submit:** Illustrated engineering glossary; 12 evaluated sample questions.
- **Status:** Not verified

#### Day 20: Semantic PMI vs decorative annotation

- **Study / implement:** Investigate STEP AP242 semantic PMI; demonstrate supported and unsupported file contents without fabricating annotations.
- **Evidence to submit:** PMI capability matrix and failure/abstention tests.
- **Status:** Not verified

#### Day 21: Feature-to-dimension binding

- **Study / implement:** Associate holes/faces/axes with user-authored dimension/tolerance definitions plus revision IDs.
- **Evidence to submit:** Machine-readable feature graph with source links.
- **Status:** Not verified

#### Day 22: Assembly clearance experiment

- **Study / implement:** Perturb placement/size assumptions and analyze 3D nominal interference with OCCT; compare to signed 1D clearance.
- **Evidence to submit:** Three geometry-tolerance comparisons with explicit assumptions.
- **Status:** Not verified

#### Day 23: Revision and topology robustness

- **Study / implement:** Edit source CAD; distinguish changed shape topology from stable design intent; use persistent feature IDs when feasible.
- **Evidence to submit:** Rev A/B diff demonstrating at least 1 failed naive face mapping.
- **Status:** Not verified

#### Day 24: Week-four challenge

- **Study / implement:** Given unseen STEP and requirements, produce model report; reject unsupported full GD&T claims; review with mechanical mentor.
- **Evidence to submit:** Demo, STEP outputs, geometry test results and assumptions register.
- **Status:** Not verified

**Week 4 acceptance gate:** The CAD workbench can bind a controlled tolerance to a named feature, check 3 synthetic assembly clearances and report traceable calculations.

### Week 05 — Vector databases + LangGraph engineering agents

Add an evidence-seeking agent layer over the independent solvers, using LLMs for interpretation, never as the numeric authority.

#### Day 25: Embedding pipeline and metadata

- **Study / implement:** Index public docs, synthetic test cases, software manuals and project decision logs in LanceDB or Qdrant.
- **Evidence to submit:** Corpus 20+ files, chunk metadata, IDs, versions and source hashes.
- **Status:** Not verified

#### Day 26: Hybrid search evaluation

- **Study / implement:** Implement dense, lexical and hybrid retrieval with filters; create 30 labeled questions and 10 not-answerable cases.
- **Evidence to submit:** Recall@3 and abstention report; error taxonomy.
- **Status:** Not verified

#### Day 27: Tool interfaces and MCP

- **Study / implement:** Expose /calculate-stack, /inspect-step, /run-cfd with explicit schemas, validation, timeouts and allowlists; optionally MCP.
- **Evidence to submit:** Documented tool schemas with untrusted-input tests.
- **Status:** Not verified

#### Day 28: LangGraph state machine

- **Study / implement:** Build graph nodes: retrieve, plan, calculate, validate, human-approve and report; persist state/checkpoints.
- **Evidence to submit:** Reproducible paused/resumed runs and state diagram.
- **Status:** Not verified

#### Day 29: Specialist multi-agent experiment

- **Study / implement:** Compare single graph against planner, CAD analyst, tolerance analyst and verifier; prevent agents inventing geometry.
- **Evidence to submit:** Latency/cost/accuracy comparison, 5 deliberately bad requests.
- **Status:** Not verified

#### Day 30: Agent gate review

- **Study / implement:** Agent answers sourced questions, discloses unknowns, executes approved functions, flags engineering limitations.
- **Evidence to submit:** 5 end-to-end traces, 3 tool-error recoveries, no unsourced numeric answers.
- **Status:** Not verified

**Week 5 acceptance gate:** An agent retrieves versioned source evidence, invokes two deterministic calculation tools, and asks approval when evidence is ambiguous.

### Week 06 — Open-source CFD fundamentals

Build an automated CFD experiment on a narrow, checkable flow problem. Physics validation takes priority over impressive animations.

#### Day 31: CFD physics for developers

- **Study / implement:** Study continuity, Navier-Stokes concepts, Reynolds number, laminar/turbulent flow and dimensional analysis.
- **Evidence to submit:** 1-page physics assumptions and 15-question quiz.
- **Status:** Not verified

#### Day 32: Select solver and canonical problem

- **Study / implement:** Install OpenFOAM or SU2; choose laminar channel / lid-driven cavity tutorial; record solver/version/container.
- **Evidence to submit:** Baseline case runs and produces velocity/pressure outputs.
- **Status:** Not verified

#### Day 33: Mesh and boundary conditions

- **Study / implement:** Change geometry/grid density, inlets/outlets and time/solver controls under version control.
- **Evidence to submit:** 3 mesh resolutions; boundary-condition sanity checks.
- **Status:** Not verified

#### Day 34: Reference-validation experiment

- **Study / implement:** For plane Poiseuille use u(y)=6 Umean (y/H)(1-y/H); compare profile, flow conservation and pressure drop.
- **Evidence to submit:** Target <5% max profile error on refined mesh, justify exceptions.
- **Status:** Not verified

#### Day 35: Automated runner + visualization

- **Study / implement:** Build constrained job runner with resource caps, log parser, progress status and VTK/ParaView export.
- **Evidence to submit:** CSV/plot/report comparing 3 cases; failed-run handling.
- **Status:** Not verified

#### Day 36: CFD reproducibility gate

- **Study / implement:** Demonstrate cold run, convergence evidence, mesh sensitivity and interpretation without letting an LLM assert physics.
- **Evidence to submit:** A validated baseline and reproducibility report.
- **Status:** Not verified

**Week 6 acceptance gate:** Reproducible CFD case with mesh check, boundary-condition audit and quantitative comparison against an analytical or reference solution.

### Week 07 — NVIDIA GPU + physics AI evaluation

Use NVIDIA tooling where it adds measurable value, and learn when a CPU numerical solver is the right choice.

#### Day 37: GPU compute landscape

- **Study / implement:** Review CUDA, PyTorch, NVIDIA Warp, PhysicsNeMo and PhysicsNeMo CFD; verify drivers/GPU memory/install.
- **Evidence to submit:** Dependency-locked environment and feasibility decision log.
- **Status:** Not verified

#### Day 38: NVIDIA Warp kernel

- **Study / implement:** Write vectorized geometry, Monte Carlo or simple particle-update kernel and CPU NumPy reference.
- **Evidence to submit:** Output agreement tests and 3-size performance benchmark.
- **Status:** Not verified

#### Day 39: PhysicsNeMo model discovery

- **Study / implement:** Study PhysicsNeMo models/recipes, mesh representations, model cards, dataset requirements and restrictions.
- **Evidence to submit:** Choose either small supported surrogate evaluation or an explicit no-go.
- **Status:** Not verified

#### Day 40: Surrogate evaluation / fallback

- **Study / implement:** If feasible, reproduce PhysicsNeMo CFD benchmark on a supported sample; else create a PyTorch lightweight surrogate for CFD tutorial data.
- **Evidence to submit:** Accuracy, error heatmap and runtime; document out-of-distribution failures.
- **Status:** Not verified

#### Day 41: GPU/server deployment

- **Study / implement:** Dockerize CPU/GPU paths; resource budgets, telemetry, version and fallback logic; no unrestricted tool execution.
- **Evidence to submit:** Benchmark table and deployment reproducibility.
- **Status:** Not verified

#### Day 42: Research review

- **Study / implement:** Present what accelerated, what did not, cost/complexity, physical accuracy and limitations.
- **Evidence to submit:** Physics-AI benchmark report with a reproducible command.
- **Status:** Not verified

**Week 7 acceptance gate:** Quantitative runtime/accuracy comparison: baseline solver vs a GPU-accelerated kernel or a pretrained physics surrogate on compatible data.

### Week 08 — Independent product-style delivery + customer simulation

Ship three connected but independent technical demonstrators and prove forward-deployed engineering judgment.

#### Day 43: Productize the prototypes

- **Study / implement:** Clean interfaces for tolerance workbench, parametric CAD micro-app and CFD experiment; remove demo-only credentials.
- **Evidence to submit:** Three runnable demos in separate repos or reproducible modules.
- **Status:** Not verified

#### Day 44: Integrated engineering workflow

- **Study / implement:** Demonstrate: requirement -> retrieve evidence -> CAD parameter change -> tolerance recalculation -> CFD scenario/review.
- **Evidence to submit:** End-to-end trace with checkpoints and human signoff.
- **Status:** Not verified

#### Day 45: Red-team and edge cases

- **Study / implement:** Test incompatible units, STEP failures, missing PMI, contradictory source revisions, invalid mesh, out-of-range solver settings.
- **Evidence to submit:** 20+ adverse cases with expected behavior and remediation.
- **Status:** Not verified

#### Day 46: Cost, security and deployment

- **Study / implement:** Compare API versus local model, GPU/CPU cost, customer data isolation, logs/telemetry, provenance and third-party licenses.
- **Evidence to submit:** Deployment diagram, threat model, budget and per-workflow cost.
- **Status:** Not verified

#### Day 47: Customer discovery and discovery workshop

- **Study / implement:** Role-play an engineering manager with 200+ spreadsheets, CAD files and CFD backlog; ask questions, estimate ROI and propose pilot.
- **Evidence to submit:** 15-min discovery interview + concise scoped pilot proposal.
- **Status:** Not verified

#### Day 48: Blind final practical assessment

- **Study / implement:** New unseen mechanical fixture and CFD setting. Developer debugs injected defect, makes a verified model change and explains risk.
- **Evidence to submit:** Live 90-minute exam, final scorecard and pass/conditional/fail recommendation.
- **Status:** Not verified

**Week 8 acceptance gate:** Final 90-minute unseen engineering assessment; passing threshold 80/100 plus mandatory safety/math/traceability gates.

## Evaluation rubric

| Area | Points |
|---|---:|
| Clean-room feature research and problem framing | 10 |
| Engineering mathematics and validation | 20 |
| CAD kernel / STEP / geometric correctness | 20 |
| CFD physics and GPU/AI measurement | 15 |
| Vector DB / LangGraph / multi-agent tools | 15 |
| AI coding discipline, testing and reproducibility | 10 |
| Customer discovery / presentation / risk communication | 10 |
| Total | 100 |

**Automatic fail / remediation conditions:** uncorrected reproducible engineering math error; fabricated evidence/geometry; customer data leakage; unauthorized proprietary copying; failure to reproduce from fresh checkout; falsely certifying unvalidated CFD/GD&T.

## Required final submission

- Four logically separated repos/modules: tolerance, CAD, CFD, agent.
- Each: README, dependency/license ledger, setup instructions, Dockerfile or lockfile, examples, tests, short demo video.
- Daily engineering log with problems, AI prompts, code changes, sources, failures, fixes and independent verification.
- Public/synthetic benchmark suite plus separate hidden holdout suite; deterministic seeds.
- Architecture/dataflow/versioning/provenance/access-control/human-approval document.
- One-page customer pitch with scope, baseline, benefits, risks and unvalidated claims.
- Another engineer must be able to reproduce the three primary demos from a fresh clone without personal secrets.

## Final 90-minute practical exam

1. 10 min: customer requirements discovery.
2. 25 min: unseen STEP/CSV import and injected bug diagnosis.
3. 20 min: variation calculation and worst-case vs statistical explanation.
4. 15 min: modified CFD run or supplied reference validation.
5. 10 min: agent source retrieval and verified tool call.
6. 10 min: pilot recommendation, limitations and cost.

## Codex workflow and progress tracking

2026-11-11: The requested Polyline/Arc increment adds multi-point drafts, numeric
coordinates, vertex editing and the seven named arc construction methods, with
native/DXF revision and segment metadata tests. This implements a bounded part of
the CAD drawing-breadth gate; the [tool guide](docs/polyline-arc-tools.md) describes
the conventions and remaining validation limits. No constraint-solver or 3D gate
is claimed complete.

2026-11-11: The user authorized a separate incremental professional 2D sketch
editor track. The [repository inventory and delivery gates](docs/parametric-sketch-plan.md)
record audited reuse, missing capabilities and risks. The first bounded precision
interaction increment adds geometry snapping, live feedback and orthogonal lines;
it does not establish completion of the constraint or eight-week acceptance gates.

1. Read this plan and audit the existing repository before modifying files.
2. Map existing code/tests to each day and acceptance gate; mark `verified`, `partial`, `missing` or `blocked` only with file/test evidence.
3. Start with missing Week 1 work before Week 2; do not assume previous conversations/screenshots prove completion.
4. Propose a small implementation plan, then implement one scoped feature at a time with tests.
5. Run tests and independent reference calculations; show commands and actual results.
6. Maintain a changelog, assumptions register and daily engineering log; never invent test passes.
7. Do not automatically add drawing-image-to-CSV AI extraction: it is an optional separately scoped enhancement, not a specified Week 1/2 acceptance requirement.

## T360 modeling workspace migration

The [original migration roadmap](docs/roadmap/inventor-style-migration.md) and [regression baseline](docs/testing/regression-baseline.md) record the starting application and its rollback evidence. References to Konva in the original T360-004 and T360-005 entries describe that delivery history. The [current architecture](ARCHITECTURE.md#5-current-cad-repository-boundaries) and the CAD-005 gates below describe the native implementation. The [license audit](docs/compliance/dependency-license-audit.md) tracks distribution evidence.

| Task | Deliverable and prerequisite | Independent verification |
| --- | --- | --- |
| **T360-001 · Complete** | Architecture inventory, regression baseline, versioned dependency evidence and migration sequence. | Four documentation changes only. Frontend 181 passed, backend 149 passed with PostgreSQL, production build and HTTP smoke passed. |
| **T360-002 · Complete** | Introduce the [shared CAD document store](frontend/src/app/cad-document/store.ts) and the [Release 1 adapter](frontend/src/app/cad-document/release-one.ts) for saved projects and analysis. | 191 frontend tests cover shared state, serialization, transactions, account isolation and legacy project reload. The frontend production build, all 149 PostgreSQL-backed backend tests and the Compose HTTP smoke passed. |
| **T360-003 · Complete** | Serve one [CAD Workspace](docs/cad-workspaces.md) at `/cad` with guarded legacy entry URLs and internal Sketch and feature modes. Keep the existing Sketch editor and solid tools in the shared workspace. | 197 frontend and 149 PostgreSQL-backed tests passed, along with the production build and Compose HTTP smoke. Chromium verified sign-in return, legacy entry views, XY sketch and extrusion on `/cad`, and Back/Forward navigation from Dashboard. |
| **T360-004 · Complete** | Keep one Three.js viewport in Model and Sketch. Align the existing Konva renderer to orthographic world XY with shared projection, pan, zoom and resize. Restore the model camera when Sketch closes. | 202 frontend and 149 PostgreSQL-backed tests passed, along with the production build and Compose HTTP smoke. Chromium verified the persistent WebGL canvas, aligned sketch geometry, drag pan, pointer zoom, pixel-ratio changes, camera restoration and extrusion. |
| **T360-005 · Complete** | Use the shared CAD ribbon and persistent viewport to edit the XY sketch on `/cad`. Keep geometry and undo history in a [sketch edit session](frontend/src/app/dxf/sketch-edit-session.ts) until Finish or Save. Cancel and workspace exit discard the session. Save accepts valid open sketches, and solid creation requires a recognized closed profile. | 212 frontend and 149 PostgreSQL-backed tests passed, along with the production build and Compose HTTP smoke. Chromium verified precision input, constraint solving and undo/redo, native and DXF round trips, extrusion after Finish, camera and model restoration on Cancel, and saving an open sketch. |
| **T360-006 · Planned** | Extract `frontend/src/app/solid/workspace.ts` recipe actions and display orchestration. Keep the `ModelRequest`/`ModelResult` boundary. Requires T360-004. | Assert ordered replay, one committed recipe per valid operation, retained last good preview on failure, face/edge selection, STEP exact-property round trip and ViewCube/projection recovery on remount. |
| **T360-007 · Planned** | Verify the combined Sketch/Model workflow, engineering source links and project interoperability. Requires T360-005 and T360-006. | Save on one presentation and reopen on the other with the same drawing, solid recipe IDs and three study kinds. Check two-tab `409` conflict, stale study source rejection and account isolation. |
| **T360-008 · Planned** | Package frontend notices and resolve native-wheel and container distribution evidence. Can start after T360-001. | Inspect a built image and served assets for the notice bundle and Inter OFL. Record artifact versions and trace source/license and applicable distribution obligations for OCCT, Psycopg and bundled native libraries. |
| **T360-009 · Planned** | Pilot, switch the default and retire redundant presentation after rollback is verified. Requires T360-007 and T360-008. | Pass the full [migration gate](docs/testing/regression-baseline.md#migration-gate). Rehearse reverting the presentation with a pilot-saved project and study, then confirm the latest revision and replayed outputs remain accessible. |

T360-002 retains Finish/Edit as compatibility metadata beside the document. Selection, camera preferences and command previews stay in the workspaces. The Release 1 project adapter checks that a save can carry the entire document. The real-browser characterization and reusable fixtures remain part of the [migration gate](docs/testing/regression-baseline.md#migration-gate).

### Native viewport correction

[ADR-011](ADR.md#adr-011--native-sketches-in-the-persistent-cad-scene) supersedes the Konva overlay in the original T360-004 and T360-005 increments. The correction keeps the shared document, transactional editing, exact geometry contracts and project compatibility.

| Step | Deliverable | Independent regression |
| --- | --- | --- |
| **5.1 · Verified** | Record the current renderer, edit lifecycle, persistence and geometry limits. Replace the Konva architecture decision and establish migration gates. | Existing frontend baseline passed with 212 tests. |
| **5.2 · Verified** | Make view orientation, projection, edit mode, work plane and selection independent. Use the schema-1 XY plane field. | Camera, document and application-route suites covered Top orthographic, other orientations and orbit, unsupported planes and legacy load. |
| **5.3 · Verified** | Render committed and active native entities, construction geometry and control points in managed Three.js scene groups. Keep solid bodies visible during editing. | Viewport regressions covered scene and renderer identity, plane selection, unit transforms, visibility and display-buffer disposal. |
| **5.4 · Verified** | Route native sketch pointers, pan/zoom, exact coordinates, snapping, selection and command previews through the shared camera. | Pointer and sketch suites covered hit tolerance, window selection, pan/orbit ownership, precision tools and preview isolation. |
| **5.5 · Verified** | Port dimension leaders and labels, constraint indicators, GD&T and engineering measurement overlays. Keep annotation edits transactional. | Viewport and sketch suites checked projected annotations, layer visibility, attachment, drag, editing and undo. |
| **5.6 · Verified** | Connect the native edit transaction, contextual ribbon, Model Browser, Properties and feature creation to one viewport. Preserve existing project saves and reads. | The 126 focused tests covered the native viewport, sketch commands, Finish, Cancel, open-sketch saving and route compatibility. |
| **5.7 · Verified** | Retire the standalone editor, Konva surface and Konva package after native parity checks. Preserve native and DXF exchange. | Production import graph and lockfile clear of Konva. All 216 frontend tests and the production build passed. |
| **5.8 · Verified** | Run the native browser workflow and update the user guide and dependency evidence. | 216 frontend tests and 149 PostgreSQL-backed tests passed, along with the production build and Compose smoke. Chromium verified Top orthographic, native XY editing over an existing solid, precision tools, SciPy constraints and dimensions, Finish and Cancel with camera restoration, extrusion, project save and reopen, and explicit native and DXF round trips. No DXF requests occurred during native modeling. |

Release 1 saves one XY sketch per project. Extend the sketch-plane and feature-replay contracts with preservation and round-trip tests before enabling XZ, YZ or arbitrary planar-face attachments. [CAD workspace guide](docs/cad-workspaces.md) [Dependency audit](docs/compliance/dependency-license-audit.md#frontend)

### CAD-005 current implementation and stage gates

The 2026-12-06 audit covers `989e01a` and the completed UI-004 worktree. ADR-011 already governs the native viewport. The following stages use the existing implementations and preserve the regression fixes for driving values, project creation and save status, compact CAD controls and responsive panels. Review one stage at a time and record its verification before starting the next. [Current module dispositions](ARCHITECTURE.md#5-current-cad-repository-boundaries)

| Stage | Status and remaining work | Independent acceptance gate |
|---|---|---|
| **CAD-005.1 · Complete** | Confirm native rendering, document ownership, APIs and dependency boundaries. Record shipped behavior and remaining integration work. The audit updates documentation and characterizes current production behavior in Chromium. | Check production imports and the lockfile, run unit, kernel, persistence and browser regressions, build the frontend, and smoke-test a disposable Compose stack. Results below. |
| **CAD-005.2 · Pending native module boundary** | The exact sketch model, tools, snapping, annotations and staged edits already exist. Migrate the reusable sketch logic out of `frontend/src/app/dxf/`. Keep the existing geometry interfaces, IDs and wire representation. | Native commands build against the native sketch subsystem. Load and round-trip schema-1 sketches and projects with unchanged draw/entity IDs, units, revisions, constraints, GD&T, annotations and feature recipes. Verify clear dependency direction from DXF interchange to native sketch types. |
| **CAD-005.3 · Native rendering shipped, profile highlight pending** | One scene already renders solids, native entities, reference geometry and sketch overlays. Give the chosen recognized profile a display group driven by its existing source IDs. | Show the correct selected closed profile and its applicable boundaries. Clear the highlight on source or mode changes. Verify current entity display, pixel-sized handles and graphics disposal while keeping the existing scene and renderer. |
| **CAD-005.4 · Verified for XY** | Top selects orthographic world XY. Sketch interaction, camera projection, active plane and command state remain independent. | Browser Test A and the five resized pointer checks verify Top, camera restoration, one renderer and screen-to-plane mapping. Keep the orientation, unit, floating-origin and pointer ownership tests passing. |
| **CAD-005.5 · Native tools shipped, shared selection pending** | Preserve existing creation and modification tools, precision input, snapping, previews and transaction history. Consolidate the workspace's solid picks, sketch IDs and annotation selection under one owner with typed references. | Verify sketch pick, Shift and crossing selection, solid/face/edge picking, source highlights, preview and Escape behavior, and undo/redo across the existing tools. Confirm viewport mode changes clear incompatible selections without changing the document. |
| **CAD-005.6 · Implemented with regression coverage** | Dimensions, constraints and GD&T already render with Three.js geometry and DOM labels. Keep exact references and the SciPy solve path when moving modules and sharing selection. | Preserve `constraintGeometrySelected` and string ID validation. Run the projected-dimension and annotation tests, structural GD&T and measurement suites, and trusted numeric replacement in browser Tests B and C. |
| **CAD-005.7 · Shared shell shipped, ribbon consolidation pending** | The header, viewport, ViewCube, Model Browser, Properties and status roots persist. Model and Sketch still own distinct `t360-cad-ribbon` instances. Mount one ribbon in the workspace and change its context. | Check ribbon and shell identity through mode changes. Verify Finish, Cancel and Save actions, correct tab focus, visible Model Browser, and docked/compact usability in browser Test G and the responsive suite. |
| **CAD-005.8 · Implemented with regression coverage** | Finish and Cancel already use the staged document. Profile inspection and replay apply the current sketch revision, retaining the last valid same-drawing model on failure and offering retry. | Keep browser Tests B–E, including **60,000 → 72,000 mm³** and **12,000 → 15,000 mm³**. Keep unit coverage for failed inspection/replay, stale results, Cancel and retry. Save valid open geometry, gate extrusion on recognized closed profiles and surface unresolved topology references. |
| **CAD-005.9 · Native independence verified, frontend exchange boundary pending** | ezdxf handles optional interchange on the backend. The native editor still issues its DXF HTTP requests directly. Move those explicit file actions behind a frontend exchange adapter. | Browser Test F must see zero DXF calls during native work, then one request and a valid download after explicit export. Keep the import/export API, warnings, units, DXF and STEP round trips. |
| **CAD-005.10 · Removal already verified** | The standalone editor, Konva renderer, Konva-specific dimension presentation and package are already retired. Keep legacy URL entry points and existing projects accessible. | Audit production source and dependency lockfile for legacy editor imports and renderer dependencies. Run the production build and rerun the native and legacy-route regressions after the remaining changes. |

**CAD-005.1 verification.** Node 22.22.0, npm 10.9.4, Python 3.13.13 and Chrome 158 were used with an isolated Compose stack backed by temporary PostgreSQL and Mailpit. `npm test -- --watch=false` passed **229 tests**, `npm run build` passed, and PostgreSQL-backed `pytest -q` passed **151 tests** with 92 dependency deprecation warnings. This includes the geometry, solver, project persistence, guidance on invalid references, GD&T, tolerance, and DXF/STEP kernel regressions. Compose built both application images and the documented `tests/smoke.py` passed.

The [CAD browser regression](tests/browser/sketch-regeneration.mjs) observed the actual Three.js scene and renderer objects, the mounted viewport and workspace controls, orthographic Top entry, five resized viewports, isometric return and extrusion. It read both volume pairs from raw solid responses and exercised trusted dimension-field selection, cancellation, project save and reopen, revision conflicts, registration and recovery email. Native editing and persistence generated zero DXF calls. Explicit export downloaded a file containing the drawing units and polyline entity. The [responsive browser suite](tests/browser/responsive-layout.mjs) rendered 230 layout combinations with no findings or browser errors. Actual pointer positions were checked at 1920 × 1080, 1440 × 900, 1280 × 720, 768 × 1024 and 390 × 844. Touch drawer interactions used Chromium emulation. Physical devices, WebGL driver variation, screen readers and other browsers were outside this run. DXF import and STEP round trips ran in the backend suite.

The audit confirmed `three@0.187.0` and zero Konva entries in the manifest or lockfile. No dependency or license changed. Shipped notices and the distribution terms of OCCT and other native wheels still require release-artifact verification. [Dependency audit](docs/compliance/dependency-license-audit.md#release-follow-up)

**Next CAD-005 gate.** CAD-005.2 starts with the native sketch dependency boundary. Preserve both project readers during presentation or package moves so saved projects reopen across changes. At the CAD-005.1 checkpoint, projects used one XY sketch. STEP-07 records the current multi-sketch contract below.

## STEP-07 — Multiple sketches and parametric parts

STEP-07 extends the native CAD workspace with independent XY sketches and one ordered part feature history. The earlier T360-006 through T360-009 tasks retain their existing scope and status. The owner requested the remaining Step 7 stages in one implementation pass with independent verification. [STEP-07.1 audit and baseline](docs/roadmap/step-07-multi-sketch-audit.md) [ADR-012](ADR.md#adr-012--versioned-multi-sketch-parts-and-ordered-replay)

- [x] **STEP-07.1 — Architecture audit and baseline.** Record the single-drawing dependencies in the document, project, replay, rendering and engineering paths. Specify the v2 contracts and rollback boundary. Fresh locked install, 229 frontend tests, production build, 151 PostgreSQL-backed backend tests, 36 focused account/project/mail tests, existing Chromium CAD regression and isolated Compose smoke passed.
- [x] **STEP-07.2 — Multi-sketch document model and store.** The store supports create, select, query, edit, finish, cancel, rename, duplicate, visibility and guarded deletion. Regressions cover independent sketches, copied references, ordered recipes, undo/redo, scope isolation, units and stale snapshots. Browser drafts write schema 2 and read older drafts. [Document tests](frontend/src/app/cad-document/store.spec.ts)
- [x] **STEP-07.3 — Backward-compatible project persistence.** Verified legacy reads without rewrites, deterministic migration of drawing identity, revision conflicts, account isolation, payload validation and complete v2 saves. No database migration. [Project tests](tests/backend/test_accounts.py)
- [x] **STEP-07.4 — Multi-sketch backend contracts.** Both payloads feed the same isolated worker and replay. Verified ownership, earlier operands, payload and aggregate bounds, explicit display selection, response provenance and legacy parity. [Model API tests](tests/backend/test_solids.py)
- [x] **STEP-07.5 — Deterministic feature replay.** Geometry resolves by owning sketch and solid operands resolve by earlier feature ID. Kernel tests cover interleaved recipes, source edits, holes, cross-sketch Booleans, missing profiles, edges, physical units and selected STEP export. [Exact kernel tests](tests/backend/test_solids.py)
- [x] **STEP-07.6 — Native CAD workspace integration.** Users manage named sketches and select global feature results in one viewport. The atomic edit gate preserves the last valid part and solid on failure. Tests cover cancellation, stale responses, visibility and edits to unused sketches. [Workspace tests](frontend/src/app/solid/workspace.spec.ts) [Chromium workflow](tests/browser/multi-sketch.mjs)
- [x] **STEP-07.7 — Engineering references and interoperability.** CAD stack, geometry reports and GD&T resolve the named source sketch. Project studies validate the exact saved source. Verified historical snapshots, selected DXF export, independent DXF import, complete part JSON and exact selected STEP. [Analysis tests](frontend/src/app/cad-draft.spec.ts) [Project tests](tests/backend/test_accounts.py) [Chromium workflow](tests/browser/multi-sketch.mjs)
- [x] **STEP-07.8 — Regression and release verification.** Frontend suite, production build, PostgreSQL-backed tests, Compose smoke and both Chromium workflows passed. A restored database copy verified legacy read/write, v2 overwrite protection and exact replay. [Regression results](docs/testing/regression-baseline.md#step-07-integration-verification)

The kernel and Chromium fixtures reproduced **60,000 → 56,858.407346 → 68,858.407346 → 64,931.416529 mm³** for the base extrusion, through-hole and upstream and downstream edits. Kernel Boolean fixtures reproduced **56,000 mm³** for subtraction, **18,000 mm³** for union and **6,000 mm³** for intersection. Analytic comparisons used relative tolerance `1e-8` and absolute tolerance `1e-5 mm³`. Tests also verified interleaved ownership, equivalent inch geometry, rejection of incompatible units and exact STEP selection.

**STEP-07.2 verification.** `npm test -- --watch=false` passed **241 tests**, `npm run build` passed, and PostgreSQL-backed `pytest -q` passed **151 tests**. Compose and HTTP smoke passed on a disposable stack. The existing native Chromium workflow passed twice after updating the test to wait for the rendered dimension input to hold focus before trusted keyboard selection. An earlier run timed out editing the width after reopening, and a diagnostic run reproduced a missed selection before the solve was sent. The passing runs verified the existing renderer, single-sketch project round trip, Cancel, exact **12,000 → 15,000 mm³** and **60,000 → 72,000 mm³** transitions, and explicit DXF export. [Store tests](frontend/src/app/cad-document/store.spec.ts) [Edit-session tests](frontend/src/app/dxf/sketch-transactions.spec.ts) [Browser regression](tests/browser/sketch-regeneration.mjs)

**Rollout.** Keep the dual-reader backend available if rolling back the frontend. Existing legacy projects remain editable. Version-2 projects remain available to the supported client and protected from older writes. Retain backups and rehearse against a separate database before deploying. [Rollback procedure](docs/accounts.md#project-compatibility-and-rollback)

**Implementation files.** Project persistence spans `backend/app/accounts/projects.py`, `frontend/src/app/accounts/projects.ts`, `projects-page.ts`, `projects.html` and the new `frontend/src/app/cad-document/project-payload.ts`. The modeling contract, worker and replay are in `backend/app/solid_models.py`, `solid_api.py`, `solid_worker.py` and `solid_kernel.py`. The browser builds versioned requests in the new `frontend/src/app/solid/part-model.ts`. The model browser, viewport and sketch session changes are in `frontend/src/app/solid/` and `frontend/src/app/dxf/`. Source links are in `cad-draft.service.ts`, `cad-features.ts`, `gdt/workspace.ts` and `ui/reports.ts`. The radial correction lives in `backend/app/constraints.py`. The new `tests/browser/multi-sketch.mjs` complements the existing single-sketch and responsive regressions. No existing files were removed in this increment.

### STEP-07.9 — Functional hardening

- [x] **GD&T authoring.** Select a source sketch, edit its staged records, then apply or cancel. Verify exact revision, scope, ownership, safe removal, historical studies and preview reuse across routes. [Annotation tests](frontend/src/app/gdt/workspace.spec.ts) [Preview tests](frontend/src/app/solid/workspace.spec.ts) [Browser workflow](tests/browser/step-07-hardening.mjs)
- [x] **Legacy upgrade.** Open a stored unversioned project with driven geometry, annotations, GD&T, an extrusion and a saved study. Verify that reads preserve the stored row. Upgrade with an explicit save, add a second sketch and verify reopen, exact replay, conflicts and account isolation. [Legacy fixture](tests/fixtures/step-07-legacy-project.json) [Account tests](tests/backend/test_accounts.py) [Browser workflow](tests/browser/step-07-hardening.mjs)
- [x] **Dashboard and deferred recovery.** Reproduce a lazy request for the missing asset on the baseline image. Verify the static response headers, manual Retry and protected navigation on the fixed image. [Nginx rules](frontend/nginx.conf) [Lazy recovery browser test](tests/browser/lazy-recovery.mjs)
- [x] **Integration.** Run the frontend suite and production build, PostgreSQL-backed pytest, Compose and HTTP smoke, and both existing CAD browser regressions. The independent hardening tests pass. The external deployment event that caused the missing chunk remains unconfirmed. [Results and evidence](docs/testing/regression-baseline.md#step-079-functional-hardening)

STEP-07.9 closes the Step 7 functional gate. The Step 8 baseline and independent gates follow below.

The implementation changes are in `frontend/src/app/gdt/workspace.ts` and `workspace.html`, `frontend/src/app/solid/part-model.ts`, `part-preview.ts` and `workspace.ts`, and the recovery paths in `frontend/nginx.conf`, `frontend/src/app/app.ts`, `workbench.ts` and `workbench.html`. Regression coverage was added to the GD&T and 3D workspace specs, `tests/backend/test_accounts.py`, and the two hardening browser entry points. The browser and PostgreSQL tests share `tests/fixtures/step-07-legacy-project.json`.

## STEP-08 — Principal XY, XZ and YZ Work Planes

Baseline commit `c9ede32cdc7429bad869728d659f3fda6f1ca478` exposes XY authoring. The target uses the same CAD workspace, native sketches, solver, exact kernel and feature recipes across three principal planes. Each gate ends with recorded tests and owner review before the next stage. Non-XY authoring stays gated until the modeling, persistence and interoperability checks pass. Offset and angled work planes and face sketching are outside STEP-08. [Coordinate contract](docs/work-plane-coordinate-system.md) [ADR-013](ADR.md#adr-013--principal-work-plane-frames-and-safe-persistence)

- [x] **STEP-08.1 — Work-plane architecture audit.** Trace XY assumptions across the frontend, exact modeling, persistence and engineering exchange. Record the coordinate and compatibility decision for owner review and execute the baseline. Verified 247 frontend tests, 189 PostgreSQL-backed tests, production build, four Chromium workflows, Compose and smoke. [Audit](docs/roadmap/step-08-work-plane-audit.md) [Executed baseline](docs/testing/step-08-verification.md#step-081-baseline-run)
- [x] **STEP-08.2 — Native coordinate systems.** Implement independent TypeScript and Python frame math and Three.js and build123d adapters. One fixture verifies signed bases, units, round trips, directions, rebasing and ray validity. Existing authoring and stored sketch validation still use XY. Verified 289 frontend tests, 223 PostgreSQL-backed tests, production build, four Chromium workflows, Compose and smoke. [Coordinate utilities](docs/work-plane-coordinate-system.md#utility-interfaces) [Executed verification](docs/testing/step-08-verification.md#step-082-coordinate-utilities)
- [x] **STEP-08.3 — Document schema and persistence.** Persist strict XY, XZ and YZ metadata, with an XY default for legacy omissions. Verify draft, project and native file round trips, sketch identity and history, and current-revision rejection of older writes. Version-3 data uses the existing JSONB column. Verified 301 frontend tests, 235 PostgreSQL-backed tests, five Chromium workflows, production build, Compose and smoke. [Executed verification](docs/testing/step-08-verification.md#step-083-document-schema-and-persistence)
- [x] **STEP-08.4 — Plane selection and camera alignment.** Pick stable XY, XZ and YZ IDs from the viewport, the picker or Model Browser Origin. Verify the signed orthographic bases, stable overlap handling, saved sketch poses, one renderer and restored model camera. XZ and YZ are camera previews at this gate. Verified 306 frontend tests, 235 PostgreSQL-backed tests, five Chromium workflows, production build, Compose and smoke. [Executed verification](docs/testing/step-08-verification.md#step-084-plane-selection-and-camera-alignment)
- [x] **STEP-08.5 — Plane-aware sketch interaction.** Render committed sketches in their stored frames and use the active frame for pointer input, snapping, drawing, previews, constraints, labels and the sketch grid. Verified fit, pan, anchored zoom, resize, save and Cancel with a nonzero render origin. XZ and YZ editing runs in the isolated verification build. Passed 314 frontend tests, 246 PostgreSQL-backed tests, six Chromium workflows, production build, Compose and smoke. [Executed verification](docs/testing/step-08-verification.md#step-085-plane-aware-sketch-interaction)
- [x] **STEP-08.6 — Exact backend modeling.** The part worker builds pads, revolutions and through-holes in the source sketch's frame. Verified signed world bounds, both hole openings, reversed partial sweeps, cross-plane Boolean operands and edge finishes. Five legacy XY previews matched their pre-change output byte for byte. Passed 303 PostgreSQL-backed tests, 314 frontend tests, six Chromium workflows, production build, Compose and HTTP smoke. The standard UI offers XY sketch and profile authoring. [Exact geometry tests](tests/backend/test_work_plane_solids.py) [Executed verification](docs/testing/step-08-verification.md#step-086-exact-backend-modeling)
- [x] **STEP-08.7 — Cross-plane operations and regeneration.** Verified ordered cross-plane Boolean operations, the 90,000 → 110,000 → 120,000 mm³ bracket edits, a downstream YZ hole, failed Finish, Cancel and correction. An unused-sketch edit retained the same mesh without replay. Late model and STEP responses are guarded by scope, content and edit session. Passed 320 frontend tests, 304 backend tests, both builds, HTTP smoke and seven Chromium workflows. [Stage evidence](docs/testing/step-08-verification.md#step-087-cross-plane-operations-and-regeneration)
- [x] **STEP-08.8 — Engineering interoperability.** Verified owned GD&T edits, pinned tolerance sources and retained historical studies. Round-tripped selected local DXF, exact XZ and YZ world STEP and complete native v3 part JSON. Passed 322 frontend tests, 311 PostgreSQL-backed tests, both builds, Compose smoke and eight Chromium workflows. [Stage evidence](docs/testing/step-08-verification.md#step-088-engineering-interoperability)
- [ ] **STEP-08.9 — Mechanical benchmark and release verification.** Run the L-bracket benchmark and `tests/browser/work-planes.mjs`, check the exact 90,000 → 110,000 → 120,000 mm³ sequence, and verify Cancel and reopen. Run the full suites on a disposable stack and rehearse rollback from a restored database. Enable principal-plane authoring only after the verification and owner review. [Acceptance fixtures](docs/testing/step-08-verification.md#step-08-acceptance-fixtures)

Deploy the plane-capable persistence backend before enabling the frontend. To roll back the frontend, keep the new backend available for v3 data. Recovery with the baseline backend after v3 writes requires a project write block or a separate restored database. Verify unchanged v3 rows and historical studies, and replay the saved part with the compatible backend before reopening writes. [Compatibility decision](ADR.md#compatibility-and-rollback)

### Development handoff

**STEP-08.8 is ready for owner review on 2026-12-08.** The engineering implementation is in `2712ace`. The corrected Chromium regression and the checkpoint documentation are in the working tree based on `d55ab5e`. Standard builds retain XY authoring and can export local DXF for saved sketches on all three planes. The isolated browser run verified annotation placement, deterministic tolerance results, both DXF entry points, selected STEP and v3 part exchange. [Implementation and verification record](docs/testing/step-08-verification.md#step-088-engineering-interoperability)

**Next gate is STEP-08.9.** Build the L-bracket from an empty document in Chromium, verify the 90,000 → 110,000 → 120,000 mm³ sequence through Cancel, save/reopen and exact exchange, and rehearse rollback against a restored database copy. Keep the v3-aware, plane-capable worker available during frontend rollback. Standard-build XZ and YZ authoring requires the release checks and owner review. [Release fixtures](docs/testing/step-08-verification.md#step-08-acceptance-fixtures)

## Public resources named in the assignment

- Enventive public feature descriptions: https://enventive.com/enventive-concept-tolerance-analysis-software/
- SymPy: https://docs.sympy.org/latest/index.html
- SciPy optimize: https://docs.scipy.org/doc/scipy/reference/optimize.html
- OCCT: https://github.com/Open-Cascade-SAS/OCCT
- build123d: https://github.com/gumyr/build123d
- FreeCAD: https://github.com/FreeCAD/FreeCAD
- NIST STEP/AP242 PMI cases: https://www.nist.gov/ctl/smart-connected-systems-division/smart-connected-manufacturing-systems-group/mbe-pmi-0
- OpenFOAM: https://www.openfoam.com/documentation/tutorial-guide
- SU2: https://github.com/su2code/SU2
- NVIDIA Warp: https://github.com/NVIDIA/warp
- NVIDIA PhysicsNeMo: https://github.com/NVIDIA/physicsnemo
- LangGraph: https://docs.langchain.com/oss/python/langgraph/overview
- LanceDB: https://github.com/lancedb/lancedb
- Qdrant: https://github.com/qdrant/qdrant

---

*This plan follows the provided November 2026 assignment. Implementation status is intentionally unverified until Codex audits the repository. Any future proposed changes should be labeled separately from assignment requirements.*
