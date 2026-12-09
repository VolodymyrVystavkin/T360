# Accounts and personal projects

T360 requires a verified account for the workbench. Create an account from the sign-in page. Open the link in your verification email, then select **Verify email** on the T360 page. If you registered with a password and open the link in a different browser, enter the password you chose at signup. If you registered with Google or Microsoft, use the browser where you registered or recover the account by email through **Forgot password**. You can open **Your profile** and **Account settings** from the account menu.

In **Projects**, choose **New empty project** to start with an empty CAD workspace or **Create project from current draft** to save a copy of the complete working part with a new document ID. **Open scratch workspace** returns to your scratch draft. Switching projects keeps their working drafts in the current tab. Signing out or reloading the page clears tab drafts. Reopen a saved project from the Projects list after a reload.

**Finish Sketch** validates and applies the sketch edit to the working part. Choose **Save Project** from the Model ribbon or in Projects to store all sketches, constraints, annotations, parameters and ordered features in your account. **Save Sketch** also saves an open project after applying the edit. The workbench shows the current save status. When a newer revision causes a conflict, create a project from your draft to keep a copy or use **Reload saved version** to restore the latest server revision.

Use **Export working part JSON** to download the complete working part. **Import part JSON as project** creates a separate project from that file. The versioned envelope carries each sketch’s local geometry, units, plane, dimensions, constraints and GD&T records. It also carries the ordered feature recipes and their source sketch IDs. The imported project has its own account-scoped project row. Saved tolerance studies belong to their original server project.

After running a manual stack, CAD stack or geometry study, open Projects and choose the completed study under **Tolerance studies**. Save the source sketch first. T360 validates the project revision and exact saved sketch, recomputes the result from the submitted inputs and records the source and result as a snapshot. Historical studies retain their original data for review and export.

## Project compatibility and rollback

Part envelopes use the existing PostgreSQL `project_data` JSONB column. Clients use `GET /api/v1/projects/{id}?payload_version=3` to read unversioned XY, version-2 XY and version-3 principal-plane projects. Clients retry version 2 when an older server rejects the version-3 query value. Opening an older project preserves its saved row and historical studies. A save checks the project revision and compares the incoming envelope with the stored version under the owner-scoped row lock. A stale revision returns `409 project_revision_conflict`. An older envelope with the current revision returns `409 project_payload_version_conflict`.

