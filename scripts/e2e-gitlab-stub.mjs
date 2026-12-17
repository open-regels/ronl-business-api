// A stand-in for GitLab's issues endpoint, for the E2E gate (#265). The infra
// board's "Actieve zaken" and "Archief" list the IOU Architecture project's
// issues through GET /v1/public/use-cases, which asks GitLab
// (git.open-regels.nl). The gate reaches no public service, so the backend asks
// this instead (GITLAB_BASE_URL=http://127.0.0.1:3999): the route's own request
// and mapping still run. Fixed data; nothing is written.
//
// Run by scripts/e2e-stack.sh on the backend image: node /stub.mjs [port].
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const PROJECT = 'showcases%2Fiou-architectuur';
const ISSUES = `/api/v4/projects/${PROJECT}/issues`;
const WEB = 'https://gitlab.e2e.invalid/showcases/iou-architectuur/-/issues';

const issue = (iid, title, state, labels, assignees = []) => ({
  iid,
  title,
  state,
  created_at: '2026-12-01T09:00:00.000Z',
  updated_at: '2026-12-10T14:30:00.000Z',
  web_url: `${WEB}/${iid}`,
  labels,
  assignees: assignees.map((name) => ({ name })),
  description: `E2E-voorbeeld ${iid}: ${title}.`,
});

const DATA = [
  issue(
    3,
    'Zorgtoeslag herberekening bij inkomenswijziging',
    'opened',
    ['uc::submitted'],
    ['E2E Medewerker']
  ),
  issue(2, 'Bouwvergunning dakkapel', 'opened', ['uc::in-progress']),
  issue(1, 'Parkeervergunning bewoners', 'closed', ['uc::done']),
];

export function createStub() {
  return createServer((req, res) => {
    const url = new URL(req.url, 'http://stub');
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'GET' && url.pathname === '/health') return send(200, { status: 'ok' });
    // GitLab answers 404 for a project it does not show, so the raw path is compared.
    if (req.method !== 'GET' || url.pathname !== ISSUES) {
      return send(404, { message: '404 Not Found' });
    }
    if (!req.headers['private-token']) return send(401, { message: '401 Unauthorized' });
    const state = url.searchParams.get('state') ?? 'opened';
    send(200, state === 'all' ? DATA : DATA.filter((i) => i.state === state));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.argv[2] ?? 3999);
  createStub().listen(port, '127.0.0.1', () => {
    console.log(`GitLab stand-in on http://127.0.0.1:${port}`);
  });
}
