import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Request, Response } from 'express';

/**
 * 应用详情页入口。
 *
 * 站内 `/` 本来就整体反代到本进程，所以在这里把 `/app` 与 `/app/<appKey>` 都交给
 * 同一个静态外壳，前端从 location.pathname 取 appKey。这样上线不需要 Nginx 规则。
 */
export function mountAppPage(app: NestExpressApplication, webDir: string): void {
  const file = join(webDir, 'site', 'app.html');
  const http = app.getHttpAdapter().getInstance();

  http.get(['/app', '/app/:appKey'], (_req: Request, res: Response) => {
    res.sendFile(file, { cacheControl: false, headers: { 'Cache-Control': 'no-cache' } });
  });
}
