#  Load Testing & Performance Benchmark Report

## 📌 Objective
To validate the resilience of the async code-submission pipeline (BullMQ + Redis) under high concurrency, and isolate **Application Latency** from **Infrastructure Latency**.

## 🛠️ Test Configuration (k6)
- **Tool:** [k6](https://k6.io/) (Load Testing)
- **Virtual Users (VUs):** 100 concurrent
- **Duration:** 45 seconds (Ramp-up: 10s, Hold: 30s, Ramp-down: 5s)
- **Target Endpoint:** `POST /code/submit/:problemId`
- **Auth:** 100 pre-registered JWT sessions

## 📊 Results: Cloud vs Local Infrastructure

| Metric | ☁️ Cloud (Atlas M0 + Upstash) | 🐳 Local (Docker) |
|---|---|---|
| **Avg Latency** | 1.21 s | **18.86 ms** |
| **p(95) Latency** | 1.55 s | **38.2 ms** |
| **Min Latency** | 439 ms | **0.52 ms** |
| **Total Requests** | 1,501 | **2,624** |
| **Failure Rate** | 0.00% | **0.00%** |

## 🧠 Notes

- The test measures the time to **accept and queue** a submission. It does not measure judging time or job success rate.
- The difference between cloud and local is mostly network round-trips to the managed database and Redis.
- These results were recorded before the current judging pipeline; re-run the test before quoting them.
- Running multiple API instances has not been load-tested.