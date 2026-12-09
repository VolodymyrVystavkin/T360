# STEP-08 verification

## STEP-08.1 baseline run

Executed on 2026-12-07 against `c9ede32cdc7429bad869728d659f3fda6f1ca478`. The Fedora 42 host used Node 22.22.0, npm 10.9.4, Python 3.13.13 and Chrome 158.0.8127.107. The Docker CLI used the local Podman runtime with Docker Compose 5.1.2. The isolated stack used PostgreSQL 18.7, Mailpit v1.34.1 and the checked-in Nginx configuration. Frontend installation and build used a clean archive of `frontend` from the baseline commit. The repository's Python virtual environment ran pytest against disposable PostgreSQL. Browser and smoke traffic used `localhost:18411`, with Mailpit at `localhost:18429` and PostgreSQL bound to an ephemeral loopback port. [Repository commands](../../README.md#verify)

| Executed check | Observed outcome |
| --- | --- |
| `npm ci --fetch-retries=0 --cache /home/admin/Documents/repos/T360/dist/t360-step-08-1/npm-cache` | **Passed.** Installed 485 locked packages. The first sandboxed `npm ci` failed on npm registry DNS (`EAI_AGAIN`) and exited with `Exit handler never called`. The approved retry succeeded. npm reported 13 advisories in the full install audit (10 moderate, 2 high, 1 critical). |
| `npm test` | **247 passed across 32 files.** This runs `ng test --watch=false` with Vitest 4.1.12. |
| `npm run build` | **Passed.** No build warnings. The initial production bundle was 355.82 kB raw and 101.42 kB estimated transfer. |
| `T360_TEST_DATABASE_URL=… .venv/bin/python -m pytest -q` | **189 passed**, including the PostgreSQL cases, with 92 dependency deprecation warnings from Starlette/AnyIO and ezdxf/pyparsing. |
| `docker compose config --quiet`, `docker compose build`, `docker compose up -d --no-build --wait --wait-timeout 120` | **Passed.** The sandbox blocked access to the rootless Podman runtime directory. The approved run built both app images with cached layers. Database, backend, frontend and Mailpit reached ready status. The isolated stack was removed with `docker compose down`. |
| `python3 tests/smoke.py http://localhost:18411` | **Passed.** Nginx routing, brand assets, proxied API health and unauthenticated tolerance rejection. |
| `node tests/browser/sketch-regeneration.mjs http://localhost:18411 http://localhost:18429` | **Passed.** Email verification and recovery, trusted dimension entry, project creation and revision conflict, Cancel, save/reopen, one viewport through transitions and explicit DXF export. Pointer checks at 1920 × 1080, 1440 × 900, 1280 × 720, 768 × 1024 and 390 × 844 CSS px. Observed exact volume transitions of 12,000 → 15,000 and 60,000 → 72,000 mm³. |
| `node tests/browser/multi-sketch.mjs http://localhost:18411 http://localhost:18429 dist/t360-step-08-1/multi-sketch.png` | **Passed at 1440 × 900.** One renderer and scene across modes, trusted dimension changes, rejected rebuild and correction, Cancel, save/refresh/reopen, selected DXF and STEP and native part JSON. Observed 60,000 → 56,858.407346 → 68,858.407346 → 64,931.416529 mm³. |
| `node tests/browser/step-07-hardening.mjs http://localhost:18411 http://localhost:18429` | **Passed.** Two-sketch GD&T authoring and cancellation, saved-source validation, no redundant replay, and legacy upgrade from the original fixture. The legacy read preserved the stored row and historical study. Explicit upgrade and two-sketch reopen preserved geometry and exact replay. Conflicts and account isolation passed. |
| `node tests/browser/lazy-recovery.mjs http://localhost:18411 http://localhost:18429` | **Passed.** Missing hashed bundle returned `404` with `no-store`. Authenticated Dashboard Retry and CAD, GD&T and Reports navigation recovered. A staged scratch sketch survived the deferred Reports error until explicit Retry. |

The baseline uses the app's implemented XY paths throughout. The backend suite also ran the exact XY test cases for feature order, signed Boolean operations, through-holes, inch conversion, full revolution, edge operations and STEP exchange. Browser coverage used Chrome with SwiftShader. Full responsive and physical-device testing are outside this baseline run. The Step 08 cross-plane benchmarks below remain scheduled for later gates. Local logs and the multi-sketch screenshot are under the ignored `dist/t360-step-08-1/` directory. [Browser harness](../../tests/browser/chromium.mjs) [Solid tests](../../tests/backend/test_solids.py) [Legacy fixture](../../tests/fixtures/step-07-legacy-project.json)

A standalone `python3 -` check verified the three documented matrices against the signed normals, determinant +1 and the expected forward and inverse mapping for `(3,4,5)`. It also recomputed the analytical bracket, through-hole and RSS targets below. The runtime coordinate, kernel and Chromium acceptance checks still belong to the implementation gates.

### Disposable stack setup

Use the root [Compose file](../../compose.yaml) with the [development override](../../compose.override.yaml), `--project-name t360-step081` and `--env-file .env.example`. This run used a third Compose file with the settings below. The database uses temporary storage, and the development authentication and Mailpit verification flow are active.

```yaml
services:
  database:
    volumes: !reset []
    tmpfs: [/var/lib/postgresql]
    ports:
      - '127.0.0.1::5432'
  backend:
    ports: !reset []
  frontend:
    ports: !override ['127.0.0.1:18411:8080']
  mailpit:
    ports: !override ['127.0.0.1:18429:8025']
```

The script used `DATABASE_URL` empty, `T360_DB_NAME=t360_step081`, the example database user and password, `T360_AUTH_ENV=development`, `T360_PUBLIC_ORIGIN=http://localhost:18411`, `T360_DEVELOPMENT_MAIL_INBOX=http://localhost:18429`, and the development SMTP settings. Use the same Compose options with `port database 5432` to obtain the address for `T360_TEST_DATABASE_URL`. Run the browser regressions sequentially against the disposable inbox.

## STEP-08.2 coordinate utilities

