# QuizPilot Load Tests (`k6`)

Local and staging `k6` WebSocket load-testing suite for verifying Durable Object `LiveQuizRoom` throughput, WebSocket Hibernation stability, idempotent answer buffering in DO SQLite, and ticket/guest-join latency.

> **WARNING: NEVER TARGET PRODUCTION CLOUDFLARE FREE-TIER DEPLOYMENTS!**
>
> The default stress profile ramps **500 -> 2,000 -> 4,000 Virtual Users** over ~5 minutes, generating tens of thousands of WebSocket frames, guest-join requests, and ticket issuances. Running this suite against a production Cloudflare Free-tier account will exhaust daily Workers / Durable Objects / D1 quotas and can trigger platform throttling.
>
> `live-quiz.k6.js` enforces a safety guard that refuses non-local `BASE_URL` values unless `ALLOW_STAGING=true` is explicitly set.

## Prerequisites

1. Install [k6](https://k6.io/docs/get-started/installation/).
2. Start the local QuizPilot API (Wrangler dev) and apply D1 migrations:
   ```bash
   npm run db:migrate:local --workspace=@quizpilot/api
   npm run dev --workspace=@quizpilot/api
   ```
3. Create and publish a `live`-mode quiz (with `lateJoinAllowed: true` and `profanityFilterEnabled: true`), then initialize its live room from the Host Console (`/live?code=<JOIN_CODE>`) or via `POST /api/live/<JOIN_CODE>/init`.
4. Note the quiz's `JOIN_CODE` (and `PASSCODE`, if configured).

## Running the Stress Test

### Quick Smoke Verification (50 VUs)

```bash
k6 run -e BASE_URL=http://127.0.0.1:8787 -e JOIN_CODE=LIVE01 -e K6_PROFILE=smoke tests/load/live-quiz.k6.js
```

### Full 500 -> 2,000 -> 4,000 VU Ramp (Local / Authorized Staging Only)

```bash
k6 run -e BASE_URL=http://127.0.0.1:8787 -e JOIN_CODE=LIVE01 tests/load/live-quiz.k6.js
```

To target a dedicated non-production staging deployment (never production Free-tier):

```bash
k6 run -e BASE_URL=https://staging.example.workers.dev -e ALLOW_STAGING=true -e JOIN_CODE=LIVE01 tests/load/live-quiz.k6.js
```

## Driving Host Transitions During the Run

While the `k6` VUs connect to the lobby:
1. Open the Host Console in your browser (`/live?code=<JOIN_CODE>`) and click **Start Live Quiz** (`host_start`).
2. Connected `k6` VUs automatically react to `question_push` frames, submit answers with randomized think time (`300–2000ms`), and exercise idempotent duplicate retries (`RETRY_IDEMPOTENCY_RATE=0.05` by default).
3. Trigger **Pause**, **Resume**, **Reveal Answer**, **Next Question**, and **End Quiz Now** in the Host Console to observe batched D1 flush behavior under load.

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `BASE_URL` | `http://127.0.0.1:8787` | Target API origin (`http`/`https`) |
| `WS_BASE_URL` | Derived from `BASE_URL` | Optional explicit WebSocket origin (`ws`/`wss`) |
| `JOIN_CODE` | `LIVE01` | Published & initialized live quiz join code |
| `PASSCODE` | `""` | Optional quiz passcode for `passcode`-mode quizzes |
| `K6_PROFILE` | `full` | `full` (500->2000->4000 VUs) or `smoke` (25->50 VUs) |
| `VU_HOLD_SEC` | `25` | Seconds each VU keeps its WebSocket open |
| `RETRY_IDEMPOTENCY_RATE` | `0.05` | Fraction of VUs that re-send the same `idempotencyKey` |
| `ALLOW_STAGING` | `false` | Must be `"true"` for any non-localhost `BASE_URL` |

## Thresholds Checked

- `http_req_failed`: `< 2%`
- `qp_ws_success_rate`: `> 98%`
- `qp_ticket_issue_ms` p95: `< 500ms`
- `qp_ws_pong_rtt_ms` p95: `< 250ms`
- `qp_answer_ack_ms` p95: `< 350ms`
