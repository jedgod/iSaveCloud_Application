import http from 'k6/http';
import { check, sleep } from 'k6';
export const options = { stages: [{ duration: '1m', target: 50 }, { duration: '2m', target: 100 }, { duration: '1m', target: 0 }] };
export default function () {
  const res = http.get(`${__ENV.API_BASE_URL || 'http://localhost:4000'}/health/live`);
  check(res, { 'status 200': (r) => r.status === 200 });
  sleep(1);
}