Executed on 2026-12-07 with the same Fedora, Node, npm, Python, Chrome, Compose and PostgreSQL versions as STEP-08.1. The disposable project `t360-step082` used `localhost:18412` for the app, `localhost:18430` for Mailpit and an ephemeral database port. Frontend install and full verification ran from a fresh copy of the current frontend and shared fixtures. [Repository commands](../../README.md#verify)

| Executed check | Observed outcome |
| --- | --- |
| `npm ci --offline --cache /home/admin/Documents/repos/T360/dist/t360-step-08-1/npm-cache` | **Passed.** Installed 485 locked packages from the Stage 08.1 cache. |
| `npm test -- --include src/app/cad-document/work-plane.spec.ts --include src/app/solid/work-plane-three.spec.ts` | **42 passed across two files.** The first invocation flagged JSON array casts to fixed-length tuples. The tests now construct typed tuples explicitly. |
| `.venv/bin/python -m pytest -q tests/backend/test_work_planes.py` | **34 passed.** Seven existing ezdxf/pyparsing deprecation warnings appeared when the suite loaded the CAD kernel. |
| `npm test` and `npm run build` | **289 passed across 34 files.** Production build passed without warnings. The initial bundle was 355.82 kB raw and 101.44 kB estimated transfer. |
| `T360_TEST_DATABASE_URL=… .venv/bin/python -m pytest -q` | **223 passed**, including PostgreSQL integration, with the same 92 dependency deprecation warnings as the baseline. |
| `docker compose config --quiet`, `docker compose build`, `docker compose up -d --no-build --wait --wait-timeout 120` | **Passed.** Built both images and started the isolated app, database and Mailpit. |
| `python3 tests/smoke.py http://localhost:18412` | **Passed.** Routing, assets, proxied health and protected tolerance analysis. |
| `node tests/browser/sketch-regeneration.mjs http://localhost:18412 http://localhost:18430` | **Passed.** Exact 12,000 → 15,000 and 60,000 → 72,000 mm³ XY edits, account workflow, camera and renderer identity, Cancel, DXF export and save/reopen. |
| `node tests/browser/multi-sketch.mjs http://localhost:18412 http://localhost:18430 dist/t360-step-08-2/multi-sketch.png` | **Passed.** Exact 60,000 → 56,858.407346 → 68,858.407346 → 64,931.416529 mm³ replay, failed edit recovery, save/reopen and selected DXF, STEP and native JSON exchange. |
| `node tests/browser/step-07-hardening.mjs http://localhost:18412 http://localhost:18430` | **Passed.** GD&T staging and cancellation, preview reuse, legacy read and explicit upgrade, saved study, account isolation and revision conflicts. |
| `node tests/browser/lazy-recovery.mjs http://localhost:18412 http://localhost:18430` | **Passed.** Protected Dashboard, CAD, GD&T and Reports recovery. |

The shared fixture verified `(3,4,5)` mm maps to `(3,4,5)` for XY, `(3,−5,4)` for XZ and `(5,3,4)` for YZ. It also checked determinant +1, inverse and signed-distance behavior, equivalent document units, render-origin translation and the build123d plane's axes and placement. The frontend rejects invalid or backward rays and treats a unit direction with `abs(D · N) ≤ 1e-12` as parallel. Browser regressions exercised existing XY workflows and the new frame checks ran independently of CAD authoring. Project versions and legacy APIs retain their STEP-08.1 behavior. [Shared fixture](../../tests/fixtures/step-08-work-planes.json) [TypeScript tests](../../frontend/src/app/cad-document/work-plane.spec.ts) [Three.js adapter tests](../../frontend/src/app/solid/work-plane-three.spec.ts) [Python tests](../../tests/backend/test_work_planes.py)

Logs and the 1440 × 900 screenshot are in the ignored `dist/t360-step-08-2/` directory. The cross-plane modeling benchmarks are tracked below.

## STEP-08.3 document schema and persistence

Executed on 2026-12-07 against the Step 08.3 working tree. The disposable project `t360-step083` used PostgreSQL 18.7 with temporary storage and a loopback port, frontend port 18413 and Mailpit port 18431. The host and verification tools matched the STEP-08.2 environment. [Repository commands](../../README.md#verify)

| Executed check | Observed outcome |
| --- | --- |
| `npm ci --offline --cache /home/admin/Documents/repos/T360/dist/t360-step-08-1/npm-cache`, `npm test`, `npm run build` | **Passed.** Installed 485 locked packages. **301 tests in 34 files** passed, including omitted versus malformed plane metadata, staged edits, cancel/undo/redo, draft isolation, project copies and fallback on the version-2 server's validation response. The initial production bundle was 355.82 kB raw and 101.44 kB estimated transfer, with no build warnings. |
| `T360_TEST_DATABASE_URL=… .venv/bin/python -m pytest -q` | **235 passed** with 92 dependency deprecation warnings. This includes legacy reads without rewrites, exact XY replay, three-plane JSONB round trips, immutable sketch planes, version-3 save and read guards, account isolation and current-revision downgrade rejection. |
| `docker compose config --quiet`, `docker compose build`, `docker compose up -d --no-build --wait --wait-timeout 120`, `python3 tests/smoke.py http://localhost:18413` | **Passed.** Both application images built, the disposable services reached ready status and routing, assets, proxied health and authorization smoke checks passed. |
| `node tests/browser/sketch-regeneration.mjs http://localhost:18413 http://localhost:18431` | **Passed.** Driven XY edits reached 12,000 → 15,000 and 60,000 → 72,000 mm³. Existing camera restoration, pointer sizes, Cancel and project persistence passed. |
| `node tests/browser/multi-sketch.mjs http://localhost:18413 http://localhost:18431 dist/t360-step-08-3/multi-sketch.png` | **Passed at 1440 × 900.** Exact replay, failed edit recovery, save/reopen, and DXF, STEP and native JSON exchange passed. |
| `node tests/browser/step-07-hardening.mjs http://localhost:18413 http://localhost:18431` and `node tests/browser/lazy-recovery.mjs http://localhost:18413 http://localhost:18431` | **Passed.** Verified GD&T transactions, retained study snapshots, legacy upgrade, owned project access, and lazy route recovery. |
| `node tests/browser/step-08-persistence.mjs http://localhost:18413 http://localhost:18431` | **Passed.** Imported a version-3 part with XY, XZ and YZ sketches, rendered its existing 12,000 mm³ XY feature, verified the XY-only controls, renamed the XZ sketch with browser input, saved, rejected an older request at the current revision, reopened and exported the exact saved envelope. |

The first browser import fixture omitted required native entity layers. The request returned 422. With the native layers present, import succeeded. A later attempt returned the same revision after the test proceeded with an unverified rename input. The passing browser test verifies the actual input value and applied name before Save and checks the save response directly. [Browser test](../../tests/browser/step-08-persistence.mjs)

The same legacy fixture passed both v2 and v3 upgrade paths. The old row was read with omitted plane metadata and loaded as XY while the persisted row, native geometry, identifiers and historical study stayed intact. The v3 path added XZ and YZ source sketches and replayed the original solid at 12,000 mm³. A YZ gage study kept its 6 mm local diameter and rejected a substituted XZ source. Both v1 and v2 writes failed against the v3 row at the current server revision. The v2 write still failed after removal of the last non-XY sketch. The worker reports an unsupported work plane for solid or STEP replay owned by XZ or YZ. [PostgreSQL project tests](../../tests/backend/test_accounts.py) [Replay tests](../../tests/backend/test_solids.py)

Production changes are in the CAD document model, store and payload, sketch model and edit session, project services and UI, CAD mode guards, and backend project, sketch and replay contracts. The DXF subprocess now runs as `app.dxf.service` so it can load the shared sketch schema. The v3 data uses the existing JSONB column. Retain the v3-aware backend when rolling back a frontend. Logs are under `dist/t360-step-08-3/`. [Compatibility and rollback](../accounts.md#project-compatibility-and-rollback)

## STEP-08.4 plane selection and camera alignment

Executed on 2026-12-07 with the STEP-08.3 tools. The isolated Compose project `t360-step084` served the application at `localhost:18414` and Mailpit at `localhost:18432`. It used PostgreSQL 18.7 with temporary storage and an ephemeral loopback port. The full frontend suite and production build ran from an isolated source copy with 485 locked packages installed offline. [Repository commands](../../README.md#verify)

| Executed check | Observed outcome |
| --- | --- |
| `npm test -- --include src/app/solid/viewport.spec.ts --include src/app/solid/workspace.spec.ts --include src/app/solid/model-panels.spec.ts --include src/app/app.spec.ts` | **40 passed across four files.** Verified all three transformed pick surfaces, nearest-hit selection and stable ties, signed camera axes, restoration of a Y-up model pose, valid remembered sketch poses and selection of a saved sketch's plane. |
| `npm test` and `npm run build` | **306 passed across 34 files.** Production build passed without warnings. The initial bundle was 355.82 kB raw and 101.44 kB estimated transfer. |
| `T360_TEST_DATABASE_URL=… .venv/bin/python -m pytest -q` | **235 passed** with the 92 existing dependency deprecation warnings. |
| `docker compose config --quiet`, `docker compose build`, `docker compose up -d --no-build --wait --wait-timeout 120` and `python3 tests/smoke.py http://localhost:18414` | **Passed.** Built both images, reached healthy status and verified routing, assets, proxied health and protected tolerance analysis. |
| `node tests/browser/sketch-regeneration.mjs http://localhost:18414 http://localhost:18432` | **Passed.** Verified trusted input, five pointer sizes, renderer identity, Cancel, save/reopen and driven XY volumes of 12,000 → 15,000 and 60,000 → 72,000 mm³. |
| `node tests/browser/multi-sketch.mjs http://localhost:18414 http://localhost:18432 dist/t360-step-08-4/multi-sketch.png` | **Passed at 1440 × 900.** Verified exact XY feature replay, failed edit recovery, cancellation, persistence, DXF, STEP and native part JSON exchange. |
| `node tests/browser/step-07-hardening.mjs http://localhost:18414 http://localhost:18432` | **Passed.** Verified GD&T transactions, preview reuse, legacy upgrade, retained study snapshots, revision conflicts and account isolation. |
| `node tests/browser/lazy-recovery.mjs http://localhost:18414 http://localhost:18432` | **Passed.** Verified authenticated Dashboard, CAD, GD&T and Reports navigation and recovery. |
| `node tests/browser/step-08-persistence.mjs http://localhost:18414 http://localhost:18432` | **Passed at 1440 × 900.** Verified the picker, Origin and a trusted mesh click, camera transitions and version-3 persistence. |

The new workspace test now initializes its own account storage after the first focused run inherited a prior test's anonymous draft. The first browser run also found that two existing workflows counted the new Origin rows as sketches. Both workflows now target sketch rows by their drawing IDs. [Viewport tests](../../frontend/src/app/solid/viewport.spec.ts) [Workspace tests](../../frontend/src/app/solid/workspace.spec.ts) [Model Browser tests](../../frontend/src/app/solid/model-panels.spec.ts)

In Chromium at 1440 × 900, the new plane regression picked the XZ mesh with trusted pointer input and checked the XY, XZ and YZ camera bases. It verified the same scene, canvas and renderer through preview, edit and Cancel, with the original model pose restored. The version-3 project read matched the initial server state after the previews. The XY feature still replayed at 12,000 mm³, and the test saved, reopened and exported the part. XZ and YZ are camera previews at this gate. Local sketch interaction and exact modeling on those planes remain later gates. [Browser workflow](../../tests/browser/step-08-persistence.mjs)

Logs are under `dist/t360-step-08-4/`. A frontend rollback can use the STEP-08.3 artifact with the v3-aware backend. [Compatibility and rollback](../accounts.md#project-compatibility-and-rollback)

## STEP-08.5 plane-aware sketch interaction

Executed on 2026-12-07 with the same host and tools as STEP-08.4. The isolated Compose project `t360-step085` used PostgreSQL 18.7, frontend port 18415 and Mailpit port 18433. The frontend suites used a clean source copy with 485 locked packages installed from the STEP-08.1 npm cache. [Repository commands](../../README.md#verify)

| Executed check | Observed outcome |
| --- | --- |
| `npm test -- --include src/app/solid/viewport.spec.ts --include src/app/solid/engineering-references.spec.ts --include src/app/solid/workspace.spec.ts --include src/app/dxf/editor.spec.ts --include src/app/dxf/snapping.spec.ts` | **59 tests passed across five files.** Covers signed arc orientation, separate sketch groups, overlapping projections, local dimension dragging, grid orientation, point conversion, inch units, rebasing, pan, cursor zoom, resize and Fit with empty and distant point bounds. |
| `npm test` and `npm run build` | **314 tests passed across 34 files.** The standard production build passed without warnings. The initial bundle was 355.82 kB raw and 101.44 kB estimated transfer. |
| `T360_TEST_DATABASE_URL=… .venv/bin/python -m pytest -q` | **246 passed**, with the same 92 dependency deprecation warnings. The SciPy constraint API produced equivalent local results on XY, XZ and YZ for driving rectangles, fixed, parallel, perpendicular, angular, tangent, concentric, radius and diameter constraints. |
| `docker compose config --quiet`, `docker compose build`, `docker compose up -d --no-build --wait --wait-timeout 120` and `python3 tests/smoke.py http://localhost:18415` | **Passed.** Both images built, the disposable services reached healthy status and routing, assets, API health and protected tolerance analysis passed. |
| Standard Chromium scripts `sketch-regeneration.mjs`, `multi-sketch.mjs`, `step-07-hardening.mjs`, `lazy-recovery.mjs` and `step-08-persistence.mjs` against ports 18415 and 18433 | **Passed.** Verified existing XY modeling, GD&T and route recovery, actual plane picking, rendering of stored XZ and YZ strokes in the standard build, and preservation of saved projects. |
| `node tests/browser/work-plane-sketches.mjs http://localhost:18415 http://localhost:18433` | **Passed with the isolated edit build.** Verified trusted drawing and numeric input on all three planes, dimension selection and dragging, one scene and renderer, unchanged XY solid, version-3 save and reopen, undo and redo, camera restoration, and Cancel after an edited YZ width. |

The trusted pointer workflow starts with the legacy 40 × 30 × 10 mm pad, whose render origin is `(20,15,5)` mm. On each plane it draws a snapped rectangle, drives the width from 40 to 50 mm, preserves the 30 mm height, and adds an exact circle and construction line. It checks cursor-anchored zoom and pan within 1 CSS px, then resizes from 1440 × 900 at pixel ratio 1 to 1280 × 820 at pixel ratio 1.25 and verifies the actual browser and backing-canvas sizes. The saved project carries all three assigned planes, local geometry, and manual dimension placements. The existing pad stays at 12,000 mm³ throughout. [Browser workflow](../../tests/browser/work-plane-sketches.mjs) [Constraint tests](../../tests/backend/test_constraints.py)

During test development, the interaction test had to wait for real canvas hit targets and account for new construction strokes appearing in the selection group. A plane-picker run recorded trusted events outside the viewport. The test now waits for a trusted pointer move inside the viewport and verifies that both click events reach it before checking XZ alignment. [Plane-picking workflow](../../tests/browser/step-08-persistence.mjs)

### Isolated editing build

From a locked frontend install, build the verification bundle with the existing Angular compile-time define. Mount its `browser` output at `/usr/share/nginx/html` in the frontend container of the disposable stack, then run `work-plane-sketches.mjs` against that stack. The standard container build uses the default value `false`. The isolated build exercises local sketch editing while exact extrusion, revolution and holes still require an XY source.

```bash
cd frontend
npm run build -- --define T360_VERIFY_WORK_PLANE_SKETCHES=true --output-path=../dist/work-plane-sketch-test
```

Logs are under `dist/t360-step-08-5/`. The STEP-08.4 frontend and v3-aware server are the rollback pair. [Project rollout](../accounts.md#project-compatibility-and-rollback)

## STEP-08.6 exact backend modeling

Verified on 2026-12-07 with Fedora 42, Python 3.13.13, build123d 0.13.0, OCCT 8.0.1, Node 22.22.0, npm 10.9.4 and Chrome 158.0.8127.107. The disposable Compose project `t360-step086` ran PostgreSQL 18.7 on temporary storage, nginx at `http://localhost:18416` and Mailpit at `http://localhost:18434`. [Repository verification commands](../../README.md#verify)

| Check | Result |
| --- | --- |
| `.venv/bin/python -m pytest -q tests/backend/test_work_plane_solids.py tests/backend/test_work_planes.py` | **94 passed**, eight dependency warnings. Checked independent plane frames, geometry, topology, operand order, unit conversion and invalid recipes. |
| `T360_TEST_DATABASE_URL=… .venv/bin/python -m pytest -q` | **303 passed**, 92 existing dependency deprecation warnings. The worker built and exported selected non-XY through-holes. Reimport reproduced their volumes and world bounds. Both legacy single-sketch endpoints rejected explicit XZ and YZ inputs. |
| `npm ci --offline --cache /home/admin/Documents/repos/T360/dist/t360-step-08-1/npm-cache`, `npm test`, `npm run build` | Installed 485 locked packages into a clean frontend source copy. **314 tests passed in 34 files.** The production build emitted 355.82 kB initial JavaScript and styles, 101.44 kB estimated transfer, with no build warnings. |
| `docker compose config --quiet`, `docker compose build`, `docker compose up -d --no-build --wait --wait-timeout 120`, `python3 tests/smoke.py http://localhost:18416` | Both images built and the services reached ready status. Routing, brand assets, proxied API health and protected tolerance analysis passed. |
| Chromium against the standard build | All five workflows passed. The version-3 fixture reopened a saved XZ rectangular pad and a YZ circular pad. Selecting each entry in Feature history displayed the correct volume in Properties and returned the signed world bounds listed below. The legacy XY pad still displayed 12,000 mm³. |
| Chromium against the isolated sketch-editing build | The final regression passed twice in fresh browser sessions. It exercised trusted input, width edits, snapping, pan, zoom, Fit, resize, Cancel and save/reopen on all three planes. Profile extrusion in this UI remained gated on XZ and YZ. |

The native XY rectangular pad, pad with an inner circle, circular pad, drilled pad and 77° revolution were replayed on the same host before and after the change. SHA-256 digests of the complete sorted JSON preview matched in all five cases, including face and edge IDs, mesh coordinates, measurements and provenance. [API parity and worker tests](../../tests/backend/test_solids.py)

### Measured kernel geometry

The blocks below use millimeters. The tests enforce absolute world-bound errors of at most `1e-7 mm` per coordinate and compare volumes and areas with relative tolerance `1e-8` and absolute tolerance `1e-5` in their respective units. [Exact tests](../../tests/backend/test_work_plane_solids.py)

| Fixture | Measured on XY | Measured on XZ | Measured on YZ |
| --- | --- | --- | --- |
| 100 × 60 × 10 rectangular pad | Bounds `(0,0,0)…(100,60,10)` | Bounds `(0,−10,0)…(100,0,60)` | Bounds `(0,0,0)…(10,100,60)` |
| Radius 10, depth 15 circular pad | Bounds `(10,20,0)…(30,40,15)` | Bounds `(10,−15,20)…(30,0,40)` | Bounds `(0,10,20)…(15,30,40)` |
| 360° annular revolution | Bounds `(−20,0,−20)…(20,30,20)` | Bounds `(−20,−20,0)…(20,20,30)` | Bounds `(−20,−20,0)…(20,20,30)` |
| Radius 5 through-hole in the 240,000 mm³ block | **236,858.407346 mm³**. Openings at `(50,−30,0)` and `(50,−30,40)`. | **235,287.611020 mm³**. Openings at `(50,0,20)` and `(50,−60,20)`. | **232,146.018366 mm³**. Openings at `(0,−30,20)` and `(100,−30,20)`. |

On every plane the rectangular pad measured **60,000 mm³** and **15,200 mm²**, the circular pad **4,712.388980 mm³** and **1,570.796327 mm²**, and the annular revolution **28,274.333882 mm³** and **7,539.822369 mm²**. The tests inspected analytic cylindrical faces and circle rims, then drilled separate inch-unit blocks that straddled each sketch plane. The 65° asymmetric sweep of an inch-unit profile used an oblique, offset axis. In both endpoint orders it matched an independently rotated XY reference in bounds, area and volume. Cutting either solid from the other left at most `1e-5 mm³`. Interior and exterior witness points exchanged sides when the axis was reversed.

The XY base and XZ upright produced one **90,000 mm³** union, a **10,000 mm³** intersection and differences of **50,000** and **30,000 mm³** in the two operand orders. A YZ-owned finishing recipe resolved the selected world edge on an earlier XZ pad for both fillet and chamfer. Replacing the edge ID with a stale value returned `unresolved_edge` with the correct owner and feature ID. These are kernel checks. Interactive cross-plane driving edits, stale-response handling and failure recovery belong to STEP-08.7.

### Browser commands and stage scope

Run the first five commands against the standard images. For the sixth, use the isolated editing build described above. Each workflow uses a disposable verified account.

```bash
node tests/browser/sketch-regeneration.mjs http://localhost:18416 http://localhost:18434
node tests/browser/multi-sketch.mjs http://localhost:18416 http://localhost:18434 dist/t360-step-08-6/multi-sketch.png
node tests/browser/step-07-hardening.mjs http://localhost:18416 http://localhost:18434
node tests/browser/lazy-recovery.mjs http://localhost:18416 http://localhost:18434
node tests/browser/step-08-persistence.mjs http://localhost:18416 http://localhost:18434
node tests/browser/work-plane-sketches.mjs http://localhost:18416 http://localhost:18434
```

The first isolated sketch run timed out waiting for the initial 40 mm YZ width. A diagnostic run timed out waiting for an XZ grid snap. The original fixture clicked after a canvas hit test or the presence of any snap marker. The updated fixture waits for the rendered marker at the intended world position before sending the drawing click. Both passing runs retained the exact 40 → 50 mm width, 30 mm height, saved local coordinates and camera assertions. [Sketch workflow](../../tests/browser/work-plane-sketches.mjs) [Saved-feature workflow](../../tests/browser/step-08-persistence.mjs)

The production changes are in `backend/app/solid_kernel.py` and the axis-validation message in `backend/app/solid_models.py`. The new test file is `tests/backend/test_work_plane_solids.py`. API and browser regressions were updated in `tests/backend/test_solids.py`, `tests/browser/step-08-persistence.mjs` and `tests/browser/work-plane-sketches.mjs`. Documentation updates are in `ADR.md`, `ARCHITECTURE.md`, `PROJECT_PLAN.md`, `README.md`, `docs/accounts.md`, `docs/cad-workspaces.md`, `docs/work-plane-coordinate-system.md` and this report. The stage preserves the existing files, endpoints, request and result fields, project storage formats, dependency versions and worker limits.

Retain the STEP-08.6 backend when rolling back a frontend that has opened non-XY feature histories. Older v3-aware backends can preserve the project but will reject a rebuild of those features. The standard build keeps sketch and profile authoring on XY while the cross-plane regeneration, interoperability and release gates are pending. Test logs, the XY preview digests, measured kernel results and the Chromium capture are under `dist/t360-step-08-6/`. [Project rollback](../accounts.md#project-compatibility-and-rollback)

## STEP-08.7 cross-plane operations and regeneration

This checkpoint uses the existing ordered feature history and full-history worker. The test part stores its YZ drill sketch first, followed by the XZ upright and XY base. Both pads have an entity named `outline`. Resolving geometry by sketch ID and solid operands by earlier feature ID yields the following acceptance values. [Kernel regression](../../tests/backend/test_work_plane_solids.py) [Browser regression](../../tests/browser/work-planes.mjs)

| Part operation or edit | Verified result |
| --- | --- |
| 100 × 60 × 10 mm base and 100 × 40 × 10 mm upright | 60,000 and 40,000 mm³. Intersection 10,000 mm³. Union is one solid of 90,000 mm³ and 21,800 mm². |
| Move the free base edge from Y = −60 to −80 mm | Union 110,000 mm³. The edge at Y = 0 stays fixed. |
| Raise the upright from Z = 40 to 50 mm | Union 120,000 mm³, from `(0,−80,0)` to `(100,0,50)` mm. |
| Drill from local YZ center `(−30,5)` with radius 3 mm | The circle fits inside the base across its full 100 mm width along X. Removed volume is `900π` mm³. Remaining volume is 117,172.566612 mm³. |
| Reduce the base depth to 15 or 16 mm | The bore missed both plates. Finish identified the drill feature and source sketch, kept the saved document and displayed mesh, and kept the edit open. Cancel recovered the first failed candidate. A corrected dimension recovered the second. |
| Correct the depth to 90 mm | Union before drilling is 130,000 mm³. The corrected drilled solid measured 127,172.566612 mm³. Changing the unused reference sketch's height from 20 to 30 mm, toggling its visibility and selecting another sketch retained the same mesh and issued zero model requests. |

The developer's focused checks passed 21 Angular tests in the modeling identity, solid workspace and sketch transaction specs, and 55 exact-kernel tests. The tester's full frontend run passed **320 tests in 35 files** and the production build produced 355.82 kB initial output (101.43 kB estimated transfer). PostgreSQL-backed pytest passed **304 tests**, with 92 dependency deprecation warnings. Local integration evidence is under `dist/t360-step-08-7/`.

The standard Compose images built and passed the HTTP smoke check on `http://localhost:18417`, with Mailpit on port 18435. The five passing standard Chromium workflows were `sketch-regeneration.mjs`, `multi-sketch.mjs`, `step-07-hardening.mjs`, `lazy-recovery.mjs` and `step-08-persistence.mjs`. These include the XY authoring guard, renderer and camera continuity, earlier XY volumes, account isolation, historical engineering references and v3 reopen. [Standard persistence workflow](../../tests/browser/step-08-persistence.mjs)

During recovery of the disposable stack, the first isolated browser run timed out at login because nginx could not resolve the backend. A subsequent start used port 8080 for the backend's public origin while the browser was on port 18417. Registration correctly returned `403 csrf_failed`. Use the same project, environment and origin for every service when starting the verification build. [Development configuration](../accounts.md#start-with-compose-and-a-local-inbox)

After recreating the test frontend against the healthy backend and checking both API health and auth configuration, **both isolated browser workflows passed** on 2026-12-08. The 1440 × 900 bracket run verified the values above against kernel responses, checked the displayed volumes and collected zero browser runtime errors. The sketch workflow covered native drawing, snapping, annotation dragging, camera controls, undo/redo, save/reopen and Cancel on all three planes. The tester then took down the isolated stack. The initial offline npm installation also encountered a sandbox `EPERM` starting esbuild. The approved retry installed 485 packages from the existing lockfile and cache. [Bracket workflow](../../tests/browser/work-planes.mjs) [Sketch workflow](../../tests/browser/work-plane-sketches.mjs)

| Assignment | Implementation or evidence |
| --- | --- |
| Configured `developer` agent (`gpt-6.2-sol`, high) | Implemented scoped model/STEP guards, document-specific display selection, staged validation and verification-build feature authoring. Added the modeling-signature, kernel and browser regressions and ran the focused suites. |
| Configured `tester` agent (`gpt-6-luna`, low) | Ran locked npm installation, `npm test`, `npm run build`, PostgreSQL-backed `.venv/bin/python -m pytest -q`, Compose, HTTP smoke and the seven Chromium workflows. Built the isolated bundle with `npm run build -- --define T360_VERIFY_WORK_PLANE_SKETCHES=true` and a separate output directory. |
| Coordinator | Reviewed operation order, units, world bounds, the analytic bore volume, scope and session identity checks, the passing logs and the remaining release gates. |

The production changes are in `frontend/src/app/solid/workspace.ts`, `frontend/src/app/dxf/sketch-edit-session.ts` and `frontend/src/app/dxf/sketch-editor.ts`. New regressions are in `frontend/src/app/solid/part-model.spec.ts` and `tests/browser/work-planes.mjs`. Existing coverage was extended in `frontend/src/app/solid/workspace.spec.ts`, `tests/backend/test_work_plane_solids.py`, `tests/browser/work-plane-sketches.mjs` and `tests/browser/step-08-persistence.mjs`. Documentation was updated in `ADR.md`, `ARCHITECTURE.md`, `PROJECT_PLAN.md`, `docs/cad-workspaces.md` and this report. The implementation uses the existing worker, dependencies and model and persistence schemas. [Development handoff](../../PROJECT_PLAN.md#development-handoff)

## STEP-08.8 engineering interoperability

The engineering workflow uses the owner sketch’s local geometry for measurements, tolerances and annotation references. The viewport transforms annotation leaders and projected labels through that same sketch’s frame. The solid worker supplies world bounds and exact properties. The local measurement signature keeps its existing meaning, so historical study snapshots remain readable. [Coordinate contract](../work-plane-coordinate-system.md#engineering-and-file-coordinates) [CAD study workflow](../cad-tolerance-workflow.md)

The exchange regression uses a v3 project with an XY base, XZ upright and YZ circular pad. It exports the XZ sketch in local DXF coordinates, imports that geometry on YZ, and cancels a separate import inside a new XZ sketch. It compares the exported and reimported native part, including the preserved feature order and the original project’s studies. It checks the XZ and YZ STEP files against exact world properties and requires that each reconstruct one valid solid. [Chromium workflow](../../tests/browser/step-08-engineering.mjs) [Exact geometry tests](../../tests/backend/test_work_plane_solids.py)

The test environment used Node 22.22.0, npm 10.9.4, Python 3.13.13, Chrome 158.0.8127.107, PostgreSQL 18.7 and Compose 5.1.2 through Podman. The source was `d55ab5e`, which contains the implementation in `2712ace`. The Compose test project `t360-step088` used temporary database storage, the application on port 18418 and Mailpit on port 18436. Evidence files are under `dist/t360-step-08-8/`.

| Check | Command and result |
| --- | --- |
| Locked dependencies | From `frontend`, `npm ci` succeeded online after the offline cache lacked `zod-to-json-schema`. The install output reported 13 advisories (10 moderate, 2 high and 1 critical). This run records the installer report. Advisory attribution requires a current dependency audit. |
| Frontend tests | From `frontend`, `npm test` passed 322 tests in 35 files. |
| Frontend builds | `npm run build` and `npm run build -- --define T360_VERIFY_WORK_PLANE_SKETCHES=true --output-path=/home/admin/Documents/repos/T360/dist/t360-step-08-8/verify-build` both passed. |
| Compose and smoke | `docker compose build` and `docker compose up -d --no-build --wait` passed with the disposable override. An approved retry resolved a read-only Podman runtime directory. `python3 tests/smoke.py http://localhost:18418` passed. |
| Backend tests | `.venv/bin/python -m pytest -q` with `T360_TEST_DATABASE_URL` pointing to the disposable PostgreSQL instance passed 311 tests with 146 deprecation warnings. |
| Standard Chromium | `node tests/browser/<script>.mjs http://localhost:18418 http://localhost:18436` passed for `sketch-regeneration`, `multi-sketch`, `step-07-hardening`, `lazy-recovery` and `step-08-persistence`. The tests checked the original driven-edit volumes, legacy study and project compatibility, unchanged XY authoring, and v3 reopen with saved XZ and YZ features. |
| Three-plane Chromium | `work-planes.mjs` and `work-plane-sketches.mjs` passed against the verification build. They reproduced the 90,000 → 110,000 → 120,000 mm³ bracket edits, the YZ bore, rejected candidate recovery, and pointer, grid and annotation interactions on all three planes. |
| Engineering Chromium | `node tests/browser/step-08-engineering.mjs http://localhost:18418 http://localhost:18436` passed at 1440 × 900 CSS pixels against the verification build. It verified three pinned study sources, historical results and stale-source rejection, GD&T projection and preview reuse, both DXF entry points, exact selected STEP, native JSON and project reopen. Browser runtime errors were empty. |

| Engineering check | Observed result |
| --- | --- |
| Intrinsic sketch geometry | The same circle measured 20 mm in diameter on XY, XZ and YZ. The local measurement signatures matched across planes. |
| Tolerance stack | `50 ±0.20 − (30 ±0.10) − (19.5 ±0.05)` mm produced nominal **0.50 mm**, worst case **[0.15, 0.85] mm**, and RSS half-width **0.229129 mm**. Independent uniform deviations, seed **42**, and **10,000** samples against **[0.30, 0.70] mm** accepted **8,653 samples (86.53%)** on each plane. Saved studies retained their earlier revisions after annotation changes. |
| GD&T | Created and staged a datum, ordered reference frame and position control separately for each plane. Apply advanced the owner sketch revision, Cancel restored the committed record set, and reopening preserved the records. The six world leader starts matched `(40,20,0)`, `(40,0,20)` and `(0,40,20)` mm in pairs. The annotation-only changes issued zero additional model requests. |
| Selected XZ STEP | Reimport produced one valid solid at **40,000 mm³** and **10,800 mm²**, with world bounds `(0,−10,0)` to `(100,0,40)` mm. Positive depth extended toward −Y. |
| Selected YZ STEP | Reimport produced one valid solid at **1500π mm³** and **500π mm²**, with world bounds `(0,20,10)` to `(15,40,30)` mm. Positive depth extended toward +X. |
| DXF and native JSON | Local DXF carried the XZ geometry, units, entity identities and supported dimension placement. Import on YZ created an independent sketch, and canceled imports left the working part unchanged. Native v3 JSON preserved local geometry, units, planes, IDs, constraints, annotations, feature ownership and order in a separate project. |

The engineering test first submitted a second datum before the form and staged records had settled after Cancel. The corrected workflow verifies the actual typed value and waits for each validated record before applying or canceling. It widens the camera to verify projected labels outside the initial YZ solid's fitted view and checks all six leader anchors in world coordinates. A subsequent run hit Chromium's network response cache while reading a STEP mesh. The test now captures the properties from the actual import response when it arrives in the browser. The original failure logs are retained.

Production changes for this gate are in `frontend/src/app/solid/workspace.ts` and its template, `frontend/src/app/dxf/dxf-exchange.ts`, `sketch-edit-session.ts`, `sketch-editor.ts`, `geometry-panel.ts` and its template, the CAD analysis draft and feature panel, and the GD&T workspace template. Backend changes are in `backend/app/dxf/api.py`, `backend/app/dxf/service.py` and `backend/app/cad_analysis.py`. The existing project and kernel contracts carry the plane and selected feature. The existing project envelopes, database schema and dependency lockfiles suffice for this gate.

Focused coverage was added or expanded in `tests/backend/test_work_plane_engineering.py`, `test_work_plane_solids.py`, `test_dxf.py`, `tests/browser/step-08-engineering.mjs`, `multi-sketch.mjs`, and the Angular CAD draft and workspace specs. [Development handoff](../../PROJECT_PLAN.md#development-handoff)

The implementation developer used `gpt-6.2-sol` with high reasoning. After removal of the repository agent templates, a verifier explicitly assigned `gpt-6-luna` with low reasoning ran the frontend checks and independently reviewed the backend and Chromium results. A developer assigned `gpt-6.2-sol` with high reasoning corrected and reran the engineering test. The coordinator handled the isolated stack approvals and reviewed the geometry, source scope and results.

The standard build offers XY authoring and local DXF export for saved sketches on any principal plane. The all-plane authoring tests used the isolated build. GD&T validation is structural, and CAD tolerance analysis uses one sketch per study. STEP-08.9 covers the full bracket creation and release rehearsal. The coordinator took the temporary stack down after the final engineering pass. `git diff --check c9ede32` and `node --check tests/browser/step-08-engineering.mjs` passed.

## STEP-08.9 mechanical benchmark and release verification

The mechanical benchmark starts in a new empty project and builds independent XY and XZ plates with the existing sketch tools. The base keeps its edge at world Y = 0 when its depth increases to 80 mm. The upright keeps its bottom at world Z = 0 when its height increases to 50 mm. The solids overlap by 10,000 mm³ throughout the edit sequence.

The final union has a 1,200 mm² L-shaped cross-section in YZ. Its 260 mm perimeter includes the two inside edges, and this section extends through 100 mm in X. The expected exact volume is 120,000 mm³ and the surface area is 2 × 1,200 + 100 × 260 = 28,400 mm². World bounds distinguish the negative-Y base and XZ extrusion from a reflected solid with the same volume. [Coordinate contract](../work-plane-coordinate-system.md#exact-solid-construction)

The release check ran on 2026-12-08 against `3697121` plus the benchmark changes. It used Node 22.22.0, npm 10.9.4, Python 3.13.13, Chromium 158, Docker Compose 5.1.2 through Podman and PostgreSQL 18.7. The disposable Compose project `t360-step08-9` used a temporary database, application port 18419 and Mailpit port 18437. Evidence is under `dist/t360-step-08-9/`.

| Check | Command and result |
| --- | --- |
| Frontend | In `frontend`, `npm ci --offline` installed 485 packages. `npm test -- --watch=false` passed 322 tests across 35 files. `npm run build` passed, as did the separate build with `--define T360_VERIFY_WORK_PLANE_SKETCHES=true` and output in `dist/t360-step-08-9/verify-build`. A repeat of the install for logging hit a sandbox `EPERM` when starting esbuild. The offline install output does not provide a fresh advisory audit. |
| Backend | `.venv/bin/python -m pytest -q` using `T360_TEST_DATABASE_URL` on disposable PostgreSQL passed 311 tests, with 146 dependency deprecation warnings. |
| Compose and smoke | `docker compose build` and `docker compose up -d --no-build --wait` passed with the test override. `python3 tests/smoke.py http://localhost:18419` passed. |
| Standard Chromium | `node tests/browser/<script>.mjs http://localhost:18419 http://localhost:18437` passed for `sketch-regeneration`, `multi-sketch`, `step-07-hardening`, `lazy-recovery` and `step-08-persistence`. The standard build retains XY authoring and reopens supported XZ and YZ parts. |
| Mechanical Chromium | `node tests/browser/work-planes.mjs http://localhost:18419 http://localhost:18437 benchmark` and the same command with `seeded` passed at 1440 × 900. The empty-project case retained one scene, renderer and canvas through CAD modes and recorded zero runtime errors. The seeded case also checked a YZ through-hole, failed Finish Sketch, Cancel, correction and solid preview reuse. |
| Sketch and engineering Chromium | `work-plane-sketches.mjs` and `step-08-engineering.mjs` passed against the three-plane build. The tests verified drawing, snapping, zoom, resize, annotations, tolerance, source revision guards and file exchange. The seeded tolerance study again measured 0.50 mm nominal and 86.53% simulated yield. |
| Rollback rehearsal | `bash dist/t360-step-08-9/test-stack.sh rollback-release` passed. It used `pg_dump -Fc` and `pg_restore --exit-on-error` to restore the temporary source database into a separate disposable database. The retained v3-aware backend accepted v1 and v2 reads and updates on compatible XY rows. Both older formats received `409 project_payload_version_conflict` for reads and current-revision writes against the v3 row, and a second account received 404. The v3 project and its saved YZ study survived, with the source rows unchanged. The restored v3 part replayed at 90,000 mm³ with bounds `(0,−60,0)` to `(100,0,40)` mm. |

The model-pinned developer (`gpt-6.2-sol`, high) implemented the empty-project scenario in `tests/browser/work-plane-bracket.mjs`, wired it into `tests/browser/work-planes.mjs` and ran both scenarios. The model-pinned tester (`gpt-6-luna`, low) ran the locked install, both builds, the full suites and the release verification. The coordinator reviewed the analytic part properties, test assertions and rollout boundary. `git diff --check` and `node --check` on both browser files passed.

The rehearsal needed corrections to its synthetic SMTP settings, old payload fixtures and second account's CSRF initialization. The final run restored a fresh database and compared the source project and study rows after the checks. It used v1 and v2 requests against the retained backend. The disposable containers and temporary databases were removed after verification. A rollback to a pre-v3 backend still requires a write block or an isolated database. [Rollback procedure](../accounts.md#rollback-after-version-3-writes)

The verified three-plane build can create and edit XY, XZ and YZ sketches. The standard build offers XY authoring while the owner reviews the release. The tests verify matching right-handed frames, signed exact solid orientation, cross-plane extrusion, Booleans and through-holes, parametric replay, save and reopen, legacy XY compatibility, and continued GD&T and tolerance analysis. The verification gate passed. Release approval and a smoke check of the enabled standard build precede STEP-09.

### Standard-build authoring release

After owner approval, the standard Angular build uses the account configuration returned by the backend. The additive `principal_work_planes` field on `GET /api/auth/config` enables XZ and YZ authoring only when it is `true`. A backend that omits the field or returns `false` keeps XY authoring and the XZ/YZ camera previews. The test-only Angular define was removed. The existing project envelopes, exact geometry, authentication and database schema apply to both modes. [Workspace guide](../cad-workspaces.md) [Compatibility decision](../../ADR.md#compatibility-and-rollback)

Release verification used Node 22.22.0, npm 10.9.4, Python 3.13.13, PostgreSQL 18.7, Chrome 158 and Compose 5.1.2 through Podman. It ran against the standard production images on the disposable `t360-step08-release` stack at `localhost:18420`, with Mailpit on port 18438. Logs are under `dist/t360-step-08-release/`.

| Check | Command and observed result |
| --- | --- |
| Frontend | The cached `npm ci --offline` install completed. `npm test -- --watch=false` passed 324 tests across 35 files and plain `npm run build` passed. |
| Backend | `.venv/bin/python -m pytest -q` with `T360_TEST_DATABASE_URL` pointing to disposable PostgreSQL passed 313 tests with 146 dependency deprecation warnings. |
| Compose and smoke | `docker compose build` and `docker compose up -d --no-build --wait` passed with the disposable override. `python3 tests/smoke.py http://localhost:18420` passed. Escalated execution resolved local network and Chrome startup restrictions. |
| Standard CAD browser | `step-08-persistence.mjs` verified that the plane picker, Model Browser Origin and trusted viewport picking enter the correctly aligned sketch on the updated backend. Cancel restored the original camera, selection and saved data. `work-planes.mjs` passed the empty-project and seeded bracket scenarios on the standard build. `work-plane-sketches.mjs` and `step-08-engineering.mjs` passed three-plane editing, constraints and interoperability. |
| Remaining browser regressions | `sketch-regeneration.mjs`, `multi-sketch.mjs`, `step-07-hardening.mjs` and `lazy-recovery.mjs` passed, for nine standard-build scenarios in total. |
| Previous-backend fallback | `node tests/browser/step-08-persistence.mjs http://localhost:18420 http://localhost:18438 legacy` passed with the current production frontend and the pre-capability v3-aware backend image. Its config omitted `principal_work_planes`. XY opened Sketch while XZ and YZ opened camera previews. Reopen, accepted legacy operations, downgrade protection and saved XZ/YZ solid replay passed. |

Two previous assertions in `sketch-regeneration.mjs` depended on the old XY-only empty hint. The test now checks the CAD mode, empty browser and visible project state directly. The first sketch run also timed out waiting for the exact YZ driving width of 40 mm. The same timeout had occurred before release, and the instrumented rerun passed without changing the dimension targets or production geometry code. The root cause of that intermittent timeout remains unconfirmed.

The first previous-backend run delivered the trusted mouse press and release to the page outside the viewport. The persistence test now checks the canvas bounds after rendering and retries only when both events miss the viewport and the picker remains untouched. The final run required real canvas input and the exact XZ preview camera frame.

The implementation and browser corrections were assigned to the model-pinned developer (`gpt-6.2-sol`, high). The separate verifier (`gpt-6-luna`, low) ran the host frontend suite and build and reviewed the integration evidence. The coordinator reviewed the capability boundary and ran the isolated Docker and Chromium commands that required approved local access. Both final persistence runs and `git diff --check` passed, and the disposable stack was removed.

## STEP-08 acceptance fixtures

The table lists the analytical targets for STEP-08. The dated stage reports above record which checks have run. [Stage sequence](../../PROJECT_PLAN.md#step-08--principal-xy-xz-and-yz-work-planes) [Numerical tolerances](../work-plane-coordinate-system.md#numerical-gates)

| Fixture | Required evidence |
| --- | --- |
| A. Shared coordinate data | Use the same JSON basis, signed positions and directions, units and inverse fixtures in frontend and backend. Verify determinant +1, distance and angle preservation, rejected invalid rays, and a nonzero render origin. |
| B. Rectangular pad | Positive 10 mm extrusion of a local 100 × 60 mm rectangle gives 60,000 mm³ and 15,200 mm² on each plane. XY bounds `(0,0,0)` to `(100,60,10)`. XZ bounds `(0,−10,0)` to `(100,0,60)`. YZ bounds `(0,0,0)` to `(10,100,60)`. |
| C. Exact circular pad | Local center `(20,30)`, radius 10 mm and depth 15 mm give `1500π` mm³. Expected XY bounds `(10,20,0)` to `(30,40,15)`, XZ `(10,−15,20)` to `(30,0,40)`, and YZ `(0,10,20)` to `(15,30,40)`. Check an analytic cylindrical face and its axis. |
| D. Revolve | A 10 to 20 mm radial profile spanning 30 mm along local V gives `9000π` mm³ on every plane. XY bounds `(−20,0,−20)` to `(20,30,20)`. XZ and YZ bounds `(−20,−20,0)` to `(20,20,30)`. Compare an asymmetric partial revolution's world orientation to the rigidly transformed XY result. |
| E. Mechanical L-bracket | Verify the benchmark sequence below through browser input, exact kernel results and persistence. |
| F. Through-holes | A block spanning `X[0,100]`, `Y[−60,0]`, `Z[0,40]` has 240,000 mm³. Radius 5 mm cuts at local `(50,−30)` on XY, `(50,20)` on XZ and `(−30,20)` on YZ leave 236,858.407346, 235,287.611020 and 232,146.018366 mm³ respectively. Check both openings, axis direction and tools spanning both sides of the originating plane where applicable. |
| G. Booleans | The independent 60,000 and 40,000 mm³ bracket plates overlap by 10,000 mm³. Union and intersection yield 90,000 and 10,000 mm³. The differences yield 50,000 mm³ (base minus upright) and 30,000 mm³ (upright minus base). Verify world bounds, validity and earlier operands. |
| H. Driving constraints | Edit horizontal and vertical driving dimensions on all three planes. Solve supported radial, angular, coincidence, tangency and alignment constraints locally. Reopen and verify the edited geometry and preserved construction records. |
| I. Pointer and renderer | Use trusted Chromium pointer and numeric field input for each frame. Verify active-plane CSS-pixel conversion, snaps, annotation selection and dragging, pan, zoom anchor, Fit, resize and camera restoration. Capture scene, renderer and canvas identity and use a nonzero render origin. |
| J. Invalid rebuild | Reproduce a failing dependent operation. Verify a feature-specific error, the last valid committed solid and document, then both Cancel and successful correction/retry. Reject stale or wrong-scope rebuild responses. |
| K. Native persistence | Verify account and project switching, save, refresh, valid reopen, draft export/import, duplicate, dependency-safe delete, undo/redo, revision conflicts and failed-save recovery. Rehearse mixed-version reads/writes and rollback on a restored copy. |
| L. Legacy migration | Use the original unversioned STEP-07 fixture. Verify deterministic XY default, no rewrite on read, unchanged IDs, constraints, GD&T and historical study, exact 12,000 → 15,000 mm³ edit, explicit upgrade, and v3 reopen after adding XZ/YZ. Try an old v2 save at the current server revision. |
| M. Annotations | Apply and cancel separate GD&T edits rooted on each plane. Verify local placement and projected world position, revision freshness, saved records and solid preview reuse. |
| N. Tolerance analysis | For `50 ±0.20 − (30 ±0.10) − (19.5 ±0.05)` mm expect nominal 0.50 mm, worst case `[0.15,0.85]` mm and RSS half-width 0.229129 mm with independent terms. Compare equivalent local extraction across planes. Record Monte Carlo distribution, seed, sample count, specification limits and yield. |
| O. Validation and limits | Check invalid planes, coordinates, units and references, preserved API and worker resource caps, safe handling of near-parallel rays and blocked authoring against incompatible backend builds. |

### Mechanical L-bracket

| Phase | Exact target | STEP-08.9 Chromium evidence |
| --- | --- | --- |
| XY base | Local X `0…100`, local Y `−60…0`, depth 10 mm. Volume 60,000 mm³ and world bounds `(0,−60,0)` to `(100,0,10)`. | Passed from an empty project through trusted pointer input and exact-point entry. |
| XZ upright | Local `(0,0)` to `(100,40)`, depth 10 mm toward −Y. Volume 40,000 mm³ and bounds `(0,−10,0)` to `(100,0,40)`. | Passed and retained independent sketch and feature IDs. |
| Union | Overlap 10,000 mm³. One valid solid of 90,000 mm³, area 21,800 mm² and bounds `(0,−60,0)` to `(100,0,40)`. | Passed exact intersection and union checks. |
| Base and upright edits | Anchor the base edge at `Y=0` and upright edge at `Z=0`, with both extrusions 10 mm deep. Set the base sketch depth to 80 mm and verify 110,000 mm³. Then set upright height to 50 mm and verify 120,000 mm³ and bounds `(0,−80,0)` to `(100,0,50)`. | Passed trusted selection and replacement of the driving values. Each replay preserved feature ownership and order. |
| YZ, Cancel and reopen | Finish an unrelated YZ reference sketch, cancel a proposed upright height of 70 mm, then save/refresh/reopen. Check committed height 50 mm, unchanged 120,000 mm³, all plane IDs, constraints, sketch IDs and ordered recipes. | Passed. The YZ sketch and Cancel issued no additional model requests. A post-reopen edit to 55 mm and return to 50 mm both replayed successfully. |
| STEP and DXF | Reimport the exact selected bracket STEP and check validity, volume, area and world orientation. Export the selected XZ sketch's local DXF and round-trip it as a new sketch on an explicitly selected plane. | Passed. STEP reimport gave one valid solid at 120,000 mm³ and 28,400 mm² with signed bounds intact. The local XZ DXF imported as an independent YZ sketch. |

The STEP-08.7 Chromium scenario starts from a saved bracket and exercises cross-plane edits and recovery. The STEP-08.9 benchmark adds empty-project creation, exchange and reopen. Both scenarios use the shared Chromium harness and the isolated three-plane bundle. [Browser entry point](../../tests/browser/work-planes.mjs) [Empty-project implementation](../../tests/browser/work-plane-bracket.mjs) [Release evidence](#step-089-mechanical-benchmark-and-release-verification)
