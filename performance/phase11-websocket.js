import http from 'k6/http';
import ws from 'k6/ws';
import { check } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';

const API_URL = __ENV.API_URL || 'http://host.docker.internal:4000';
const WS_URL = __ENV.WS_URL || 'ws://host.docker.internal:4000/ws';
const liveDeliveries = new Counter('live_ball_deliveries');
const liveDeliveryLatency = new Trend('live_delivery_latency_ms', true);
const connectionsFailed = new Rate('ws_connection_failed');
const iterationsWithoutLiveBall = new Rate('ws_iteration_without_live_ball');

export const options = {
  scenarios: {
    subscribed_fans: {
      executor: 'constant-vus',
      vus: 50,
      duration: '20s',
    },
  },
  thresholds: {
    ws_connection_failed: ['rate<0.01'],
    ws_iteration_without_live_ball: ['rate<0.1'],
    live_delivery_latency_ms: ['p(95)<1000'],
  },
};

export function setup() {
  const response = http.get(`${API_URL}/api/matches/demo`);
  check(response, { 'demo match snapshot is available': (r) => r.status === 200 });
  return { since: response.json('lastSeq') || 0 };
}

export default function (data) {
  let receivedLiveBall = false;
  let previousSeq = data.since;
  const response = ws.connect(`${WS_URL}?matchId=demo&since=${data.since}`, {}, (socket) => {
    socket.on('message', (raw) => {
      const event = JSON.parse(raw);
      if (event.type !== 'ball' || event.replay === true) return;

      const sequenceIsIncreasing = Number.isInteger(event.seq) && event.seq > previousSeq;
      const deliveryIsRecent = Number.isFinite(Date.parse(event.createdAt)) && Date.now() - Date.parse(event.createdAt) < 1000;
      check(event, {
        'live ball sequence increases': () => sequenceIsIncreasing,
        'live ball arrives within one second of event timestamp': () => deliveryIsRecent,
      });
      if (sequenceIsIncreasing) {
        previousSeq = event.seq;
        liveDeliveries.add(1);
        liveDeliveryLatency.add(Math.max(0, Date.now() - Date.parse(event.createdAt)));
      }
      receivedLiveBall = true;
      socket.close();
    });
    socket.setTimeout(() => socket.close(), 5000);
  });

  connectionsFailed.add(response.status !== 101);
  check(response, { 'WebSocket handshake returns 101': (r) => r && r.status === 101 });
  iterationsWithoutLiveBall.add(!receivedLiveBall);
}
