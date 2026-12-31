# NoyyalSense · Smart Tiruppur

<div align="center">

### Maps and a 3D model for exploring Tiruppur’s water data, models, and provenance

**Map the basin · inspect source data · compare scenarios · review evidence**

![Next.js 15](https://img.shields.io/badge/Next.js-15-111827?logo=next.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Prisma-4169E1?logo=postgresql&logoColor=white)
![MapLibre](https://img.shields.io/badge/MapLibre-GL-396CB2)
![Three.js](https://img.shields.io/badge/Three.js-Terrain-black?logo=threedotjs)

[Explore the map](#explore-the-application) · [Architecture](#how-the-system-fits-together) · [Security](#security-and-access-layers) · [Run locally](#run-locally) · [Data limits](#data-and-scientific-limits)

<br />

<img src="docs/readme-architecture-stack.svg" alt="Isometric view of the Smart Tiruppur application, API security, domain services, data storage, and GIS inputs" width="900" />

<sub>Isometric system overview · the production UI also includes a Three.js terrain viewer.</sub>

</div>

> **Research prototype:** NoyyalSense provides geospatial exploration and decision-support tools. It is not an operational environmental monitoring network, a regulatory determination system, or a substitute for field investigation.

<details>
<summary><strong>What can I explore?</strong></summary>

| Workspace | What it supports |
| --- | --- |
| Map and 3D model | Browse mapped roads, river geometry, facilities and station metadata. Explore the [MapLibre prototype code](app/terrain-map-prototype) or [Three.js terrain code](app/terrain). |
| Flood screening | Compare modelled rainfall scenarios at six static sector points. Outputs are not flood boundaries or validated hydraulic forecasts. |
| Groundwater | Review FIRKA-level assessment baselines and hypothetical extraction scenarios. Registry sample provenance is disclosed as unverified. |
| Pollution tracing | Explore heuristic routes based on mapped river geometry and synthetic demonstration flows. A route is not evidence of a real discharge or causal connection. |
| Scenario comparison | Compare model outputs and assumptions across flood, groundwater, and STERI views. |
| Evidence and actions | Review role-protected reports, recommendations, and audit information where available. |
| Digital Product Passports | Inspect organized product records and their provenance. A passport does not independently prove compliance or environmental stewardship. |

</details>

## How the system fits together

The diagram below reflects the current repository architecture. Expand the groups to explore the flow; select a node to jump to its source folder or documentation.

<details open>
<summary><strong>Interactive architecture map</strong></summary>

```mermaid
flowchart LR
  subgraph INPUTS["Sources and inputs"]
    OSM["OpenFreeMap / OpenStreetMap<br/>mapped vector data"]
    DEM["Copernicus GLO-30 DSM<br/>derived terrain grid"]
    REG["CGWB FIRKA assessment<br/>TNPCB station metadata"]
    DEMO["Synthetic demo facilities,<br/>stations and scenario inputs"]
    REPORTS["Persisted citizen reports<br/>and operator records"]
  end

  subgraph CORE["GIS, provenance and models"]
    GIS["GIS normalization<br/>and terrain sampling"]
    PROV["Canonical provenance<br/>and availability"]
    MODELS["Flood · STERI · groundwater<br/>trace · prediction analysis"]
  end

  subgraph APP["Next.js application and API"]
    AUTH["Session validation<br/>role and unit access"]
    GUARD["Request validation · rate limits<br/>safe upstream proxy"]
    ROUTES["App Router pages<br/>and API handlers"]
  end

  subgraph STORE["Persistence"]
    DB[("PostgreSQL<br/>via Prisma")]
    UPSTREAM["Configured ledger / inference /<br/>groundwater upstreams"]
  end

  subgraph UI["Visualizations and decision support"]
    MAP["MapLibre<br/>/terrain-map-prototype"]
    TERRAIN["Three.js<br/>/terrain"]
    PANELS["Provenance panels<br/>and scenario views"]
  end

  OSM --> GIS
  DEM --> GIS
  REG --> PROV
  DEMO -. "explicitly synthetic" .-> PROV
  REPORTS --> PROV
  GIS --> MODELS
  PROV --> MODELS
  PROV --> ROUTES
  MODELS --> ROUTES
  AUTH --> ROUTES
  GUARD --> ROUTES
  ROUTES <--> DB
  ROUTES <--> UPSTREAM
  ROUTES --> MAP
  ROUTES --> TERRAIN
  ROUTES --> PANELS
  PROV --> PANELS

  click GIS "https://github.com/THISHA-SAMPATH/smart-tiruppur/tree/main/lib/digital-twin" "GIS and terrain code"
  click PROV "https://github.com/THISHA-SAMPATH/smart-tiruppur/tree/main/lib/provenance" "Canonical provenance code"
  click AUTH "https://github.com/THISHA-SAMPATH/smart-tiruppur/tree/main/lib/auth.ts" "Session implementation"
  click GUARD "https://github.com/THISHA-SAMPATH/smart-tiruppur/tree/main/lib/upstream-proxy.ts" "Upstream request safeguards"
  click MAP "https://github.com/THISHA-SAMPATH/smart-tiruppur/tree/main/app/terrain-map-prototype" "MapLibre prototype"
  click TERRAIN "https://github.com/THISHA-SAMPATH/smart-tiruppur/tree/main/app/terrain" "Three.js terrain page"
```

**Persistence boundary:** PostgreSQL/Prisma stores application records such as accounts, reports, actions, and rate-limit buckets. External service proxies are separate boundaries; the map’s GIS layers are not a measurement database.

For a detailed implementation-grounded figure, see [FIG-08 — System Architecture](docs/research/figures/fig-08-system-architecture.svg).

</details>

## Data and scientific limits

The interface distinguishes the origin of an output from the inputs used to produce it. The labels below describe data types, not quality guarantees.

| Label | Meaning in this project | Examples and limits |
| --- | --- | --- |
| **Open data / mapped** | Public or community-maintained spatial information | OpenFreeMap / OpenStreetMap vector data and mapped geometry; coverage and positional accuracy vary by source. |
| **Historical / registry** | Published assessment or registry metadata | FIRKA assessment baselines and station locations. Station metadata does not mean live readings; individual groundwater registry sample origins may be unverified. |
| **Derived** | Calculation or transformation of available inputs | GIS processing, ratios, scenario deltas, and sampled terrain-grid values. Derived values inherit input limitations. |
| **Estimated** | Approximate parameter rather than a surveyed measurement | Some building display heights and static flood-sector parameters. |
| **Modelled** | Result generated by a method using stated assumptions | Flood screening, scenario comparisons, and heuristic pollution pathways. They are not observed outcomes or independently validated forecasts. |
| **Simulated** | Synthetic demonstration input or scenario | Demo facility/station values and hypothetical stress multipliers. They must not be interpreted as field observations. |
| **Unavailable** | Evidence or measurement not established | Missing source values, timestamps, validation, calibration, or observation records remain unavailable. |

<details>
<summary><strong>Important source notes</strong></summary>

- **Copernicus GLO-30:** the source is a Digital Surface Model (DSM), not a surveyed bare-earth terrain model. It can include buildings and vegetation. The runtime grid is resampled for practical browser use; resampling does not create finer source resolution. See [DEM acquisition and validation](docs/DEM_ACQUISITION_AND_VALIDATION.md).
- **Flood:** the current screening uses six sector points and estimated static parameters. It does not solve 2D shallow-water equations and does not provide an inundation boundary or validated hydraulic forecast.
- **Pollution trace:** paths use mapped geometry and synthetic flow assumptions. A displayed connection does not establish a real drain, discharge, pollutant plume, or causal source.
- **Groundwater:** FIRKA assessment values and unverified registry samples are separate. Completeness is not calibrated model confidence, and registry values are not promoted to timestamped, station-verified live measurements.
- **TNPCB:** station coordinates/metadata do not imply live TNPCB observations. Demo station values are labeled simulated.
- **TNGIS roads:** the regional extract is kept outside public assets because redistribution permission is undocumented. The local development access flag is an access gate, not a license to publish or redistribute the file.
- **DPP:** a passport organizes records and provenance; it does not itself establish compliance, certification, or stewardship.

See [Data Provenance](docs/research/data-provenance.md), [Digital Twin Coordinates](docs/DIGITAL_TWIN_COORDINATES.md), and the [validation matrix](docs/research/validation-matrix.md) for more detail.

</details>

## Security and access layers

Security is applied at several boundaries. These controls reduce risk but do not amount to a completed independent security certification.

| Layer | Implemented controls |
| --- | --- |
| Identity and sessions | Password verification uses bcrypt; signed HS256 session tokens use `JWT_SECRET` and an HttpOnly, SameSite=Lax cookie (Secure in production). Production rejects missing, placeholder, or shorter-than-32-character JWT secrets. Account activity and token-version checks support session invalidation. |
| Role and record access | Roles include `ADMIN`, `REGULATOR`, `INDUSTRY`, `GROUNDWATER_OFFICER`, and `CITIZEN`. Page middleware checks roles and industry-unit scope; server pages and API handlers also enforce their own authorization where required. |
| Request handling | Security helpers provide same-origin checks for protected requests, bounded JSON parsing, input validation, redacted errors, and controlled response handling. API routes must apply the checks appropriate to their operation. |
| Abuse controls | Shared PostgreSQL-backed fixed-window rate limits use HMAC-SHA256 keyed identifiers. `RATE_LIMIT_KEY_SECRET` is separate from the JWT secret. Production or configured-PostgreSQL operation fails closed when required rate-limit configuration or storage is unavailable. |
| Upstream requests | Production upstream URLs require HTTPS and reject credentials, unsafe URL components, and disallowed local/private/metadata targets. DNS preflight and optional explicit host allowlists are available. These checks do not replace network egress controls. |
| Browser protections | `next.config.mjs` configures CSP, frame denial, MIME sniffing protection, referrer and permissions policies; production adds HSTS. CSP currently allows inline/eval script sources needed by the app, so it is not a strict nonce-only policy. |
| Restricted datasets | TNGIS regional road data is not a public asset. Its route is denied outside explicitly authorized local development, and the opt-in does not grant redistribution rights. |
| Initial administrator | Production does not seed default accounts. Use the documented bootstrap command; it rejects known demo/default passwords and does not print credentials. |

<details>
<summary><strong>Production configuration checklist</strong></summary>

- Store secrets in the deployment secret manager; do not commit `.env` files or paste secret values into issues or logs.
- Set independent random values for `JWT_SECRET` and `RATE_LIMIT_KEY_SECRET` (each at least 32 characters; the rate-limit key also has an entropy check). See [Rate Limiting Operations](docs/RATE_LIMITING.md).
- Configure `DATABASE_URL` for the intended PostgreSQL environment and apply reviewed Prisma migrations through the deployment process.
- Configure upstream URLs and, in production, explicit host allowlists where supported: `LEDGER_INTERNAL_URL` / `LEDGER_ALLOWED_HOSTS`, `GROUNDWATER_INTERNAL_URL` / `GROUNDWATER_ALLOWED_HOSTS`, and `INFERENCE_INTERNAL_URL` / `INFERENCE_ALLOWED_HOSTS`. Keep service tokens server-side (`LEDGER_INTERNAL_TOKEN`, `GROUNDWATER_INTERNAL_TOKEN`).
- On a non-Vercel reverse proxy, set `TRUST_PROXY_HEADERS=1` only if the trusted proxy overwrites forwarded client-IP headers. Never trust arbitrary client-supplied forwarding headers.
- Create the first administrator with [`docs/ADMIN_BOOTSTRAP.md`](docs/ADMIN_BOOTSTRAP.md). Do not use sample or shared production passwords.
- Keep TNGIS local access disabled except for an authorized development session. Never treat local access as publication permission.

</details>

### Security reporting

Do not post credentials, session tokens, database URLs, personal data, or exploit details in public issues. Use the repository’s private vulnerability reporting option if enabled; otherwise contact the maintainers privately with a concise reproduction. Rotate any secret that may have been exposed.

## Explore the application

After starting the app locally, open:

| Route | View |
| --- | --- |
| `/terrain-map-prototype` | MapLibre environmental investigation prototype |
| `/terrain` | Three.js terrain visualization |
| `/flood-analysis` | Flood screening and scenario analysis |
| `/groundwater` | Groundwater FIRKA workspace |
| `/scenarios` | Scenario comparisons |
| `/verify` | Public DPP verification view |
| `/about` | Project overview and scientific framing |

Protected workspaces require an account with an appropriate role. The repository does not provide shared production demo credentials.

## Run locally

### Prerequisites

- Node.js 20 LTS recommended (Next.js 15 requires Node.js 18.18 or newer).
- npm and a PostgreSQL database for persisted workflows.
- Git.

### 1. Install

```bash
git clone https://github.com/THISHA-SAMPATH/smart-tiruppur.git
cd smart-tiruppur
npm ci
```

### 2. Configure local environment

Create `.env.local` (never commit it) and provide your development database and independent secrets:

```dotenv
DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/DATABASE?sslmode=require"
JWT_SECRET="<independent-random-secret-at-least-32-characters>"
RATE_LIMIT_KEY_SECRET="<different-random-secret-at-least-32-characters>"
```

Generate secrets locally; run the command twice and use different outputs:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Set server-side upstream URL/token variables only for services you have configured. Do not place private service tokens in `NEXT_PUBLIC_*` variables. See the [rate-limit](docs/RATE_LIMITING.md) and [admin bootstrap](docs/ADMIN_BOOTSTRAP.md) guides.

### 3. Prepare the database and start

Use a dedicated development database, not production:

```bash
npx prisma generate
npx prisma migrate deploy
npm run dev
```

Open `http://localhost:3000`. The bootstrap guide explains how to provision an initial admin if needed. Do not expect shared default accounts.

### 4. Checks

```bash
npx tsc --noEmit --incremental false
npm test
```

`npm test` runs the offline suite. `npm run test:postgres` and `npm run test:e2e` have database safety requirements; use only a dedicated test database after verifying its identity and following the existing guards. Do not point tests at production.

### 5. Offline 3D showcase

`npm run showcase` writes `dist-showcase/noyyal-3d-showcase.html`: one file with a guided 3D story of the basin for talks. It opens from disk in Chrome or Edge without a server, login or internet connection. Facilities in it are simulated, building heights are estimated, and it contains no live readings.

The website shows the same story at `/3d`, with on-screen buttons and no login. `npm run build` creates that page; for `npm run dev`, run `npm run showcase:web` once first.

## Repository map

```text
app/                  Next.js pages and API route handlers
components/           Shared UI, maps, terrain and provenance components
lib/                  Authentication, APIs, domain services, GIS and provenance
prisma/               PostgreSQL schema and migrations
public/geo/           Public, reviewed GIS assets
data/restricted/      Restricted local-only datasets
docs/                 Security, data, operations and research documentation
tests/                Offline and guarded integration regression suites
e2e/                  Guarded Playwright configuration and helpers
```

<details>
<summary><strong>Core technologies</strong></summary>

- **Next.js App Router / React / TypeScript** — pages, API routes, and typed domain code.
- **Prisma / PostgreSQL** — application persistence.
- **MapLibre GL JS** — interactive vector map.
- **Three.js** — terrain and 3D rendering.
- **Canonical provenance model** — separates output classification, input basis, measurement availability, source metadata, methodology, and uncertainty.
- **External service proxies** — guarded server-to-server integration for configured inference, groundwater, and ledger services.

</details>

## Contributing and project status

This is an active research and decision-support prototype. Before adding a new layer or output, preserve source attribution, distinguish measurements from mapped metadata and model outputs, and show missing data as unavailable instead of inventing a value. See [contribution guidance](docs/research/methodology.md) and the [research documentation](docs/research/).

<div align="center">

**Built for transparent environmental exploration in Tiruppur.**
*Mapped data, estimates, simulations, and observations should remain clearly distinguishable.*

</div>
