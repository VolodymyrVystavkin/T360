# T360-001 — Regression baseline

Run date **2026-12-04** (America/New_York). Source revision `bedb700cfe95b6bb8564fde0bd16831a31fa0da5` on `main`. The source checkout was clean before the audit.

For the current native viewport, PostgreSQL and Chromium verification before the multi-sketch migration, see the [STEP-07.1 baseline](../roadmap/step-07-multi-sketch-audit.md#verification-baseline).

| Check | Command | Observed result |
| --- | --- | --- |
| Frontend install | `cd frontend && npm ci` | **Passed** after allowing registry access. Installed 486 packages from the committed lock. The install reported 13 advisories (10 moderate, 2 high, 1 critical). A separate `npm audit --omit=dev` reported zero for the production dependency graph on this date. |
| Frontend test suite | `cd frontend && npm test` | **181 passed** across 29 files, zero failures or skips reported. Angular's headless Vitest 4.1.12 runner used jsdom. |
| Frontend production build | `cd frontend && npm run build` | **Passed**, with no build warnings. Initial output was 348.03 kB (99.41 kB estimated transfer). The largest lazy chunk was 563.77 kB (115.66 kB estimated transfer). The nginx build copies `frontend/dist/frontend/browser/`. |
| Backend suite without PostgreSQL | `.venv/bin/python -m pytest -q` | **141 passed, 8 skipped**, 92 warnings. The eight cases require `T360_TEST_DATABASE_URL`. |
| Backend suite with PostgreSQL | `T360_TEST_DATABASE_URL=… .venv/bin/python -m pytest -q` | **149 passed**, zero failures or skips, 92 warnings. Used PostgreSQL 18.7 and disposable per-test schemas. |
| Compose configuration and image build | `docker compose config --quiet` and `docker compose build` | **Passed** with Podman 5.8.2 and Compose 5.1.2. Backend build used its cached dependency and OCCT check layer. The frontend container build produced the same initial and largest lazy bundle sizes as the host build. |
| Compose startup and CAD wheel check | `docker compose up --build -d --wait` on the isolated stack, then `python -c 'from build123d import Solid; assert Solid.make_box(1, 1, 1).is_valid'` in the resulting backend image | **Passed**. Database and backend reached healthy status, Alembic ran before server startup, and a fresh in-container kernel check produced a valid solid. |
| HTTP smoke | `python3 tests/smoke.py http://localhost:8080` | **Passed** against nginx, FastAPI and the disposable PostgreSQL stack. Checks `/` and `/login` shell HTML, favicon SVG/ICO and PNG sizes, proxied health JSON and unauthenticated tolerance rejection (`401 sign_in_required`). |

A repeat run on the same revision reproduced the frontend and backend test counts, production bundle sizes, and passing Compose, OCCT and HTTP smoke checks. The repeat used the installed locked frontend dependencies and a fresh disposable PostgreSQL instance.

### Environment and reproduction

- Host was Fedora 42 (Linux x86-64), Node **22.22.0**, npm **10.9.4** and Python **3.13.13**. The project documents Node **22.12+** on Node 22 and npm **10+**. `frontend/package.json` records npm 10.9.4. Install with `npm ci` and preserve the lockfile. The production build used the existing 500 kB initial and 5 kB per-component-style warning budgets in `frontend/angular.json`.
- Native Python setup uses a Python 3.13 virtual environment and `pip install -r backend/requirements-dev.txt`. The existing environment matched all declared direct pins and passed `pip check`. The Linux OCCT wheel needs GL/X11 libraries. The backend image installs `libgl1`, `libx11-6` and `libxext6` and was running Python **3.13.18**. Transitive Python dependencies resolve at install time. The [license audit](../compliance/dependency-license-audit.md) records observed version differences between the host and image.
- A live workbench requires a migrated PostgreSQL database, a same-origin Angular or nginx `/api` proxy and a verified account. Native development uses `DATABASE_URL` or the documented database settings, `T360_AUTH_ENV=development`, the frontend origin and SMTP. Compose supplies PostgreSQL and Mailpit for local verification email. Production uses HTTPS, the exact public origin and configured CSRF and SMTP settings. Optional OIDC needs provider credentials. 3D viewing requires a browser with WebGL 2. [Setup](../../README.md#run-locally), [accounts and database setup](../accounts.md)
- The PostgreSQL tests require a login that can create schemas. `tests/backend/test_accounts.py` runs Alembic inside a generated schema and drops that schema after each case. OIDC providers and email delivery are simulated in those tests. `tests/backend/conftest.py` overrides the account and CSRF dependencies for most engineering API tests, while account integration cases test those dependencies with PostgreSQL.
- The README documents Docker Engine with Compose **2.24.4+** and the `docker compose up --build -d --wait` workflow. This run used a separate Compose project, the checked-in development settings, a tmpfs mount for `/var/lib/postgresql`, and an ephemeral loopback port for PostgreSQL. The smoke origin was `http://localhost:8080`. The isolated stack was stopped after testing.

To repeat the database-backed run, start an isolated PostgreSQL instance or use an existing disposable test database. With Compose, a temporary override for the default database service can expose a loopback-only test port and substitute tmpfs for the data volume. Use a unique Compose project name and include `compose.yaml`, `compose.override.yaml` and the temporary override.

```yaml
services:
  database:
    volumes: !reset []
    tmpfs:
      - /var/lib/postgresql
    ports:
      - '127.0.0.1::5432'
```

Run `docker compose port database 5432` with the same project/options, then supply that port and the isolated database credentials. Use `docker compose down` with the same project/options when done. The native test commands run from the repository root, except for the npm commands.

```bash
T360_TEST_DATABASE_URL='postgresql+psycopg://user:password@127.0.0.1:port/t360_test' \
  .venv/bin/python -m pytest -q
python3 tests/smoke.py http://localhost:8080
```

### Baseline failures, warnings and coverage gaps

- The restricted host shell blocked npm registry DNS (`EAI_AGAIN` fetching Three.js), rootless Podman state writes under `/run/user/1000`, and the loopback socket used by the HTTP smoke. The reruns with the necessary access succeeded. These were environment failures. The normal backend suite used a preexisting virtual environment.
- The backend emitted one AnyIO `BlockingPortal` alias deprecation from Starlette TestClient and 91 ezdxf/pyparsing deprecation warnings. They were present with and without PostgreSQL.
- The install advisories differ from the snapshot in [README dependency notes](../../README.md#dependency-notes). The installation, build and test counts above are the observations from this revision and date. The advisories are separate from the [license findings](../compliance/dependency-license-audit.md).
- `.github/workflows/blank.yml` validates Compose and builds images. The unit suites, DB-backed tests and HTTP smoke run separately. `tests/compose.ci.yaml` removes frontend/backend host port bindings for isolated CI use. The checked-in HTTP smoke exercises server responses and protected routing. Real-browser pointer and WebGL behavior, an external CAD application's interchange behavior, and production SMTP/OIDC service delivery were outside this run. The repository has no runnable browser end-to-end suite at this revision.

## Existing regression anchors

| Area | Baseline evidence |
| --- | --- |
| Shell, session and scope | `frontend/src/app/app.spec.ts`, `workbench-header.spec.ts`, `accounts/{guards,session,auth-page}.spec.ts` cover legacy URLs, guarded deep links, deferred workspace entry, account changes, route retention and request/loader behavior. `tests/backend/test_accounts.py` adds verified-email flows, owner isolation, revision conflicts and three study kinds on PostgreSQL. `test_account_mail.py` verifies mail rendering. |
| Sketch input and rendering | `frontend/src/app/dxf/{editor,drawing-interaction,drawing-tools,line-edit,snapping,sketch-core,sketch-workspace,annotations,geometry-panel}.spec.ts` cover geometry and annotation behavior, model-space snapping, edits, lifecycle and native state. Konva interactions run in a headless test environment. |
| Native, DXF and constraints | `tests/backend/{test_dxf,test_annotations,test_constraints}.py` verify supported entities and XDATA, independently recomputed dimensions, invalid payload handling, driving rectangle width and preservation of unrelated geometry. `examples/dxf/reference-flange.dxf` is an example with documented dimensional assumptions. |
| Exact solids and display | `tests/backend/test_solids.py` checks exact volume, bounds, unit conversion, Boolean and edge operations and STEP round trip. A holed extrusion has volume `100 − 2π mm³` and maximum bounds `[10, 5, 2] mm`. `frontend/src/app/solid/*.spec.ts` exercises request wiring, model panels, transforms, reference overlays, viewport lifecycle and camera/ViewCube behavior with test renderers. |
| Engineering analysis | `tests/backend/{test_analysis,test_cad_analysis,test_geometry,test_geometry_study,test_gdt}.py`, `frontend/src/app/{app,cad-draft}.spec.ts` and the Geometry Panel spec cover signed bounds, seeded statistics, source changes, witnesses, correlated 2D variation and structured annotation links. `tests/fixtures/cad-clearance.dxf` yields `+0.20 mm` nominal and `[−0.05, +0.45] mm` worst-case clearance for Housing − Shaft − Spacer. |

## Migration gate

For each migration task, rerun the affected regression anchors and record any intended contract change. Before switching the default presentation, require the full frontend suite, frontend production build, all PostgreSQL-backed tests, Compose build, kernel check and HTTP smoke. Check bundle and style budgets against `frontend/angular.json` and track any measured growth in the lazy CAD chunks.

Exercise the following with a real browser on the isolated stack before rollout. These are proposed gates for later tasks.

1. Open a protected Sketch link, complete the local test-account flow, then verify return navigation, browser back/forward, sign-out and account switching.
2. Open a schema-1 sketch, create/edit with snapping and exact input, solve a driven dimension and undo/redo once. Finish, leave and reopen Sketch, and verify IDs, annotations, units and editing state. Export and reimport supported DXF and compare geometry and warnings.
3. Build and select the holed solid, inspect values, switch view/projection and navigate using the ViewCube. Exercise a rejected operation and a retry, then export/reimport STEP and compare exact (kernel-computed) volume and bounds. Verify viewport creation and disposal across repeated route changes.
4. Measure a clearance and open its study/report source, then edit the drawing and verify stale-source handling. Save/reopen a project and a saved study. Exercise a two-tab revision conflict and check isolation with a second verified account.
5. Save on the pilot presentation, switch back to the preceding release and reopen the saved project and study. Compare the drawing, recipe IDs and engineering output across the switch.

## STEP-07 integration verification

Verified 2026-12-07 with Node 22.22.0, npm 10.9.4, Python 3.13, PostgreSQL 18 and Chrome 158 using SwiftShader. Compose used a separate project with temporary PostgreSQL storage, loopback test bindings and Mailpit.

| Check | Result |
| --- | --- |
| Locked frontend installation | `npm ci --offline` installed 485 packages from the locked cache on a clean copy of the manifests. The first run hit a sandbox `EPERM` during esbuild's binary validation. The approved rerun succeeded. |
| Frontend | `npm test` passed 242 tests across 31 files. `npm run build` passed without budget warnings. The initial production bundle total was 355.64 kB. |
| Backend | `.venv/bin/python -m pytest -q` with `T360_TEST_DATABASE_URL` passed 188 tests. The run reported 92 dependency deprecation warnings from Starlette/AnyIO and ezdxf/pyparsing. |
| Compose and HTTP smoke | Compose builds and service health passed. `python3 tests/smoke.py http://localhost:18409` verified routes, assets, backend health and protected analysis. |
| Legacy Chromium | Started from an unversioned project row. Verified trusted width-field selection, exact 12,000 → 15,000 mm³ regeneration, saving and reopening, and project conflict handling. Verified the separate 60,000 → 72,000 mm³ fixture, camera and renderer identity, five viewport sizes, registration and recovery email, and explicit DXF export. [Browser regression](../../tests/browser/sketch-regeneration.mjs) |
| Multi-sketch Chromium | At 1440 × 900, verified one canvas, scene and renderer across modes, trusted width and diameter edits, correction and retry after a rejected rebuild, Cancel, sketch visibility and duplication, independent unused sketches, save and reopen with three sketches, and exact selected STEP, selected DXF and complete part JSON exchange. Native editing generated zero DXF requests. [Browser regression](../../tests/browser/multi-sketch.mjs) |
| Responsive Chromium | 230 rendered page and viewport combinations across ten sizes, zero layout findings and zero browser errors. [Responsive regression](../../tests/browser/responsive-layout.mjs) |
| Rollback rehearsal | Ran `pg_dump` and `pg_restore` into a second disposable database. With the dual-reader backend, a legacy client read and updated a legacy row, legacy calls against the v2 row returned a format conflict, and a v2 client reopened the untouched part and replayed its 56,858.407346 mm³ result. |

| Exact kernel fixture | Observed volume in mm³ |
| --- | ---: |
| 100 × 60 × 10 extrusion | 60,000 |
| Independent Ø20 through-hole | 56,858.407346 |
| Base width increased to 120 mm | 68,858.407346 |
| Hole increased to Ø30 with center preserved | 64,931.416529 |
| Cross-sketch subtraction | 56,000 |
| Cross-sketch union | 18,000 |
| Cross-sketch intersection | 6,000 |

Volume assertions used relative tolerance `1e-8` and absolute tolerance `1e-5 mm³`. Chromium exposed free-center drift during a diameter-only solve. The fix preserves unconstrained centers and arc angles for radial-only solves, and the browser regression checks the saved hole center. [Kernel fixtures](../../tests/backend/test_solids.py) [Solver fixtures](../../tests/backend/test_constraints.py)

STEP-07 covers world XY, one part unit and one displayed feature result. Other work planes, arbitrary topology rebinding and full multi-body management remain outside this release. Chromium used emulation and software WebGL. Physical devices, other browser engines and external CAD viewers were outside this verification. [Project compatibility and rollback](../accounts.md#project-compatibility-and-rollback)

## STEP-07.9 functional hardening

Verified on 2026-12-07 with Node 22.22.0, npm 10.9.4, Python 3.13, PostgreSQL 18, and Chrome 158 using SwiftShader. Compose used a separate project with a temporary PostgreSQL mount, loopback bindings and Mailpit. The test accounts and projects were isolated from existing application data.

### Confirmed GD&T and legacy behavior

The GD&T workspace originally gated authoring on the committed sketch's `edit_state`. CAD's `SketchEditSession` changed only a local draft, and leaving CAD destroyed that session. The GD&T page therefore still read the finished committed sketch on entry. The new annotation operation pins the source and committed revision, stages validated records only, and applies or cancels the operation independently of sketch geometry editing. Cross-sketch links, canceled changes, stale responses, and attempted removal of a referenced datum were verified. Annotation publication advances the source revision, so earlier live tolerance references require refresh while historical studies retain their saved snapshots. Exactly matching modeling inputs reused the existing preview. [GD&T workspace](../../frontend/src/app/gdt/workspace.ts) [Guide](../cad-workspaces.md#author-engineering-annotations) [GD&T browser workflow](../../tests/browser/step-07-hardening.mjs)

The new legacy fixture contained two native entities, stable drawing and record IDs, width and height constraints, a fixed vertex, reference dimensions, four GD&T records, and a 10 mm extrusion. A historical geometry study used the original Ø6 mm gage. PostgreSQL assertions verified identical legacy JSONB, project revision and update timestamp after reads. Chromium verified explicit upgrade, a second sketch, both sketches after refresh, exact 12,000 → 15,000 mm³ replay, GD&T and study preservation, rejection of legacy overwrites, optimistic conflicts and account isolation. [Fixture](../../tests/fixtures/step-07-legacy-project.json) [Backend integration](../../tests/backend/test_accounts.py) [Legacy browser workflow](../../tests/browser/step-07-hardening.mjs)

### Dashboard and deferred chunk recovery

The unchanged Nginx 1.30.6 build returned identical HTML and the same ETag for `/dashboard`, `/index.html`, and the reported, absent `/chunk-KMWI33YQ.js`. Chromium failed the Workbench import when its request was routed to that real missing asset. The visible Retry action recovered the authenticated Dashboard. The external request and deployment logs were unavailable. An old tab referencing a bundle from a prior deployment is a plausible trigger. The experiment confirms the local SPA fallback defect, while the external trigger remains unconfirmed.

| Request | Before | After |
| --- | --- | --- |
| `/dashboard` and `/index.html` | `200`, `text/html`, no `Cache-Control` | `200`, `text/html`, `Cache-Control: no-cache` |
| Current hashed entry JavaScript | `200`, JavaScript MIME type, no `Cache-Control` | `200`, JavaScript MIME type, `Cache-Control: public, max-age=31536000, immutable` |
| `/chunk-KMWI33YQ.js` | `200`, `text/html`, full SPA entry body, no `Cache-Control` | `404`, `text/html`, standard Nginx error body, `Cache-Control: no-store` |

The test repeated the Dashboard failure against the fixed build and verified a single user-triggered reload followed by login-backed CAD, Dashboard, GD&T and Reports navigation. A separate deferred Reports failure displayed the draft-loss warning. Navigating away from the error retained the scratch sketch. Retry explicitly loaded the page again. The image copies one production build and the checked-in Actions workflow builds images. External rollout timing and previous-asset retention were outside the test. [Nginx rules](../../frontend/nginx.conf) [Browser reproduction](../../tests/browser/lazy-recovery.mjs)

### Regression results

| Check | Result |
| --- | --- |
| `npm test` | 247 tests passed across 32 files. |
| `npm run build` | Passed without budget warnings. The initial bundle was 355.82 kB. |
| `.venv/bin/python -m pytest -q` with `T360_TEST_DATABASE_URL` | 189 passed. The existing 92 dependency deprecation warnings were reported. |
| Isolated Compose and `python3 tests/smoke.py http://localhost:18410` | Both images built, services became healthy, and routing, assets, API health and protected analysis passed. |
| `node tests/browser/sketch-regeneration.mjs` | Passed the original exact 12,000 → 15,000 mm³ regeneration, layout/pointer checks, saved revisions and legacy single-sketch workflow. |
| `node tests/browser/multi-sketch.mjs` | Passed independent sketch editing, duplication, safe deletion, failed rebuild and correction, Cancel, persistence, exact selected STEP, selected DXF, independent DXF import, part JSON and renderer identity. |
| `node tests/browser/step-07-hardening.mjs` | Passed finished-sketch GD&T authoring and the end-to-end legacy upgrade. |
| `node tests/browser/lazy-recovery.mjs` | Passed on the fixed build. The `baseline` variant reproduced and measured the original bad HTTP response. |
| Responsive Chromium | 230 rendered page and viewport combinations across the existing ten sizes, with zero layout findings and zero browser errors. |

Kernel fixtures reconfirmed the base plate **60,000 mm³**, the Ø20 through-hole **56,858.407346 mm³**, the widened plate **68,858.407346 mm³**, the enlarged hole **64,931.416529 mm³**, union **18,000 mm³**, intersection **6,000 mm³**, subtraction **56,000 mm³**, and original sketch edit **12,000 → 15,000 mm³**. Comparisons retained the existing relative `1e-8` and absolute `1e-5 mm³` tolerances where used by the analytic fixtures. GD&T coverage is structural. Physical conformance and behavior at the external deployment remain outside this verification. [Solid fixtures](../../tests/backend/test_solids.py)

Repeated Chromium runs on one temporary database reached the normal signup limit and returned HTTP `429 rate_limited`. The complete combined hardening run passed on a fresh disposable stack using the same authentication policy.

## STEP-08.1 work-plane audit

On 2026-12-07 the clean `c9ede32cdc7429bad869728d659f3fda6f1ca478` baseline passed 247 frontend tests across 32 files, the production build and 189 PostgreSQL-backed tests with 92 dependency deprecation warnings. A fresh disposable Compose stack passed image build and startup, HTTP smoke and all four required Chromium workflows. The unchanged application verified an exact 12,000 → 15,000 mm³ driven edit and preserved a legacy project, its sketch data and historical study through explicit upgrade. The first frontend install attempt hit registry DNS isolation. A retry with registry access installed the locked dependencies. [Executed commands, warnings and baseline evidence](step-08-verification.md#step-081-baseline-run)

The STEP-08 baseline establishes XY regression results. See the release fixtures for the planned XZ/YZ and L-bracket tests. [Work-plane audit](../roadmap/step-08-work-plane-audit.md) [STEP-08 acceptance fixtures](step-08-verification.md#step-08-acceptance-fixtures)

## STEP-08.8 regression checkpoint

The engineering interoperability checkpoint passed 322 frontend tests in 35 files, both Angular builds, 311 PostgreSQL-backed tests, and Compose build, startup and HTTP smoke. The five standard Chromium workflows passed, including the legacy 12,000 → 15,000 mm³ driven edit and v3 replay of saved XZ and YZ projects. Work-plane workflows and engineering exchange have a separate evidence record. [Commands and stage evidence](step-08-verification.md#step-088-engineering-interoperability)

## STEP-08.9 release regression

The release verification repeated 322 frontend tests, 311 PostgreSQL-backed tests, both frontend builds and Compose smoke. The Chromium mechanical benchmark built the bracket from an empty project, checked the exact 90,000 → 110,000 → 120,000 mm³ replay and reimported the selected final STEP at 120,000 mm³ and 28,400 mm². The seeded recovery, three-plane sketch, engineering and five standard browser results are recorded alongside the release benchmark. [Release evidence](step-08-verification.md#step-089-mechanical-benchmark-and-release-verification)
