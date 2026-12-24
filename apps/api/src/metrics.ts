import { Controller, Get, Headers, Res } from '@nestjs/common';
import type { Response } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { config } from './config';
import { Hub } from './hub';
import { fail } from './infra';
import { metricLines } from './metrics-store';
import { Simulator } from './simulator';

const digest = (s: string) => createHash('sha256').update(s).digest();

/** Numbers in the Prometheus text format. Off until METRICS_PASSWORD is set. */
@Controller('metrics')
export class MetricsController {
  constructor(private hub: Hub, private sim: Simulator) {}
  @Get() get(@Headers('authorization') auth: string | undefined, @Res() res: Response) {
    if (!config.metricsPassword) throw fail(404, 'NOT_FOUND', 'Nothing here.');
    const given = Buffer.from(auth?.replace(/^Basic /i, '') ?? '', 'base64').toString().split(':').slice(1).join(':');
    if (!timingSafeEqual(digest(given), digest(config.metricsPassword))) { res.setHeader('WWW-Authenticate', 'Basic realm="metrics"'); throw fail(401, 'UNAUTHORIZED', 'Wrong password.'); }
    const gaps = this.sim.gaps;
    const lines = [
      '# TYPE ws_connections gauge', `ws_connections ${this.hub.connections}`, '# TYPE simulator_leader gauge', `simulator_leader ${this.sim.leader ? 1 : 0}`, '# TYPE ball_gap_max_ms gauge', `ball_gap_max_ms ${gaps.length ? Math.round(Math.max(...gaps)) : 0}`,
      ...metricLines(),
    ];
    res.type('text/plain; version=0.0.4').send(lines.join('\n') + '\n');
  }
}
