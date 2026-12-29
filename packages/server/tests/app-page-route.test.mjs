import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ExpressAdapter } from '@nestjs/platform-express';
import { mountAppPage } from '../dist/routes/app-page.js';

const PAGE = '<!doctype html><title>应用详情</title>';

async function withServer(run) {
  const dir = await mkdtemp(join(tmpdir(), 'vk-app-page-'));
  await mkdir(join(dir, 'site'));
  await writeFile(join(dir, 'site', 'app.html'), PAGE);

  const adapter = new ExpressAdapter();
  mountAppPage({ getHttpAdapter: () => adapter }, dir);
  const server = createServer(adapter.getInstance());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    await run(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
}

test('/app/<appKey> 返回详情页外壳且不缓存', async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/app/wiredeck`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /text\/html/);
    assert.equal(res.headers.get('cache-control'), 'no-cache');
    assert.match(await res.text(), /应用详情/);
  });
});

test('/app 与 /app/ 同样落到详情页', async () => {
  await withServer(async (base) => {
    for (const path of ['/app', '/app/']) {
      const res = await fetch(`${base}${path}`);
      assert.equal(res.status, 200, path);
      assert.match(await res.text(), /应用详情/, path);
    }
  });
});

test('多级路径与其它前缀不匹配详情页', async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/app/wiredeck/extra`);
    assert.equal(res.status, 404);
  });
});
