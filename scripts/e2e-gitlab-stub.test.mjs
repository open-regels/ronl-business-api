// Tests for scripts/e2e-gitlab-stub.mjs: the E2E gate's stand-in for GitLab's
// issues endpoint (#265). Run: node --test scripts/e2e-gitlab-stub.test.mjs
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createStub } from './e2e-gitlab-stub.mjs';

let server;
let base;
before(async () => {
  server = createStub();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const ISSUES = '/api/v4/projects/showcases%2Fiou-architectuur/issues';
const get = (path, token = 'e2e-not-a-token') =>
  fetch(base + path, { headers: token ? { 'PRIVATE-TOKEN': token } : {} });

test('open issues, shaped as GitLab returns them', async () => {
  const res = await get(`${ISSUES}?state=opened&per_page=100`);
  assert.equal(res.status, 200);
  const issues = await res.json();
  assert.ok(issues.length >= 2);
  for (const issue of issues) {
    assert.equal(issue.state, 'opened');
    assert.equal(typeof issue.iid, 'number');
    assert.equal(typeof issue.title, 'string');
    assert.ok(Array.isArray(issue.labels));
    assert.ok(Array.isArray(issue.assignees));
    assert.match(issue.web_url, /^https:\/\/gitlab\.e2e\.invalid\//);
  }
});

test('closed issues for state=closed', async () => {
  const issues = await (await get(`${ISSUES}?state=closed`)).json();
  assert.ok(issues.length >= 1);
  assert.ok(issues.every((i) => i.state === 'closed'));
});

test('no token is refused, as GitLab does', async () => {
  assert.equal((await get(ISSUES, '')).status, 401);
});

test('any other path is not found', async () => {
  assert.equal((await get('/api/v4/projects/other%2Fproject/issues')).status, 404);
  assert.equal((await get('/api/v4/projects')).status, 404);
});
