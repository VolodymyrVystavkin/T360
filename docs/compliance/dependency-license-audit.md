# T360-001 — Dependency license audit

Audit date **2026-12-04**, repository revision `bedb700cfe95b6bb8564fde0bd16831a31fa0da5`. The inventories use [`frontend/package-lock.json`](../../frontend/package-lock.json) (SHA-256 `40231864bb5be406dd403ff47574d12ab02d9ce769f83839cd87dcbff702130f`), [`backend/requirements.txt`](../../backend/requirements.txt), [`backend/requirements-dev.txt`](../../backend/requirements-dev.txt), the built browser output, and the resolved Linux x86-64 backend image and test virtual environment.

- **Verified** means the named release's upstream license text was inspected in its published package or corresponding source. A core license applies to the named code. An artifact can also carry separately licensed code and data.
- **Conditional** means available texts establish license terms, with release work remaining for a choice of terms, notices, corresponding source, applicable exceptions or artifact composition.
- **Unknown** means the necessary version, license, source or asset provenance could not be confirmed. Lockfile and wheel metadata are recorded as declarations when they are the only evidence.

The deployed browser bundle, a redistributed container and a build/test toolchain carry different contents. The highest-priority findings concern the browser notice file and the native libraries shipped by the backend image. [Release follow-up](#release-follow-up)

## Frontend

The table uses exact locked versions. For packages verified from published tarballs, the listed entry under `node_modules/<package>` is the publisher's embedded license document extracted by `npm ci` using the lock's `resolved` and `integrity` values.

| Direct package | Locked version | Verified core license and evidence |
| --- | --- | --- |
| `@angular/common`, `@angular/compiler`, `@angular/core`, `@angular/forms`, `@angular/platform-browser`, `@angular/router` | `21.2.26` each | MIT, `LICENSE` in each tarball. [Angular Core release archive](https://registry.npmjs.org/@angular/core/-/core-21.2.26.tgz) |
| `@angular/cdk`, `@angular/material` | `21.2.14` each | MIT, `LICENSE` in both tarballs. [CDK release archive](https://registry.npmjs.org/@angular/cdk/-/cdk-21.2.14.tgz), [Material release archive](https://registry.npmjs.org/@angular/material/-/material-21.2.14.tgz) |
| `konva` | `10.9.1` | MIT, `LICENSE` includes original KineticJS and Konva notices. [Release license](https://github.com/konvajs/konva/blob/10.9.1/LICENSE) |
| `rxjs` | `7.8.2` | Apache-2.0, `LICENSE.txt`. [Release license](https://github.com/ReactiveX/rxjs/blob/7.8.2/LICENSE.txt) |
| `three` | `0.187.0` | MIT, `LICENSE`. [r187 license](https://github.com/mrdoob/three.js/blob/r187/LICENSE) |
| `tslib` | `2.9.1` | 0BSD, `LICENSE.txt` and `CopyrightNotice.txt`. [Release license](https://github.com/microsoft/tslib/blob/v2.9.1/LICENSE.txt) |
| `@angular/build`, `@angular/cli` | `21.2.29` each | MIT, `LICENSE` in both tarballs. [Build release archive](https://registry.npmjs.org/@angular/build/-/build-21.2.29.tgz), [CLI release archive](https://registry.npmjs.org/@angular/cli/-/cli-21.2.29.tgz) |
| `@angular/compiler-cli` | `21.2.26` | MIT. The exact tarball's `bundles/index.js` has a license header directing the reader to Angular's MIT text. The tarball lacks a standalone `LICENSE`. [Release archive](https://registry.npmjs.org/@angular/compiler-cli/-/compiler-cli-21.2.26.tgz), [publisher license](https://angular.dev/license) |
| `@types/three` | `0.187.0` | MIT, `LICENSE`. [Release archive](https://registry.npmjs.org/@types/three/-/three-0.187.0.tgz) |
| `jsdom` | `27.4.0` | MIT, `LICENSE.txt`. [Release archive](https://registry.npmjs.org/jsdom/-/jsdom-27.4.0.tgz) |
| `prettier` | `3.9.10` | MIT, `LICENSE`. Preserve `THIRD-PARTY-NOTICES.md` with any distributed toolchain containing it. [Release archive](https://registry.npmjs.org/prettier/-/prettier-3.9.10.tgz) |
| `typescript` | `5.9.3` | Apache-2.0, `LICENSE.txt` and `ThirdPartyNoticeText.txt`. [Release license](https://github.com/microsoft/TypeScript/blob/v5.9.3/LICENSE.txt), [release notices](https://github.com/microsoft/TypeScript/blob/v5.9.3/ThirdPartyNoticeText.txt) |
| `vitest` | `4.1.12` | MIT core, with additional bundled notices in the published `LICENSE.md`. [Release license](https://github.com/vitest-dev/vitest/blob/v4.1.12/LICENSE), [release archive](https://registry.npmjs.org/vitest/-/vitest-4.1.12.tgz) |

The lock has **588** package entries excluding the workspace root, including **15** marked non-dev. The other three non-dev entries have upstream license files in their installed releases. They are `@standard-schema/spec@1.1.0` (MIT), `parse5@8.1.0` (MIT), and its nested `entities@9.0.0` (BSD-2-Clause). Angular's production notice lists 11 packages, all from the direct dependency rows above. The lock classifications describe installation scope. The built browser output determines what is shipped. [Standard Schema archive](https://registry.npmjs.org/@standard-schema/spec/-/spec-1.1.0.tgz), [parse5 archive](https://registry.npmjs.org/parse5/-/parse5-8.1.0.tgz), [entities archive](https://registry.npmjs.org/entities/-/entities-9.0.0.tgz)

The 573 dev-marked lock entries declare MIT, Apache-2.0, ISC, BSD-2-Clause, BSD-3-Clause, BlueOak-1.0.0, MIT-0, CC0-1.0, CC-BY-4.0 or CC-BY-3.0. The host installed 486 of all 588 entries. The 102 uninstalled entries are platform-conditional for this installation and have metadata-only evidence here. Of the installed entries, 465 had a conventional root license filename. Treat presence and lock metadata as a screening result for the remaining dev transitives. In particular, native tool binaries such as `@esbuild/linux-x64@0.28.1`, `@rolldown/binding-linux-x64-gnu@1.0.0-rc.4` and `@rollup/rollup-linux-x64-gnu@4.67.4` lack their own root license files in this install. Full binary notices for those packages remain open if a build environment is distributed.

Data terms matter if the toolchain is redistributed. The `caniuse-lite@1.0.30001820` package includes CC-BY-4.0 terms, `mdn-data@2.27.1` includes CC0-1.0, and the `spdx-exceptions@2.5.0` README identifies CC-BY-3.0 terms for the SPDX source material. The attribution and modification requirements depend on the shipped dataset and terms. [caniuse-lite archive](https://registry.npmjs.org/caniuse-lite/-/caniuse-lite-1.0.30001820.tgz), [MDN data archive](https://registry.npmjs.org/mdn-data/-/mdn-data-2.27.1.tgz), [SPDX exceptions archive](https://registry.npmjs.org/spdx-exceptions/-/spdx-exceptions-2.5.0.tgz)

**Verified packaging gap.** Angular generates `frontend/dist/frontend/3rdpartylicenses.txt`. [`frontend/Dockerfile`](../../frontend/Dockerfile) copies `/app/dist/frontend/browser` only. The resulting nginx webroot lacks that notice file. Package the applicable notices alongside the served browser build and verify the file exists in the running image. The Inter OFL file was present.

## Backend direct requirements

The version-pinned licenses below were checked against the exact packages' `*.dist-info` license files or the linked release source. The build and test environments matched the direct requirements. The conditional rows call out native payloads separately.

| Direct package | Exact version | Verified license and evidence |
| --- | --- | --- |
| FastAPI | `0.121.0` | MIT. [Release license](https://github.com/fastapi/fastapi/blob/0.121.0/LICENSE) |
| Uvicorn | `0.38.0` | BSD-3-Clause. [Release license](https://github.com/Kludex/uvicorn/blob/0.38.0/LICENSE.md) |
| NumPy | `2.3.4` | BSD-3-Clause core. Conditional for wheel components. [Release license](https://raw.githubusercontent.com/numpy/numpy/v2.3.4/LICENSE.txt), [Linux wheel notices](https://github.com/numpy/numpy/blob/v2.3.4/tools/wheels/LICENSE_linux.txt) |
| ezdxf | `1.4.3` | MIT. [Release license](https://github.com/mozman/ezdxf/blob/v1.4.3/LICENSE) |
| Pint | `0.25.2` | BSD-3-Clause from the release text. [Release license](https://github.com/hgrecco/pint/blob/0.25.2/LICENSE) |
| SciPy | `1.18.1` | BSD-3-Clause core. Conditional for wheel components listed in its installed `scipy-1.18.1.dist-info/LICENSE.txt`. [Release license](https://github.com/scipy/scipy/blob/v1.18.1/LICENSE.txt), [release artifacts](https://pypi.org/project/scipy/1.18.1/) |
| build123d | `0.13.0` | Apache-2.0 core. Keep its CadQuery attribution and bundled notices. [Release license](https://github.com/gumyr/build123d/blob/v0.13.0/LICENSE), [release notice](https://github.com/gumyr/build123d/blob/v0.13.0/NOTICE) |
| `cadquery-ocp-novtk` | `8.0.1.1.0` | Apache-2.0 for OCP binding code, verified in source release `8.0.1.1`. Conditional for OCCT and the delocated native libraries. The wheel installer metadata declares Apache-2.0 and lists no wheel-level license file. [Exact wheel release](https://pypi.org/project/cadquery-ocp-novtk/8.0.1.1.0/), [binding license](https://github.com/CadQuery/OCP/blob/8.0.1.1/LICENSE) |
| SQLAlchemy | `2.1.9` | MIT. [Release license](https://github.com/sqlalchemy/sqlalchemy/blob/rel_2_1_9/LICENSE) |
| Alembic | `1.20.1` | MIT. [Release license](https://github.com/sqlalchemy/alembic/blob/rel_1_20_1/LICENSE) |
| `psycopg[binary]` | `3.3.9` | `psycopg` and `psycopg-binary` both resolve to `3.3.9` and ship `LICENSE.txt` with LGPL-3.0 terms (`LGPL-3.0-only` in release metadata). Conditional for image distribution and additional native components. [Release license](https://github.com/psycopg/psycopg/blob/3.3.9/LICENSE.txt), [binary release](https://pypi.org/project/psycopg-binary/3.3.9/) |
| argon2-cffi | `25.1.0` | MIT. The `argon2-cffi-bindings@26.2.0` wrapper is separately MIT. [Wrapper release license](https://github.com/hynek/argon2-cffi/blob/25.1.0/LICENSE), [bindings release license](https://github.com/hynek/argon2-cffi-bindings/blob/26.2.0/LICENSE) |
| email-validator | `2.4.0` | Unlicense from the wheel's `licenses/LICENSE`. [Exact release artifacts](https://pypi.org/project/email-validator/2.4.0/), [publisher license](https://github.com/JoshData/python-email-validator/blob/main/LICENSE) |
| `PyJWT[crypto]` | `2.15.1` | MIT for PyJWT. The extra resolves `cryptography@51.0.0` under Apache-2.0 **or** BSD-3-Clause. Conditional for the cryptography wheel payload. [PyJWT release license](https://github.com/jpadilla/pyjwt/blob/2.15.1/LICENSE), [cryptography release terms](https://github.com/pyca/cryptography/blob/51.0.0/LICENSE) |
| HTTPX | `0.28.1` | BSD-3-Clause. [Release license](https://github.com/encode/httpx/blob/0.28.1/LICENSE.md) |
| pytest (development) | `8.4.2` | MIT. [Release license](https://github.com/pytest-dev/pytest/blob/8.4.2/LICENSE) |

### Resolved Python transitives and native payloads

The backend image had 89 installed distributions including `pip`. The host had 92, adding pytest, `iniconfig==2.3.1` and `pluggy==1.7.0` (MIT from their wheel license files). The groups below record the remaining image distributions after the direct requirements and extras already named above. Licenses are package-level classifications based on the wheel files. The native and vendored evidence gaps apply independently.

| Core license screen | Exact image versions |
| --- | --- |
| MIT | `annotated-doc==0.0.7`, `annotated-types==0.8.0`, `anyio==4.16.0`, `charset-normalizer==3.5.3`, `dataclasses-json==0.6.7`, `Deprecated==3.0.1`, `executing==2.3.0`, `fonttools==4.69.1`, `h11==0.16.0`, `jedi==0.20.1`, `Mako==1.4.3`, `marshmallow==3.26.2`, `mypy_extensions==1.2.0`, `narwhals==2.30.0`, `parso==0.8.7`, `pip==26.2.2`, `platformdirs==4.14.9`, `pure_eval==0.2.4`, `pydantic==2.14.4`, `pydantic_core==2.50.5`, `pygltflib==1.16.5`, `pyparsing==3.3.3`, `stack-data==0.6.3`, `svgelements==1.9.6`, `svgpathtools==1.8.0`, `svgwrite==1.4.3`, `trianglesolver==1.2`, `typing-inspect==0.9.0`, `typing-inspection==0.4.5`, `urllib3==2.8.0`, `wcwidth==0.9.5` |
| BSD-3-Clause | `click==8.5.1`, `cloudpickle==3.1.3`, `flexcache==0.3`, `flexparser==0.4`, `httpcore==1.0.9`, `idna==3.20`, `ipython==9.19.1`, `ipython_pygments_lexers==1.1.1`, `joblib==1.6.0`, `lib3mf==2.5.0`, `MarkupSafe==3.0.4`, `matplotlib-inline==0.2.2`, `mpmath==1.3.0`, `prompt_toolkit==3.0.53`, `psutil==7.2.2`, `pycparser==3.12`, `scikit-learn==1.9.1`, `starlette==0.49.3`, `sympy==1.14.0`, `threadpoolctl==3.8.0`, `traitlets==5.16.1`, `webcolors==24.8.0` |
| Apache-2.0 | `anytree==2.13.0`, `asttokens==3.0.2`, `bd_materials==0.2.6`, `ocp_gordon==0.3.1`, `ocpsvg==0.7.0`, `requests==2.34.2`, `threejs-materials==1.2.5` |
| BSD-2-Clause | `Pygments==2.21.0`, `wrapt==2.5.2` |
| ISC | `dnspython==2.9.2`, `pexpect==4.9.0`, `ptyprocess==0.7.0` (its release license resolves `UNKNOWN` installer metadata) |
| Other or alternate terms | `cffi==2.1.1` (MIT-0 core), `certifi==2026.11.20` (MPL-2.0 CA bundle), `packaging==26.4` (Apache-2.0 **or** BSD-2-Clause), `pillow==13.0.0` (MIT-CMU core), `typing_extensions==4.16.0` (PSF-2.0) |
| Declaration only | `cadquery-ocp-proxy==8.0.1.1.0` (Apache-2.0 declared). The installed proxy has no separate license file. [Exact proxy release](https://pypi.org/project/cadquery-ocp-proxy/8.0.1.1.0/) |

Ten transitive/tool versions differed in the test virtual environment. There it used `annotated-doc==0.0.5`, `certifi==2026.10.23`, `click==8.5.0`, `fonttools==4.68.0`, `packaging==26.3`, `pip==24.3.1`, `platformdirs==4.14.5`, `pydantic==2.14.2`, `pydantic_core==2.50.2`, and `typing-inspection==0.4.4`, with the same corresponding core-license classifications. The direct pins leave transitive resolution and wheel hashes open. Preserve the exact artifact resolution for each release.

| Binary or bundled content | License finding and open condition |
| --- | --- |
| OCCT `8.0.1` inside the OCP wheel | **Verified terms, conditional distribution.** The image contains the `libTK*` 8.0.1 shared libraries. OCCT `V8_0_1` carries LGPL-2.1-only with the Open CASCADE exception 1.0. The exception addresses certain header-derived object code. Review the applicable notice, corresponding source and modified-library replacement provisions for the actual image. Preserve the exact OCCT source and patch/build inputs. [OCCT license](https://github.com/Open-Cascade-SAS/OCCT/blob/V8_0_1/LICENSE_LGPL_21.txt), [OCCT exception](https://github.com/Open-Cascade-SAS/OCCT/blob/V8_0_1/OCCT_LGPL_EXCEPTION.txt) |
| FreeImage and LibRaw inside the no-VTK OCP wheel | **Conditional.** The Linux wheel includes `libfreeimage` and `libraw`, also observed in the image. Library version calls on the host wheel identify FreeImage `3.17.0` and LibRaw `0.19.5`. FreeImage offers its own FreeImage Public License (FIPL) or GPL terms. LibRaw `0.19.5` offers LGPL 2.1 or CDDL 1.0. The wheel metadata leaves the applicable redistribution choices and patched source mapping open. Preserve any supplemental codec terms and acknowledgments for the supplied artifacts. [FreeImage 3.17.0 source release](https://sourceforge.net/projects/freeimage/files/Source%20Distribution/3.17.0/), [FreeImage licensing](https://freeimage.sourceforge.io/license.html), [FIPL text](https://freeimage.sourceforge.io/freeimage-license.txt), [LibRaw release copyright](https://raw.githubusercontent.com/LibRaw/LibRaw/0.19.5/COPYRIGHT) |
| NumPy, SciPy and scikit-learn Linux wheels | **Conditional.** NumPy's configuration reports OpenBLAS `0.3.30`. SciPy reports the `0.3.31.dev` build, whose exact upstream commit remains open. The NumPy and SciPy wheel notices identify OpenBLAS, LAPACK, libgfortran (GPL-3.0-or-later with GCC Runtime Library Exception 3.1) and libquadmath (LGPL-2.1-or-later). The scikit-learn `1.9.1` wheel documents bundled `libgomp`. Keep the platform-specific notices and map each native runtime and source to the shipped wheel before distribution. [OpenBLAS 0.3.30 license](https://github.com/OpenMathLib/OpenBLAS/blob/v0.3.30/LICENSE), [NumPy wheel notices](https://github.com/numpy/numpy/blob/v2.3.4/tools/wheels/LICENSE_linux.txt) |
| `psycopg-binary` and `cryptography` wheels | **Conditional.** Psycopg's image reports libpq `18.6` (PostgreSQL License). The host `psycopg-binary` wheel reports OpenSSL `3.5.9` (Apache-2.0) and includes LDAP, Kerberos, SASL and other libraries. The `cryptography` wheel in the image reports OpenSSL `4.1.1` (Apache-2.0). The complete native library and vendored Rust source inventory remains open. [libpq 18.6 source terms](https://github.com/postgres/postgres/blob/REL_18_6/COPYRIGHT), [OpenSSL 3.5.9 license](https://github.com/openssl/openssl/blob/openssl-3.5.9/LICENSE.txt), [OpenSSL 4.1.1 license](https://github.com/openssl/openssl/blob/openssl-4.1.1/LICENSE.txt) |
| Lower-level libraries and data | **Conditional or unknown by payload.** OCP also brings codec, font and runtime libraries including OpenEXR/IlmBase, FreeType, TIFF and libgomp. Pillow includes codec and font libraries. `lib3mf==2.5.0` has a BSD-3-Clause core license. Native subcomponent patch sets and all linkage/file-level terms for these wheels, CFFI, and Argon2 bindings still need release-artifact evidence. The `certifi` MPL-2.0 data and notices, pip's vendored notices and the applicable fonttools supplemental terms also belong in the distribution inventory. [lib3mf release license](https://github.com/3MFConsortium/lib3mf/blob/v2.5.0/LICENSE), [Pillow release license](https://github.com/python-pillow/Pillow/blob/13.0.0/LICENSE), [certifi release terms](https://github.com/certifi/python-certifi/blob/2026.11.20/LICENSE) |

## Container, CI and bundled assets

The Dockerfiles and Compose use image tags. These are the component versions observed in the baseline images. Core application texts do not cover the complete Debian or Alpine base, native packages, linked libraries or Mailpit's embedded dependencies.

| Declaration or asset | Observed version and evidence |
| --- | --- |
| `node:22-alpine` | Build-only image, Node `22.23.5` with MIT core and bundled notices in the release `LICENSE`. [Node 22.23.5 license and notices](https://github.com/nodejs/node/blob/v22.23.5/LICENSE) |
| `python:3.13-slim` | CPython `3.13.18`, PSF license and accompanying notices. The image also has Debian packages. `libgl1` `1.7.0-1+b2` includes mixed upstream notices in its copyright file. `libx11-6` `2:1.8.12-1` and `libxext6` `2:1.3.4-1+b3` include X.Org permissive notices. The image-wide OS package/license mapping remains open. [CPython 3.13.18 license and notices](https://github.com/python/cpython/blob/v3.13.18/LICENSE) |
| `nginxinc/nginx-unprivileged:stable-alpine` | Nginx `1.30.6`, BSD-2-Clause for the nginx server. The image layers and linked packages remain artifact-specific. [Nginx 1.30.6 license](https://raw.githubusercontent.com/nginx/nginx/release-1.30.6/LICENSE) |
| `postgres:18-alpine` | PostgreSQL `18.7`, PostgreSQL License for PostgreSQL proper. [PostgreSQL 18.7 copyright](https://github.com/postgres/postgres/blob/REL_18_7/COPYRIGHT) |
| `axllent/mailpit:v1.34.1` | Development service, Mailpit `1.34.1`, MIT core. Review its Go and frontend components if redistributing the development stack. [Mailpit release license](https://github.com/axllent/mailpit/blob/v1.34.1/LICENSE), [Go module manifest](https://github.com/axllent/mailpit/blob/v1.34.1/go.mod) |
| `actions/checkout@v4` | CI-only, floating major reference in `.github/workflows/blank.yml`. The exact resolved action commit and bundled notices were outside this run. |
| `frontend/public/fonts/inter-latin.woff2` | **Verified OFL-1.1.** Font metadata reports Inter `4.001`. SHA-256 `3100e775e8616cd2611beecfa23a4263d7037586789b43f035236a2e6fbd4c62`. The bundled `frontend/public/fonts/inter-OFL.txt` identifies the Inter Project authors and is present in the nginx webroot. Keep the OFL and review the license conditions for any modified font build. [Inter 4.001 upstream notice](https://github.com/google/fonts/blob/e1d648010/ofl/inter/OFL.txt) |
| T360 source, icons and landing artwork | **Unknown distribution terms for T360 source and some assets.** The tracked checkout lacks a root project license. The public landing renders local WebP, SVG and mesh assets. The repository establishes what ships, with incomplete source and rights records for the binary artwork and mesh. |

OpenCADStudio is a workflow reference in the repository documentation. Its crates are absent from the declared or locked dependency sets. The migration uses the current T360 code and independently designed presentation. [Repository reference review](../reference/opencadstudio-analysis.md)

## Release follow-up

1. Include `3rdpartylicenses.txt` in the nginx artifact. Keep applicable dependency and font notices with each release and verify their availability in the final image.
2. Record exact target wheel filenames and hashes and OCI image digests. Generate an inventory from the assembled artifacts so bundled shared libraries, OS packages and vendored code are visible alongside npm and Python package versions.
3. For redistributed backend images, close the OCCT, Psycopg, FreeImage, LibRaw and numerical-runtime conditions against their actual binaries. Record selected terms, relevant license and notice texts, corresponding source and patches, and any required library substitution or relinking path. Confirm the source mapping for remaining native libraries or use a build with documented provenance.
4. Resolve the project and asset provenance items before public redistribution. Review the exact release artifacts again when versions, build platforms, base images or the distribution model change. [Tracked migration task](../../PROJECT_PLAN.md#t360-modeling-workspace-migration)
