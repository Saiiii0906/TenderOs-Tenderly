import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/auth.decorators';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { S3StorageService } from '../../infrastructure/storage/s3-storage.service';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly s3Service: S3StorageService,
  ) {}

  @Public()
  @Get('live')
  @ApiOperation({ summary: 'Process liveness probe' })
  live() {
    return { status: 'ok' };
  }

  @Public()
  @Get('ready')
  @ApiOperation({ summary: 'Readiness probe checking PostgreSQL, S3/MinIO bucket, and outbox lag' })
  async ready() {
    let dbUp = true;
    let outboxLagSec = 0;
    let activeOrgs = 0;

    try {
      await this.prisma.$queryRaw`SELECT 1`;
      const oldestPending = await this.prisma.outboxEvent.findFirst({
        where: { status: 'PENDING' },
        orderBy: { runAt: 'asc' },
        select: { runAt: true },
      });
      if (oldestPending) {
        outboxLagSec = Math.max(0, Math.round((Date.now() - oldestPending.runAt.getTime()) / 1000));
      }
      activeOrgs = await this.prisma.organization.count({ where: { status: 'ACTIVE' } });
    } catch {
      dbUp = false;
    }

    const s3Up = await this.s3Service.checkBucketReady();
    if (!dbUp) {
      throw new ServiceUnavailableException({
        errorCode: 'DEPENDENCY_UNAVAILABLE',
        message: 'PostgreSQL dependency is unreachable.',
      });
    }

    return {
      db: 'up',
      s3: s3Up ? 'up' : 'degraded',
      outboxLagSec,
      activeOrgs,
    };
  }
}
