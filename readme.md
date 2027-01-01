<div align="center">

# 🚀 CodeMaster

**A full-stack coding platform for college students — practice DSA, compete in timed contests, duel in real time, and learn together.**

[![React](https://img.shields.io/badge/React-19.1-61DAFB?logo=react&logoColor=white)](https://react.dev/)
[![Node.js](https://img.shields.io/badge/Node.js-20+-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![MongoDB](https://img.shields.io/badge/MongoDB-Atlas-47A248?logo=mongodb&logoColor=white)](https://www.mongodb.com/)
[![Redis](https://img.shields.io/badge/Redis-7-DC382D?logo=redis&logoColor=white)](https://redis.io/)
[![BullMQ](https://img.shields.io/badge/BullMQ-Async_Jobs-FF6B35?logo=redis&logoColor=white)](https://docs.bullmq.io/)
[![Socket.io](https://img.shields.io/badge/Socket.io-4.8-010101?logo=socketdotio&logoColor=white)](https://socket.io/)
[![Docker](https://img.shields.io/badge/Docker-Ready-2496ED?logo=docker&logoColor=white)](https://www.docker.com/)
[![k6](https://img.shields.io/badge/k6-Load_Tested-7D64FF?logo=k6&logoColor=white)](https://k6.io/)
[![License](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

[🔗 Live Demo](https://codermaster-project.vercel.app/) · [📖 Technical Docs (HLD, API, DB Schema)](https://codemaster-developer-documentation.netlify.app/) · [📈 Benchmark Report](backend/tests/BENCHMARK.md)

</div>

---

## 📑 Table of Contents

- [About](#-about)
- [Core Features](#-core-features)
- [Engineering Challenges Solved](#-engineering-challenges-solved)
- [Tech Stack](#️-tech-stack)
- [Architecture](#️-architecture)
- [Load Testing & Performance](#-load-testing--performance)
- [Getting Started](#-getting-started)
- [Project Structure](#-project-structure)
- [Environment Variables](#-environment-variables)
- [API Overview](#-api-overview)
- [Contributing](#-contributing)
- [License](#-license)
- [Acknowledgements](#-acknowledgements)
- [Contact](#-contact)

---

## 📌 About

**CodeMaster** is a MERN-stack online judge built around a **college-scoped ecosystem**. Students practice DSA problems, take part in timed coding and MCQ contests, challenge each other in **real-time 1v1 duels**, discuss in a community feed, and chat directly with admins.

What makes it different from a typical CRUD project: practice, contest and duel submissions are judged **asynchronously** by a BullMQ worker with retries and a dead-letter queue, Socket.io events travel across processes through **Redis**, and rate limiting on auth routes is **atomic** (Redis Lua).

---

## ✨ Core Features

| | Feature | Details |
| :-: | :-- | :-- |
| 🧩 | **Practice Arena** | DSA problems with search, difficulty/tag filters, infinite scroll |
| ⚡ | **Async Judging** | Sandboxed OnlineCompiler execution (C++, Java, Python, JS); submissions are judged by a BullMQ worker |
| 🏆 | **Coding Contests** | Timed, public/private, live leaderboard, 3-strike tab-switch violation tracking |
| 📝 | **MCQ Contests** | Timed quizzes, server-side grading, detailed result breakdown |
| ⚔️ | **Real-time Duels** | 1v1 battles with ELO rating, live opponent progress, spectator mode |
| 🎓 | **College Management** | Multi-tenant — scoped contests and internal leaderboards per college |
| 💬 | **Admin Chat** | Students chat with an online admin; full history persisted |
| 📢 | **Community Feed** | Posts, comments, upvotes |
| 🎥 | **Video Solutions** | Cloudinary-backed explanations with auto-generated thumbnails |
| 🤖 | **AI Doubt Solver** | Gemini-powered hints, code review, complexity analysis |
| 📊 | **User Profiles** | Submission heatmap, skill breakdown, global & college rank |

---

## 🧠 Engineering Challenges Solved

| Challenge | Root Cause | Solution |
| :-- | :-- | :-- |
| **Requests blocked while judging** | Synchronous execution can take several seconds | Submissions are queued in **BullMQ**; the API returns `202 Accepted` |
| **Judge failures left submissions stuck** | No timeout or failure handling | Timeouts, **3 retries with exponential backoff**, dead-letter queue and a sweeper for stale `pending` rows |
| **Retries could double-count results** | Jobs can run more than once | **Idempotent** processors using conditional updates |
| **Two duel winners / ELO applied twice** | Read-modify-write race | **Atomic** state transition and a one-time rating flag |
| **Account takeover via Google login** | Server trusted the email sent by the client | Server-side **Firebase ID token verification** |
| **Sockets trusted client-sent user IDs** | No handshake authentication | **JWT-authenticated** Socket.io with per-event permission checks |
| **Duplicate contest participants** | Concurrent joins | MongoDB `$addToSet` |
| **Rate-limit bypass under concurrency** | Separate check and insert commands | Single atomic **Redis Lua** script |

---

## 🛠️ Tech Stack

| Layer | Technology | Libraries & Tools |
| :-- | :-- | :-- |
| **Frontend** | React 19 + Vite | Redux Toolkit, React Router, Tailwind CSS, Monaco Editor, Recharts |
| **Backend** | Node.js + Express | JWT, bcrypt, Firebase Admin, Mongoose, Socket.io, Nodemailer, Cloudinary SDK, Gemini API |
| **Database** | MongoDB Atlas | Mongoose ODM (23+ collections) |
| **Cache & Queue** | Redis | Token blacklist, refresh rotation, online presence, BullMQ |
| **Async Processing** | BullMQ | Judging worker, exponential backoff retries, dead-letter queue |
| **Real-time** | Socket.io | Duels, live leaderboards, chat, Redis Adapter |
| **Code Execution** | OnlineCompiler API | Sandboxed synchronous multi-language execution |
| **Testing** | Node.js script, k6 | Pipeline test with real Redis; submit-endpoint load test |
| **DevOps** | Docker | Multi-stage frontend/backend builds |

---

## 🏗️ Architecture

```mermaid
graph LR
    Client[React SPA] --> API[Express + Socket.io]
    API --> MongoDB[(MongoDB)]
    API --> Queue[BullMQ on Redis]
    Queue --> Worker[Judging Worker]
    Worker --> OnlineCompiler[OnlineCompiler API]
    Worker --> MongoDB
    Worker -- Redis Emitter --> Adapter[Socket.io Redis Adapter]
    Adapter --> API
```

### Judging pipeline

1. The API validates the request, queues a job and returns `202 Accepted`.
2. The worker runs every hidden test case through OnlineCompiler and compares normalized output server-side.
3. Practice results and contest leaderboards are pushed over Socket.io. Practice clients also poll the authenticated `GET /code/submission/:submissionId/status` endpoint while a result is pending, so a missed Socket.io event does not leave the UI stuck. Duel clients poll for their own job result and receive live duel events over Socket.io.
4. A retryable job that fails all 3 attempts (or a permanent provider/configuration failure) goes to a dead-letter queue, and its submission is marked `error`.

The worker runs inside the API process by default. Set `RUN_WORKER=false` on the API service and run `npm run worker` in exactly one separate worker service if deploying separately; do not run both modes for the same deployment.

### Known limitations

- "Run code" and the playground compiler wait for the synchronous OnlineCompiler API.
- Compiler IDs are centralized as `g++-15`, `openjdk-25`, `python-3.14`, and `nodejs-24` from OnlineCompiler's public compiler list. Each test case is a separate provider run and counts against the account's usage limits.
- API reference: [OpenAPI schema](https://api.onlinecompiler.io/openapi.json), [compiler list](https://api.onlinecompiler.io/api/compilers/).
- OnlineCompiler's sync response does not distinguish compilation errors from other non-zero exits; the error output is preserved, while timeout and memory-limit exits are identified from documented exit codes.
- Provider time and memory values are informational and use the provider's current default limits; CodeMaster does not configure per-problem execution limits.
- A duel is won by the first correct solution to be **judged**, which may differ from submission order.
- ELO updates are not wrapped in a database transaction.
- Spectator counts and chat-request timeouts are held in memory, so they assume a single API instance.

---

## 📈 Load Testing & Performance

**Setup:** k6 · 100 virtual users · 45 s · `POST /code/submit/:problemId`

| Metric | Cloud (managed MongoDB + Redis) | Local (Docker) |
| :-- | --: | --: |
| Average latency | 1.21 s | 18.86 ms |
| p(95) latency | 1.55 s | 38.2 ms |
| Total requests | 1,501 | 2,624 |
| HTTP failure rate | 0.00% | 0.00% |

> These numbers measure only **accepting and queueing** a submission, not judging time, and were recorded before the latest pipeline refactor. The gap between the two columns is mostly network latency to the managed services.

📄 Details: [BENCHMARK.md](backend/tests/BENCHMARK.md)

**Pipeline test** (needs a local Redis on port 6379; database and OnlineCompiler are faked):

```bash
docker run -d -p 6379:6379 redis:7-alpine
cd backend
npm run test:pipeline
```

---

## 🚀 Getting Started

### Prerequisites

- Node.js **v20+**
- MongoDB (local or Atlas)
- Redis (local Docker or managed), eviction policy `noeviction`
- An OnlineCompiler API key

### 1. Clone

```bash
git clone https://github.com/manishs72660-collab/codermaster-project.git
cd codermaster-project
```

### 2. Backend

```bash
cd backend
npm install
```

Create `backend/.env`:

```env
PORT=3000
NODE_ENV=development
FRONTEND_URL=http://localhost:5173

CONNECT_STRING=your_mongodb_connection_string
REDISH_HOST=your_redis_host
REDISH_KEY=your_redis_password
REDIS_PORT=15248

JWT_KEY=your_jwt_secret
JWT_REFRESH_KEY=your_jwt_refresh_secret

GEMINI_KEY=your_gemini_api_key
CLOUDINARY_CLOUD_NAME=your_cloud_name
CLOUDINARY_API_KEY=your_api_key
CLOUDINARY_API_SECRET=your_api_secret

MAIL_USER=your_gmail_address
MAIL_APP_PASSWORD=your_gmail_app_password

ONLINECOMPILER_API_KEY=your_onlinecompiler_api_key

# Optional
FIREBASE_PROJECT_ID=your_firebase_project_id
RUN_WORKER=true
WORKER_CONCURRENCY=5
```

Set `ONLINECOMPILER_API_KEY` only in the backend environment. The backend sends
the bare key in the `Authorization` header; never add it to a `VITE_*` variable.
For Render, add the key under the backend service's **Environment** settings. If
the worker is deployed as a separate Render service, add the same key there and
start it with `npm run worker`; otherwise keep `RUN_WORKER=true` on the API
service.

```bash
npm run dev   # http://localhost:3000
```

### 3. Frontend

```bash
cd ../frontend
npm install
```

Create `frontend/.env`:

```env
VITE_API_URL=http://localhost:3000
VITE_SOCKET_URL=http://localhost:3000
```

```bash
npm run dev   # http://localhost:5173
```

### 4. Verify

- Frontend → <http://localhost:5173>
- Backend → <http://localhost:3000> should return `{ "status": "Server is running" }`

### Docker Compose

From the repository root:

```bash
cp .env.example .env
# Replace placeholders in .env before startup.
docker compose up --build
```

- Frontend: <http://localhost:8080>
- Backend: <http://localhost:3000>
- MongoDB: `localhost:27017`
- Redis: `localhost:6379`

The Compose configuration starts one API service and one submission-worker service.
The API has `RUN_WORKER=false` so queued jobs are processed only by the separate
worker. Stop with `docker compose down`; add `-v` only when you intentionally
want to remove the local MongoDB and Redis volumes.

All credentials must be supplied through environment variables. No secret is
included in the images. The frontend build consumes only `VITE_*` public
configuration values; backend credentials remain in backend containers.

---

## 📁 Project Structure

```text
codermaster-project/
├── backend/
│   ├── src/
│   │   ├── config/        # DB, Redis, Firebase
│   │   ├── controller/    # Request handlers
│   │   ├── middleware/    # Auth, rate limiting, role scoping
│   │   ├── models/        # Mongoose schemas
│   │   ├── queues/        # BullMQ queue definitions
│   │   ├── services/      # Judging, job processors, leaderboard
│   │   ├── workers/       # BullMQ worker
│   │   ├── routes/        # Express routes
│   │   ├── socket/        # Authenticated Socket.io handlers
│   │   ├── utils/         # ELO, email, shared helpers
│   │   ├── index.js       # API entry point
│   │   └── worker.js      # Standalone worker entry point
│   └── tests/             # Pipeline test, k6 load test, benchmark
└── frontend/
    └── src/               # React app (components, pages, utils)
```

---

## 🔐 Environment Variables

| Variable | Where | Description |
| :-- | :-- | :-- |
| `NODE_ENV=production` | Backend | Enables secure cookies (`secure: true`, `sameSite: 'none'`) |
| `FRONTEND_URL` | Backend | Production frontend URL (CORS allowlist; `https://codermaster-project.vercel.app`) |
| `CONNECT_STRING` | Backend | MongoDB Atlas URI |
| `RUN_WORKER` | Backend | `false` stops the API from starting the worker |
| `ONLINECOMPILER_API_KEY` | Backend + separate worker | OnlineCompiler execution API key; never expose to the frontend |
| `CLOUDINARY_CLOUD_NAME` | Backend | Cloudinary account cloud name |
| `CLOUDINARY_API_KEY` | Backend | Cloudinary API key |
| `CLOUDINARY_API_SECRET` | Backend | Cloudinary API secret; never expose to the frontend |

Legacy `CLOUDNAME`, `CLOUD_KEY`, `CLOUD_Secret`, and `CLOUD_SIGNATURE`
variables remain accepted for existing deployments, but new configuration
should use only `CLOUDINARY_*` names. Legacy support does not add credentials
to the frontend or logs.
| `SKIP_RATE_LIMIT` | Backend | Set `true` **only** for local load testing |
| `VITE_API_URL` | Frontend | Production backend API URL (defaults to `https://codermaster-project.onrender.com`) |
| `VITE_SOCKET_URL` | Frontend | Socket.io URL (defaults to `VITE_API_URL`; otherwise uses the production API URL or local `http://localhost:3000`) |

---

## 📡 API Overview

| Group | Example Endpoints | Description |
| :-- | :-- | :-- |
| **Auth** | `POST /auth/register`, `/auth/login`, `/auth/refresh` | JWT with HTTP-only cookies |
| **Problems** | `GET /problem`, `POST /problem/create` | List, search, admin create |
| **Submissions** | `POST /code/submit/:id` → `202` | Async submission via BullMQ |
| **Contests** | `POST /contest/create`, `GET /contest/:id/leaderboard` | Full contest lifecycle |
| **MCQ Contests** | `POST /mcq-contest/:id/submit` | Server-side grading |
| **Duels** | `POST /duel/create`, `POST /duel/submit/:roomId` → `202`, `GET /duel/job/:jobId` | ELO-rated 1v1 battles |
| **College** | `GET /collage/:collegeId/leaderboard` | Multi-tenant leaderboards |
| **Community** | `POST /community/posts/:id/upvote` | Feed interactions |
| **Video** | `GET /video/create/:problemId` | Cloudinary signed uploads |

Full reference: [Technical Documentation](https://codemaster-developer-documentation.netlify.app/)

---

## 🤝 Contributing

1. Fork the repo
2. Create a branch: `git checkout -b feature/your-feature`
3. Commit using [Conventional Commits](https://www.conventionalcommits.org/) — e.g. `feat: add dark mode`
4. Push and open a PR against `develop`

**Code style:** ESLint + Prettier (Airbnb for backend, Standard for frontend).

---

## 📄 License

Distributed under the MIT License — see [LICENSE](LICENSE).

---

## 🙏 Acknowledgements

[OnlineCompiler](https://onlinecompiler.io/) · [BullMQ](https://bullmq.io/) · [Cloudinary](https://cloudinary.com/) · [Google Gemini](https://ai.google.dev/) · [MongoDB Atlas](https://www.mongodb.com/atlas)

---

## 📧 Contact

**Manish Singh** — [manishs72660@gmail.com](mailto:manishs72660@gmail.com)
Found a bug or have an idea? [Open an issue](https://github.com/manishs72660-collab/codermaster-project/issues).

<div align="center">

⭐ **If you find this project useful, give it a star!** ⭐

</div>