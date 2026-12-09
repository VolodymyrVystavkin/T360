# T360

A full-stack engineering workspace built with **Angular 21 + Angular Material** and **Python FastAPI**. Define a signed dimensional stack, compare worst-case and RSS bounds, and run reproducible Monte Carlo simulations. Results include a histogram, simulated yield, central 95% sample interval, engineering guidance, and JSON export.

The engineering guidance is deterministic and based on calculation results. Sign in with a verified email to use CAD Workspace at `/cad` and save private multi-sketch parts, ordered 3D feature histories and tolerance studies in PostgreSQL. The existing viewport supports independent XY sketches and exact cross-sketch feature replay. [CAD workspace guide](docs/cad-workspaces.md) [Project compatibility and rollout](docs/accounts.md#project-compatibility-and-rollback)

Version-3 projects and native part files preserve all three principal work planes. The standard CAD workspace supports sketching and modeling on XY, XZ and YZ with a compatible backend. Select a saved feature in the Model Browser to display its exact solid and world bounds. Export a selected sketch as local 2D DXF or a selected solid as exact STEP in world coordinates. [CAD workspace guide](docs/cad-workspaces.md) [Coordinate contract](docs/work-plane-coordinate-system.md)

## Run locally

Prerequisites: Node.js 22.12+ (22 LTS recommended), npm 10+, Python 3.13, and Git. Docker Compose is optional. Angular's supported Node versions are documented at https://angular.dev/reference/versions.

From the repository root:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r backend/requirements-dev.txt
.venv/bin/alembic -c backend/alembic.ini upgrade head
python -m uvicorn app.main:app --app-dir backend --reload --host 127.0.0.1 --port 8000
```

In a second terminal:

```bash
cd frontend
npm ci
npm start
```

Configure PostgreSQL and SMTP before starting the native stack. Open **http://localhost:4200/login**. The Angular development proxy forwards `/api` to `127.0.0.1:8000`. Interactive API documentation is available at **http://localhost:8000/docs**. [Accounts and personal projects](docs/accounts.md)

## Docker

With Docker Engine and Compose v2.24.4+ installed:

```bash
docker compose config --quiet
docker compose up --build -d --wait
docker compose logs -f
docker compose down
```

Open **http://localhost:8080** for the public T360 landing page and its clearance demo. Choose **Launch T360** to sign in to the workbench. The local verification and password reset inbox is at **http://localhost:8025**. Compose loads the inbox settings automatically. The frontend forwards `/api` to FastAPI and PostgreSQL stores accounts and projects in the `postgres-data` volume. [Production setup](docs/accounts.md#production-configuration)

## Verify

```bash
.venv/bin/python -m pytest -q
cd frontend
npm ci
npm test
npm run build
cd ..
docker compose build
# With Compose running, verify the UI server and proxied API:
python3 tests/smoke.py http://localhost:8080
```

Run the browser regression for CAD layout, driven sketches, project creation and saving, revision conflicts, and account email with Node 22 and Chrome or Chromium against a disposable development stack with Mailpit. Set `CHROME_BIN` if your browser executable is named differently from `google-chrome`.

```bash
node tests/browser/sketch-regeneration.mjs http://localhost:8080 http://localhost:8025
node tests/browser/multi-sketch.mjs http://localhost:8080 http://localhost:8025
node tests/browser/step-07-hardening.mjs http://localhost:8080 http://localhost:8025
node tests/browser/lazy-recovery.mjs http://localhost:8080 http://localhost:8025
node tests/browser/step-08-persistence.mjs http://localhost:8080 http://localhost:8025
```

The multi-sketch run checks cross-sketch holes, driving dimensions, failed rebuilds, save and reopen, and native JSON, DXF and STEP exchange. Supply a fourth argument ending in `.png` to capture the verified 1440 × 900 workspace.

The hardening run verifies GD&T authoring and upgrades a legacy project with a historical study. Use `gdt` or `legacy` after the Mailpit URL to run one workflow. The lazy recovery run exercises missing bundles against the production Nginx configuration. The STEP-08 persistence run covers v3 part import, save, format protection, reopen and export.

With the standard application build running on the disposable stack, run the principal-plane mechanical benchmark and its seeded recovery case.

```bash
node tests/browser/work-planes.mjs http://localhost:8080 http://localhost:8025
```

Pass `benchmark` or `seeded` after the Mailpit URL to run one case. Use the same stack for `work-plane-sketches.mjs` and `step-08-engineering.mjs`. [Release verification](docs/testing/step-08-verification.md#standard-build-authoring-release)

Run the responsive review on the same disposable stack. It renders the requested desktop and touch viewports in Chromium and saves original PNGs and measured layout data. Run with `before` against the baseline build and `after` against the current build.

```bash
node tests/browser/responsive-layout.mjs http://localhost:8080 http://localhost:8025 dist/responsive-review after
```

The Angular production output is `frontend/dist/frontend/browser`. Backend tests cover formulas, signed coefficients, zero variation, repeatability, distribution statistics, histogram conservation, yield, API responses, and input rejection. Frontend tests cover rendering, HTTP payloads, results, error recovery, and invalid specifications.

## Repository

```text
frontend/                 Angular 21 standalone application, Material UI, unit tests
backend/app/              FastAPI API, validated schemas, calculation service
backend/migrations/       Alembic migrations for accounts and project storage
backend/requirements*.txt  Backend runtime and development dependencies
tests/backend/            Python unit and API tests
tests/compose.ci.yaml      Container CI override without host port bindings
docs/                     Model assumptions and API reference
compose.yaml              App and PostgreSQL deployment
compose.override.yaml     Loopback development settings and local mail inbox
.github/workflows/blank.yml  Self-hosted Ubuntu CI
```

## Self-hosted Ubuntu CI

The workflow runs on `[self-hosted, linux, x64]` for pushes and pull requests to `main` and for manual dispatches. The runner uses Git, network access to GitHub and package registries, and Docker Engine with Compose. The images supply Node 22 and Python 3.13.

The workflow validates the Compose configuration and builds both images. The backend image includes an Open CASCADE import and solid construction check. Run the unit suites with the commands in [Verify](#verify).

## API example

```bash
curl -s http://localhost:8080/api/tolerance/analyze \
  -b "$T360_COOKIE_JAR" \
  -H 'Origin: http://localhost:8080' \
  -H "X-XSRF-TOKEN: $T360_XSRF_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"components":[{"name":"Housing","nominal":10,"tolerance":0.2,"coefficient":1},{"name":"Shaft","nominal":8,"tolerance":0.1,"coefficient":-1}],"lower_spec":1.7,"upper_spec":2.3,"samples":10000,"seed":42}'
```

Use a cookie jar from a verified T360 session and its current `XSRF-TOKEN` value. All dimensions must use the same unit. [API authentication](docs/accounts.md#api-and-verification), [calculation assumptions](docs/tolerance-analysis.md)

## Dependency notes

The frontend lockfile is committed for reproducible `npm ci` installs. Vitest is pinned to its patched 4.1.12 release. The verified dependency audit reports no high or critical findings and 16 moderate findings in the Angular CLI development dependency tree. Avoid `npm audit fix --force`, which proposes changing the requested Angular major. Recheck advisories when updating dependencies. If npm 10 crashes while resolving a dependency update, `npx npm@11 install --prefix frontend` can refresh the lockfile; normal clean installs still use `npm ci`.

## Verification performed

The CAD workspace increment was checked with the Python and Angular test suites, the Angular production build and a backend image build using the Docker-compatible Podman runtime. The browser check followed DXF import through feature recognition, clearance measurement, a seeded study and report, a driven rectangle edit, WebGL extrusion preview and a linked datum record. The [engineering fixture index](docs/cad-workspaces.md#engineering-fixtures-and-remaining-scope) maps the required cases to tests.

## 2D DXF editor

**Polyline** now supports connected open/closed paths, orthogonal tracking, exact
absolute/relative/distance-angle input and vertex editing. **Arc** has a split
button with center-first and start-first methods, live previews and numeric parameters. See
the [Polyline and Arc guide](docs/polyline-arc-tools.md) for input conventions,
keyboard/context-menu actions and DXF behavior.

Sketch supports window selection, geometric snaps, live previews, native JSON and
driving constraints. The model browser recognizes closed profiles and hole candidates,
and the measurement panel links the exact source geometry to 2D tolerance studies.
See the [CAD workspace guide](docs/cad-workspaces.md) and
[OpenCADStudio architecture and licensing analysis](docs/reference/opencadstudio-analysis.md).

**Model** uses build123d and Open CASCADE for solid operations and STEP exchange.
Sketch and Model share the persistent Three.js viewport. **Dimensions & GD&T** links structured annotations and datum
records to sketch entities. **Reports** opens completed geometry studies and CAD tolerance results.

Open **http://localhost:4200/cad** (development) or **http://localhost:8080/cad** (Docker) for the CAD workspace. Start an XY, XZ or YZ sketch from the Model ribbon or open an existing drawing in Sketch. Import and export supported DXF geometry, draw lines, circles and rectangles, edit numeric properties, measure, manage layers, undo and redo, and save to your project. Open the tolerance workspace from the navigation.

Install the updated backend requirements and run `npm ci` in `frontend`, or rebuild with `docker compose up --build`. See [DXF support, API and deployment limits](docs/dxf-editor.md). Public hosting has not been configured; the complete app needs both the UI and Python API.

## Automatic engineering annotations

In Sketch, click **Auto Dimension · All**, or select geometry (Shift-click for multiple entities) and use **Auto · Selected**. Manual **Dimension**, **Diameter**, **Radius**, and **Angular Dimension** tools are also available. Select a dimension to edit placement, style, precision, explicit tolerance or a visibly marked text override. Geometry edits update measurements. Undo, redo and project saves retain annotations.

The dedicated **ASME Y14.5** layer can be toggled independently. Its name is not a compliance claim. Export writes real DXF dimensions; unsupported import definitions/styles are reported. See [annotation instructions and limitations](docs/annotations.md) and [ADR-001](ADR.md). Rebuild containers with `docker compose up --build -d` to apply the updated frontend and backend.

## Analyze tolerances from CAD

Finish or save the sketch, then reopen the committed sketch and choose **Analyze Tolerances**. In **Imported CAD Features**, choose measurement rows, enter missing tolerances and assign signed coefficients. The program generates the relationship automatically. Calculating with no selection uses all valid features with specified tolerances. Changed sources and text overrides still require review. Worst-case runs independently, and Monte Carlo and the RSS tolerance index require explicit independent uniform assumptions. Source buttons reopen and highlight the geometry or original annotation.

Working drawings and CAD drafts persist in this browser. Revisions and source signatures detect stale inputs; refresh updates measurements and requires review of changed sources. Units must be explicitly assigned, with Pint conversion for result units. Geometry never supplies invented tolerances. See [supported geometry/dimensions, workflow and limitations](docs/cad-tolerance-workflow.md) and [ADR-002](ADR.md). Install updated backend requirements (including Pint) or rebuild containers before using the bridge. Try the deliberately synthetic [acceptance DXF](tests/fixtures/cad-clearance.dxf): its three explicit component dimensions produce +0.20 mm nominal clearance and [−0.05, +0.45] mm worst-case bounds after defining Housing − Shaft − Spacer.

## T360 interface

The app now uses a shared indigo/teal design system with a navigation rail, a dark CAD canvas, collapsible tools/layers and property inspectors, visual analysis results and explicit engineering status messages. Open `#dashboard` for your current browser workspace or `#settings` to change display density and reduced motion. 3D and AI navigation remain disabled until implemented. See the [design system, components and validation notes](docs/ui-design-system.md). Engineering services, drawing formats and calculation contracts remain unchanged.