The first save with an XZ or YZ sketch uses a version-3 envelope. A v3 project keeps that format after its last non-XY sketch is removed. To use a different plane for a sketch, create a new sketch. An existing drawing ID keeps its saved plane. You can import, save, reopen and export a version-3 part in Projects. The CAD viewport displays saved sketches on all three planes. Replaying an XZ or YZ feature requires the STEP-08.6 worker or later. Retain that worker during a frontend rollback if projects contain these features. [Plane persistence decision](../ADR.md#compatibility-and-rollback)

The standard frontend enables XZ and YZ authoring when `GET /api/auth/config` advertises `principal_work_planes: true`. An older backend that omits the field keeps sketch authoring on XY and offers XZ and YZ camera previews. Deploy the compatible backend before updating the frontend. [Release verification](testing/step-08-verification.md#standard-build-authoring-release)

### Rollback after version-3 writes

Deploy the version-3-aware backend before the frontend, retaining a verified database backup and the previous frontend artifact. During frontend rollback, keep the compatible backend running. It rejects v1 and v2 clients opening or saving v3 parts and still serves the older formats those clients support. Before recovering with a pre-STEP-08.3 backend, block project writes or use a separately restored database. That older backend can accept a current-revision v2 save over a v3 row. Rehearse recovery on a separate copy and verify the saved rows and historical studies after rejected writes. [Work-plane persistence audit](roadmap/step-08-work-plane-audit.md#persistence-and-mixed-version-safety)

The STEP-08.9 rehearsal ran against a restored PostgreSQL copy with the retained backend. It confirmed live v1 and v2 operations on their compatible XY projects, rejection of older-envelope writes to the v3 project at its current revision, and intact v3 geometry, feature history and saved studies. It also confirmed exact cross-plane replay after the restore. [Release verification](testing/step-08-verification.md#step-089-mechanical-benchmark-and-release-verification)

## Start with Compose and a local inbox

```bash
docker compose up --build -d --wait
```

Open `http://localhost:8080` and use **Sign in** to create an account. Compose starts Mailpit at `http://localhost:8025`, where you can open the verification message and click **Verify your email**. Verification and reset messages for the local stack appear in that inbox. Local password accounts also work at `http://127.0.0.1:8080`, and email links use the address where you requested them. Compose loads `compose.override.yaml` automatically for local development. Copy `.env.example` to `.env` if you want to customize the defaults. Compose creates a named PostgreSQL volume and applies the Alembic migration before the API starts. `docker compose down` stops the stack and keeps the volume.

For the Angular development server, point `DATABASE_URL` at a PostgreSQL database reachable from the FastAPI process. Set `T360_AUTH_ENV=development`, `T360_PUBLIC_ORIGIN=http://localhost:4200`, and the local SMTP settings. Run the migration before starting Uvicorn.

```bash
.venv/bin/alembic -c backend/alembic.ini upgrade head
.venv/bin/python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000 --no-access-log
```

Set `DATABASE_URL` or `T360_DB_HOST` to enable sign-in and use the workbench with standalone FastAPI. [Mailpit Docker setup](https://mailpit.axllent.org/docs/install/docker/)

## Production configuration

Serve the frontend and `/api` under the same HTTPS origin through the reverse proxy. Keep the API and PostgreSQL listeners private. Use the deployed origin exactly, including any non-default port, for `T360_PUBLIC_ORIGIN`. Supply secrets through the runtime environment. The values in `.env.example` are for local development.

| Setting | Production value |
| --- | --- |
| `T360_AUTH_ENV`, `T360_PUBLIC_ORIGIN` | `production` and the exact public HTTPS origin |
| `T360_CSRF_SECRET` | At least 32 characters of secret material, shared across backend instances |
| `T360_DB_PASSWORD` | A deployment-specific password for Compose PostgreSQL |
| `DATABASE_URL` | Optional PostgreSQL URL for a managed database, using the `postgresql+psycopg` driver. Enable the managed database's TLS settings as appropriate. |
| `T360_SMTP_HOST`, `T360_SMTP_PORT` | SMTP relay hostname and port |
| `T360_SMTP_SECURITY` | `starttls` or `tls` |
| `T360_SMTP_SENDER` | A sender address authorized by the SMTP relay |
| `T360_SMTP_USER`, `T360_SMTP_PASSWORD` | SMTP credentials when the relay requires them |
| `T360_FORWARDED_ALLOW_IPS` | IP addresses or CIDRs of trusted proxies. The bundled Nginx replaces `X-Forwarded-For` with its client address. |
| `T360_CHECK_PWNED_PASSWORDS` | `1` enables the Pwned Passwords range check in addition to the local common-password blocklist. |
| `T360_TERMS_VERSION`, `T360_TERMS_URL` | Optional current terms version and HTTPS URL |

Start production with the base Compose file and your HTTPS origin, secrets, and SMTP settings. This command loads only `compose.yaml`.

```bash
docker compose -f compose.yaml up --build -d --wait
```

Configure the outer proxy to avoid logging request bodies and OAuth callback query strings. The packaged API disables access logging and Nginx logs the URI path. TLS and proxy IP trust affect cookie security and IP rate limits. [OWASP session guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html), [OWASP CSRF guidance](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)

## Google and Microsoft

Configure a web application in each provider you want to offer. Use these exact redirect URIs, replacing `https://t360.example.com` with the configured public origin.

| Provider | Settings | Redirect |
| --- | --- | --- |
| Google | `T360_GOOGLE_CLIENT_ID`, `T360_GOOGLE_CLIENT_SECRET` | `https://t360.example.com/api/auth/oauth/google/callback` |
| Microsoft Entra ID | `T360_MICROSOFT_CLIENT_ID`, `T360_MICROSOFT_CLIENT_SECRET`, `T360_MICROSOFT_TENANT_ID` | `https://t360.example.com/api/auth/oauth/microsoft/callback` |

Microsoft uses one configured tenant. T360 uses a provider's validated subject identifier for sign-in. When an address already belongs to a T360 account, sign in to that account and link the provider from **Account settings** within ten minutes of sign-in. A new provider account requires a T360 verification email before it can access projects. [Google OIDC setup](https://developers.google.com/identity/openid-connect/openid-connect), [Microsoft authorization code flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow)

## Sessions and storage

Standard browser sessions expire after 12 hours or 30 minutes of inactivity by default. **Remember me** creates a persistent cookie and extends those defaults to 30 days and 7 days of inactivity. Adjust the limits through `T360_SESSION_HOURS`, `T360_SESSION_IDLE_MINUTES`, `T360_REMEMBER_DAYS`, and `T360_REMEMBER_IDLE_DAYS`. Each session is revocable from Account settings. A password reset revokes all sessions. A password change issues a fresh session and revokes the others.

Passwords use Argon2id and must be 15–256 characters. Session and email credentials are random and stored as digests. Verification and reset links expire after 24 hours and 30 minutes respectively. Registration, reset requests, and verification resend return generic acknowledgments. The optional Pwned Passwords check transmits a padded query for the first five characters of a password digest. [NIST password guidance](https://pages.nist.gov/800-63-4/sp800-63b.html), [Pwned Passwords range API](https://haveibeenpwned.com/API/v3#PwnedPasswords)

PostgreSQL stores the normalized sketch, annotations, editable 3D feature history, and the inputs and results of each study. Each project document is limited to 5 MiB. The CAD tools handle DXF exchange and STEP export for generated solids. Imported STEP previews are temporary. Account deletion cascades to projects, studies and credentials. Audit events retain timestamps and event types with the deleted account ID cleared.

## API and verification

FastAPI documents the browser routes under `/api/auth`, account routes under `/api/users/me`, and project and study routes under `/api/v1/projects` at `/docs`. Call `/api/auth/config` to initialize browser CSRF cookies. Supply the `XSRF-TOKEN` cookie value as `X-XSRF-TOKEN` with mutation requests and send the matching origin. Angular supplies the header on the existing same-origin proxy.

Opening a workbench link checks the session through `GET /api/auth/me`. After sign-in, T360 returns to the requested workbench URL. The engineering API requires a verified session and validates CSRF on CAD and calculation requests. Missing or expired sessions return `401`, verification and other access failures return `403`, and project, study and session identifiers outside the current account return `404`.

Run the PostgreSQL integration tests against a test database where the login can create schemas. The tests create and remove their own isolated schemas. They use simulated provider responses and capture emails without contacting an external service.

```bash
T360_TEST_DATABASE_URL='postgresql+psycopg://user:password@localhost/t360_test' \
  .venv/bin/python -m pytest tests/backend/test_accounts.py -q
```
