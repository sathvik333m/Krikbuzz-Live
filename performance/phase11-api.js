import http from 'k6/http';
import { check } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://host.docker.internal:4000';

export const options = {
  scenarios: {
    fans_reading_match_centre: {
      executor: 'constant-vus',
      vus: 50,
      duration: '30s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<1000'],
    checks: ['rate>0.99'],
  },
};

export default function () {
  const health = http.get(`${BASE_URL}/api/health`, { tags: { endpoint: 'health' } });
  check(health, { 'health returns 200': (r) => r.status === 200 && r.json('status') === 'ok' });

  const matches = http.get(`${BASE_URL}/api/matches`, { tags: { endpoint: 'matches' } });
  check(matches, {
    'matches returns demo': (r) => r.status === 200 && (r.json('matches') || []).some((m) => m.id === 'demo'),
  });

  const match = http.get(`${BASE_URL}/api/matches/demo`, { tags: { endpoint: 'match_detail' } });
  check(match, { 'match detail returns 200': (r) => r.status === 200 });
}
