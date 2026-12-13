# RoadSentinel AI

[![Live Demo](https://img.shields.io/badge/Live_Demo-Vercel-1F4E3D?style=for-the-badge&logo=vercel&logoColor=white)](https://roadsentinel-subhasish.vercel.app)
[![React](https://img.shields.io/badge/React-18.2-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)](frontend/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.2-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](frontend/)
[![Django REST](https://img.shields.io/badge/Django_REST-DRF-092E20?style=for-the-badge&logo=django&logoColor=white)](backend/)
[![YOLO26](https://img.shields.io/badge/YOLO26-ByteTrack-4F46E5?style=for-the-badge)](ml/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Neon-0064A5?style=for-the-badge&logo=postgresql&logoColor=white)](backend/roadsentinel_backend/settings.py)

**Proactive Aerial Traffic Risk Auditing & Safety Engineering Platform.**  
RoadSentinel AI replaces reactive, post-crash traffic reviews with automated overhead computer vision, frame-level Time-to-Collision (`TTC`) physics telemetry, hybrid ML risk classification, and evidence-backed engineering dossiers.

> **Live Portal:** **[https://roadsentinel-subhasish.vercel.app](https://roadsentinel-subhasish.vercel.app)** — Sign in with one click using the **Quick Demo Role Credentials** buttons on `/login`.

---

## Why RoadSentinel AI? (The Problem & Core USP)

Traditional road-safety interventions—speed breakers, signal retiming, lane channelization, or road widening—typically happen **reactively after collisions occur**. Reviewing raw drone or elevated CCTV footage manually cannot quantify closing speeds or near-miss dynamics at scale.

**RoadSentinel AI shifts traffic safety upstream from post-accident reaction to proactive near-miss auditing:**

* **Core USP — AI Safety Engineering Recommendation System:** Instead of stopping at bounding boxes, RoadSentinel AI aggregates 2×2 spatial-zone conflict clusters (`Zone A`–`Zone D`) and kinematic telemetry (`TTC`, minimum pixel clearance, closing velocity) into prioritized, evidence-grounded engineering interventions (`SPEED_MANAGEMENT`, `LANE_MANAGEMENT`, `INTERSECTION_DESIGN`, `PEDESTRIAN_SAFETY`, `TRAFFIC_SIGNAL_REVIEW`)—paired with timestamp jump links directly to the offending video frame.
* **One-Click Executive Safety Dossiers:** Generates comparative fleet-baseline scorecards (Safety Grade & Index), auto-written operational briefings, printable **ReportLab PDF Safety Briefs**, and full **CSV Telemetry Ledgers** for municipal engineers and transport authorities.

---

## Live Demo & Quick Access

Explore the deployed application at **[https://roadsentinel-subhasish.vercel.app](https://roadsentinel-subhasish.vercel.app)** using the built-in one-click role buttons on the sign-in screen:

| Role | Username | Password | RBAC Permissions & Workspace Access |
| :--- | :--- | :--- | :--- |
| **Traffic Operator** | `operator` | `operator123` | Full analytics dashboard, interactive video overlay & timeline scrubber, upload & processing job monitor, risk directory, PDF/CSV report generation |
| **Administrator** | `admin` | `admin123` | All Operator capabilities plus cross-tenant system oversight and User Admin RBAC directory (`/admin/users`) |
| **Government Authority** | `authority` | `authority123` | Read-only executive oversight across Fleet Dashboard, Risk Events Directory, Video Workspace, AI Recommendations, and PDF/CSV Dossiers (`/upload` and `/jobs` restricted by RBAC guards) |

> **Deployment Architecture Note:** The live Vercel deployment serves **7 pre-analyzed H.264 aerial clips** (plus a baseline telemetry corridor) backed by **Neon Serverless PostgreSQL** for zero-wait inspection and video scrubbing. Full raw video upload and asynchronous **YOLO26 + ByteTrack + XGBoost** inference execute in the **Docker + Celery + Redis** worker stack described below.

---

## Key Engineering Highlights & Verified Metrics

| Engineering Area | Verified Implementation & Results |
| :--- | :--- |
| **Fleet Telemetry Scale** | **8** ingested clips, **25,998** scored pairwise vehicle interactions, **1,493** high-risk near-miss conflicts, and **0.49s** lowest detected Time-to-Collision (`TTC`) across live dashboard analytics |
| **Aerial Domain-Shift Recovery** | Fine-tuned `yolo26n` on **500** temporally split 4K overhead frames (**53,120** bounding-box annotations), lifting aerial car recall from **10.9%** (COCO baseline) to **75.5%** while eliminating parked-vehicle noise via displacement filtering |
| **Hybrid Physics + ML Risk Engine** | Deterministic kinematic safety guardrail (`RULE_HIGH_OVERRIDE` over `TTC`, pixel clearance, closing speed, and heading divergence) paired with an `XGBoost` risk classifier (`0.70` confidence gate) so rare critical near-misses are captured reliably on imbalanced traffic data |
| **Browser-Ready Video & Serverless Monorepo** | FFmpeg `libx264` transcoding (`-pix_fmt yuv420p -movflags +faststart`), split Vercel vs. ML dependency manifests, lazy-loaded ML pipeline imports, `CONN_MAX_AGE=0` for Neon pooling, and atomic `bulk_create(..., batch_size=1000)` DB ingestion |
| **Backend Reliability & RBAC** | **10** modular Django apps, **13** ORM models, 3-tier Role-Based Access Control, and **43/43** backend unit tests passing (`python manage.py test`) |

---

## System Architecture

```mermaid
flowchart LR
    A["Overhead Drone / CCTV Video"] --> B["YOLO26 + ByteTrack Tracking"]
    B --> C["Stationary Filter & Causal Smoothing"]
    C --> D["Kinematic Feature Engineering (TTC, Clearance, Closing Speed)"]
    D --> E["Hybrid Risk Engine (RULE_HIGH_OVERRIDE + XGBoost)"]
    E --> F["Spatial-Zone AI Recommendations & ReportLab PDFs"]
    E --> G["Django DRF API + Neon PostgreSQL"]
    F --> G
    B -->|"FFmpeg H.264 +faststart"| H["React 18 + TypeScript Workspace"]
    G --> H
```

1. **Detection & Tracking (`ml/src/`):** `YOLO26` (`yolo26s.pt` @ 1280px) + `ByteTrack` assigns persistent vehicle IDs, filters stationary parked vehicles by displacement ratio, removes duplicate IoU tracks, and applies a causal trailing moving average (`window=5`) with zero future-frame lookahead leakage.
2. **Physics & Hybrid ML Scoring (`ml/src/risk/`):** Computes pairwise `TTC`, minimum pixel separation, closing velocity, and heading divergence; scores interactions with distance-gated physics rules (`600 px` gate) combined with a `scikit-learn` + `XGBoost` pipeline and a safety-first `RULE_HIGH_OVERRIDE` guardrail.
3. **Ingestion & API (`backend/`):** `ingest_pipeline_outputs()` atomically persists detections, tracks, trajectories, interactions, grouped `RiskEvent` records, `VideoRiskSummary`, `RiskZoneSummary`, and validated `Recommendation` objects to PostgreSQL via batched `bulk_create`.
4. **Interactive Frontend (`frontend/`):** React + TypeScript SPA featuring an annotated HTML5 video theater with live conflict HUD, clickable timeline severity scrubber, fleet telemetry gauges, and one-click PDF/CSV dossier exports.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 18.2, TypeScript 5.2, Vite 5.1, React Router 6, Axios, Lucide React, HTML5 Video + Custom SVG Charts |
| **Backend** | Django 5+, Django REST Framework 3.15+, DRF Token/Session Auth, `django-cors-headers`, ReportLab 4.1+ (PDF), WhiteNoise |
| **ML / CV Pipeline** | Ultralytics YOLO26, ByteTrack, OpenCV, PyTorch, XGBoost 2+, scikit-learn 1.5+, Pandas, NumPy, Joblib, FFmpeg (`imageio-ffmpeg`) |
| **Database & Queue** | Neon Serverless PostgreSQL (prod), PostgreSQL 15 Alpine (Docker), SQLite (dev/test), Celery 5.4+, Redis 7 |
| **Deployment** | Vercel Serverless Monorepo (`api/index.py` WSGI + Vite static SPA + `/demo-videos/`), Docker & Docker Compose |

---

## Screenshots Gallery

<!-- Drop your final curated screenshots into docs/screenshots/ and uncomment the lines below -->
<!--
| Hero: Annotated CV Overlay & Conflict Inspector | Fleet Command Dashboard |
| :---: | :---: |
| ![Video Analysis Workspace](docs/screenshots/01-video-analysis-hero.png) | ![Command Dashboard](docs/screenshots/02-dashboard-overview.png) |

| Risk Events Telemetry Directory | Safety Dossier & Export Studio |
| :---: | :---: |
| ![Risk Events Directory](docs/screenshots/03-risk-events.png) | ![Safety Dossier Studio](docs/screenshots/04-reports-studio.png) |
-->

*Screenshots directory ready at `docs/screenshots/` — add exported showcase captures there to display them above.*

---

## Project Structure

```text
RoadSentinel-AI/
├── api/
│   └── index.py                     # Vercel Python WSGI entrypoint for Django
├── backend/
│   ├── accounts/                    # Custom User model, 3-role RBAC permissions, token auth
│   ├── core/management/commands/    # seed_demo & ingest_demo_clips CLI pipelines
│   ├── dashboard/                   # Fleet KPI, distribution, timeline & heatmap endpoints
│   ├── detections/                  # Frame-level detection persistence & serializers
│   ├── processing/                  # Celery tasks, progress tracker, H.264 FFmpeg transcoder
│   ├── reports/                     # Executive PDF (ReportLab) & CSV dossier generator
│   ├── risks/                       # Interactions, RiskEvents, Zone summaries & Recommendations
│   ├── roadsentinel_backend/        # Django settings, Celery config & URL routing
│   ├── tracking/ & trajectories/    # Moving-track filtering & smoothed path telemetry
│   └── videos/                      # Video upload, validation & processed stream metadata
├── frontend/
│   ├── public/demo-videos/          # 7 pre-analyzed H.264 clips for instant live playback
│   └── src/
│       ├── api/                     # Axios client & media URL resolver
│       ├── components/              # Navbar, Sidebar, VideoPlayerOverlay + timeline scrubber
│       └── pages/                   # Dashboard, VideoAnalysis, RiskEvents, Reports, Jobs, Upload, Admin
├── ml/
│   ├── models/                      # Trained XGBoost & preprocessing pipeline artifacts
│   └── src/                         # Frozen YOLO26, ByteTrack, feature, hybrid risk & recommendation engine
├── docs/                            # Architecture specs & aerial detection audit reports
├── docker-compose.yml               # Full local stack: Postgres 15, Redis 7, Django, Celery, Vite
├── requirements.txt                 # Lightweight serverless API dependencies (Vercel)
└── vercel.json                      # Vercel monorepo build & API/SPA rewrite configuration
```

---

## Local Development & Testing

### Option A: Full Stack with Docker Compose (Recommended for Live Video Processing)
Starts PostgreSQL 15, Redis 7, Django API (`:8000`), Celery ML worker, and React Vite frontend (`:5173`):

```bash
cp .env.example .env
docker-compose up --build
```

In a new terminal, apply migrations and seed the 3 demo accounts + baseline clip:

```bash
docker-compose exec django python manage.py migrate
docker-compose exec django python manage.py seed_demo
```

### Option B: Manual Local Setup

```bash
# 1. Configure environment
cp .env.example backend/.env

# 2. Install backend + ML dependencies
python -m venv venv
source venv/bin/activate        # Windows: .\venv\Scripts\activate
pip install -r backend/requirements.txt

# 3. Migrate database & seed demo users/data
python backend/manage.py migrate
python backend/manage.py seed_demo

# 4. Run Django API (Terminal 1)
python backend/manage.py runserver 0.0.0.0:8000

# 5. Run Celery worker for async video processing (Terminal 2)
cd backend && celery -A roadsentinel_backend worker --loglevel=info

# 6. Run React + Vite frontend (Terminal 3)
cd frontend && npm install && npm run dev
```

### Offline Demo Clip Ingestion (Re-process & Transcode to H.264)
Runs the local YOLO26 + ByteTrack + XGBoost pipeline on clips in `ml/data/demo_clips/`, transcodes playable H.264 MP4s to `frontend/public/demo-videos/`, and writes structured telemetry to the active database:

```bash
python backend/manage.py ingest_demo_clips --force
```

### Run Backend Test Suite (43 Tests)

```bash
cd backend
python manage.py test
```
