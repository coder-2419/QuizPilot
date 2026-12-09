/**
 * QuizPilot Live Quiz WebSocket Stress Test (k6)
 *
 * Ramps 500 -> 2,000 -> 4,000 Virtual Users against a local Wrangler or dedicated staging environment.
 *
 * WARNING: DO NOT target a production Cloudflare Free-tier deployment!
 * A 4,000-VU WebSocket storm will rapidly exhaust Free-tier Worker/DO request quotas.
 */
import http from 'k6/http';
import ws from 'k6/ws';
import { check, sleep } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';

const BASE_URL = (__ENV.BASE_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const WS_BASE_URL = (
  __ENV.WS_BASE_URL ||
  BASE_URL.replace(/^http:\/\//i, 'ws://').replace(/^https:\/\//i, 'wss://')
).replace(/\/+$/, '');
const JOIN_CODE = (__ENV.JOIN_CODE || 'LIVE01').trim().toUpperCase();
const PASSCODE = __ENV.PASSCODE || '';
const VU_HOLD_SEC = Number(__ENV.VU_HOLD_SEC || 25);
const RETRY_IDEMPOTENCY_RATE = Number(__ENV.RETRY_IDEMPOTENCY_RATE || 0.05);
const ALLOW_STAGING = __ENV.ALLOW_STAGING === 'true';
const PROFILE = __ENV.K6_PROFILE || 'full';

// Safety guard: prevent accidental runs against production Cloudflare Workers URLs.
if (
  !ALLOW_STAGING &&
  !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(BASE_URL)
) {
  throw new Error(
    `Refusing to run high-VU load test against non-local BASE_URL (${BASE_URL}). ` +
      'Set ALLOW_STAGING=true ONLY when targeting an authorized staging environment. ' +
      'NEVER target production Cloudflare Free-tier deployments.'
  );
}

const guestJoinTrend = new Trend('qp_guest_join_ms', true);
const ticketIssueTrend = new Trend('qp_ticket_issue_ms', true);
const pongRttTrend = new Trend('qp_ws_pong_rtt_ms', true);
const answerAckTrend = new Trend('qp_answer_ack_ms', true);
const wsMessagesCounter = new Counter('qp_ws_messages_received');
const answersAckedCounter = new Counter('qp_answers_acked');
const answersRejectedCounter = new Counter('qp_answers_rejected');
const wsErrorsCounter = new Counter('qp_ws_errors');
const wsSuccessRate = new Rate('qp_ws_success_rate');

const FULL_STAGES = [
  { duration: '30s', target: 500 },
  { duration: '45s', target: 500 },
  { duration: '45s', target: 2000 },
  { duration: '60s', target: 2000 },
  { duration: '45s', target: 4000 },
  { duration: '60s', target: 4000 },
  { duration: '30s', target: 0 },
];

const SMOKE_STAGES = [
  { duration: '10s', target: 25 },
  { duration: '20s', target: 50 },
  { duration: '10s', target: 0 },
];

export const options = {
  scenarios: {
    live_participants: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: PROFILE === 'smoke' ? SMOKE_STAGES : FULL_STAGES,
      gracefulRampDown: '15s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.02'],
    qp_ws_success_rate: ['rate>0.98'],
    qp_ticket_issue_ms: ['p(95)<500'],
    qp_ws_pong_rtt_ms: ['p(95)<250'],
    qp_answer_ack_ms: ['p(95)<350'],
  },
};

function buildSyntheticAnswer(question) {
  switch (question.type) {
    case 'single_mcq': {
      const opts = question.options || [];
      const pick = opts.length > 0 ? opts[Math.floor(Math.random() * opts.length)] : null;
      return {
        type: 'single_mcq',
        optionId: pick ? pick.id : 'opt_a',
      };
    }
    case 'multi_mcq': {
      const opts = question.options || [];
      const first = opts[0] ? opts[0].id : 'opt_a';
      return {
        type: 'multi_mcq',
        optionIds: [first],
      };
    }
    case 'true_false':
      return { type: 'true_false', value: Math.random() >= 0.5 };
    case 'short_answer':
      return { type: 'short_answer', text: '42' };
    case 'numeric':
      return { type: 'numeric', value: 42 };
    default:
      return { type: 'single_mcq', optionId: 'opt_a' };
  }
}

export default function () {
  const displayName = `LoadVU_${__VU}_${__ITER}`;
  const jsonHeaders = { 'Content-Type': 'application/json' };

  // 1. Acquire guest session cookie
  const guestPayload = {
    joinCode: JOIN_CODE,
    displayName,
  };
  if (PASSCODE) {
    guestPayload.passcode = PASSCODE;
  }

  const joinRes = http.post(
    `${BASE_URL}/api/auth/guest-join`,
    JSON.stringify(guestPayload),
    { headers: jsonHeaders, tags: { name: 'guest_join' } }
  );
  guestJoinTrend.add(joinRes.timings.duration);

  const joinOk = check(joinRes, {
    'guest-join status 200': (r) => r.status === 200,
  });
  if (!joinOk) {
    wsSuccessRate.add(false);
    sleep(1);
    return;
  }

  // 2. Request short-lived signed WS ticket (reuses VU cookie jar automatically)
  const ticketRes = http.post(
    `${BASE_URL}/api/live/${encodeURIComponent(JOIN_CODE)}/ticket`,
    JSON.stringify({}),
    { headers: jsonHeaders, tags: { name: 'live_ticket' } }
  );
  ticketIssueTrend.add(ticketRes.timings.duration);

  const ticketOk = check(ticketRes, {
    'ticket status 200': (r) => r.status === 200,
  });
  if (!ticketOk) {
    wsSuccessRate.add(false);
    sleep(1);
    return;
  }

  const ticketJson = ticketRes.json();
  const wsUrl = `${WS_BASE_URL}${ticketJson.wsUrl}`;

  // 3. Connect WebSocket to LiveQuizRoom Durable Object
  const pendingSubmissions = {};
  let sessionConnected = false;

  const wsRes = ws.connect(wsUrl, {}, function (socket) {
    socket.on('open', () => {
      sessionConnected = true;
      socket.send(JSON.stringify({ type: 'join', displayName }));
      socket.send(JSON.stringify({ type: 'ping', clientTimeMs: Date.now() }));
    });

    socket.on('message', (raw) => {
      wsMessagesCounter.add(1);
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }

      if (msg.type === 'pong' && typeof msg.clientTimeMs === 'number') {
        pongRttTrend.add(Math.max(0, Date.now() - msg.clientTimeMs));
      } else if (msg.type === 'question_push' && msg.question) {
        const qvid = msg.question.questionVersionId;
        const thinkMs = 300 + Math.floor(Math.random() * 1700);
        const answer = buildSyntheticAnswer(msg.question);
        const idempotencyKey = `k6_${__VU}_${__ITER}_${qvid}`;

        socket.setTimeout(() => {
          pendingSubmissions[idempotencyKey] = Date.now();
          socket.send(
            JSON.stringify({
              type: 'submit_answer',
              questionVersionId: qvid,
              answer,
              idempotencyKey,
            })
          );

          // Exercise idempotent retry handling on a configurable percentage of submissions
          if (Math.random() < RETRY_IDEMPOTENCY_RATE) {
            socket.setTimeout(() => {
              socket.send(
                JSON.stringify({
                  type: 'submit_answer',
                  questionVersionId: qvid,
                  answer,
                  idempotencyKey,
                })
              );
            }, 150);
          }
        }, thinkMs);
      } else if (msg.type === 'answer_ack') {
        const started = pendingSubmissions[msg.idempotencyKey];
        if (typeof started === 'number') {
          answerAckTrend.add(Math.max(0, Date.now() - started));
          delete pendingSubmissions[msg.idempotencyKey];
        }
        if (msg.accepted) {
          answersAckedCounter.add(1);
        } else {
          answersRejectedCounter.add(1);
        }
      } else if (msg.type === 'kicked' || msg.type === 'quiz_ended') {
        socket.close();
      } else if (msg.type === 'error') {
        wsErrorsCounter.add(1);
      }
    });

    socket.on('error', () => {
      wsErrorsCounter.add(1);
    });

    socket.setInterval(() => {
      socket.send(JSON.stringify({ type: 'ping', clientTimeMs: Date.now() }));
    }, 10000);

    socket.setTimeout(() => {
      socket.close();
    }, VU_HOLD_SEC * 1000);
  });

  const wsOk = check(wsRes, {
    'ws upgrade 101': (r) => r && r.status === 101,
    'ws opened': () => sessionConnected,
  });
  wsSuccessRate.add(wsOk);

  sleep(1);
}
