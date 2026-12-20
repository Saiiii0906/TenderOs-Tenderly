import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/auth.decorators';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

@ApiTags('Admin Telemetry (Platform Admin Only)')
@ApiBearerAuth()
@Controller('admin')
export class AdminTelemetryController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('ai-telemetry')
  @Roles('PLATFORM_ADMIN')
  @ApiOperation({
    summary:
      'Aggregate AI cost/job telemetry for Platform Admins (excludes all private results/evidences)',
  })
  async getAiTelemetry() {
    // Strictly select aggregate operational fields; never select AiResult or AiEvidence
    const jobs = await this.prisma.aiJob.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        organizationId: true,
        tenderId: true,
        jobType: true,
        status: true,
        modelName: true,
        promptVersion: true,
        tokenInput: true,
        tokenOutput: true,
        estimatedCostUsd: true,
        errorCode: true,
        createdAt: true,
        completedAt: true,
      },
    });

    let tokenInput = 0;
    let tokenOutput = 0;
    let estimatedMicroUsd = 0;

    const orgIds = Array.from(new Set(jobs.map((j) => j.organizationId)));
    const orgs =
      orgIds.length > 0
        ? await this.prisma.organization.findMany({
            where: { id: { in: orgIds } },
            select: { id: true, name: true },
          })
        : [];
    const orgMap = new Map(orgs.map((o) => [o.id, o.name]));

    const sanitizedJobs = jobs.map((j) => {
      tokenInput += j.tokenInput ?? 0;
      tokenOutput += j.tokenOutput ?? 0;
      const costNum = j.estimatedCostUsd ? Number(j.estimatedCostUsd.toString()) : 0;
      estimatedMicroUsd += Math.round(costNum * 1_000_000);
      return {
        id: j.id,
        organizationId: j.organizationId,
        organizationName: orgMap.get(j.organizationId) ?? 'Organization',
        tenderId: j.tenderId,
        tenderReference: 'REDACTED',
        tenderVersionNumber: 0,
        jobType: j.jobType,
        status: j.status,
        modelName: j.modelName,
        promptVersion: j.promptVersion,
        tokenInput: j.tokenInput ?? 0,
        tokenOutput: j.tokenOutput ?? 0,
        estimatedCostUsd: j.estimatedCostUsd ? j.estimatedCostUsd.toString() : '0.000000',
        errorCode: j.errorCode ?? undefined,
        createdAt: j.createdAt.toISOString(),
        completedAt: j.completedAt?.toISOString(),
      };
    });

    return {
      totals: {
        jobCount: jobs.length,
        tokenInput,
        tokenOutput,
        estimatedCostUsd: (estimatedMicroUsd / 1_000_000).toFixed(4),
      },
      jobs: sanitizedJobs,
    };
  }
}
