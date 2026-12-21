import { Controller, Get, Header, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { CurrentUser, Roles } from '../../common/decorators/auth.decorators';
import { AuthenticatedPrincipal } from '../../common/types/request-context';
import { AuditService } from './audit.service';

@ApiTags('Audit')
@ApiBearerAuth()
@Controller('audit-events')
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get()
  @Roles('ORG_ADMIN', 'PROCUREMENT_OFFICER', 'EVALUATOR', 'VENDOR', 'PLATFORM_ADMIN')
  @ApiOperation({ summary: 'Query authorized append-only audit records' })
  @ApiQuery({ name: 'tenderId', required: false })
  @ApiQuery({ name: 'action', required: false })
  @ApiQuery({ name: 'format', required: false, enum: ['json', 'csv'] })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async listAuditEvents(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query('tenderId') tenderId?: string,
    @Query('action') action?: string,
    @Query('format') format?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const parsedPage = page !== undefined ? Number(page) : undefined;
    const parsedLimit = limit !== undefined ? Number(limit) : undefined;
    const result = await this.auditService.queryAuthorized(principal, {
      tenderId,
      action,
      page: parsedPage !== undefined && Number.isInteger(parsedPage) ? parsedPage : undefined,
      limit: parsedLimit !== undefined && Number.isInteger(parsedLimit) ? parsedLimit : undefined,
    });

    if (format === 'csv' && res) {
      const csvCell = (val: string) => {
        const raw = String(val);
        const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
        return `"${safe.replace(/"/g, '""')}"`;
      };
      const header = 'id,timestampUtc,actorRole,action,resourceType,resourceId,requestId,summary';
      const lines = result.data.map((row) =>
        [
          csvCell(row.id),
          csvCell(row.timestampUtc),
          csvCell(row.actorRole),
          csvCell(row.action),
          csvCell(row.resourceType),
          csvCell(row.resourceId),
          csvCell(row.requestId),
          csvCell(row.summary),
        ].join(','),
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="audit-events.csv"');
      return [header, ...lines].join('\n');
    }

    return result;
  }

  @Get('summary')
  @Roles('PLATFORM_ADMIN', 'ORG_ADMIN')
  @Header('Cache-Control', 'no-store, private')
  @ApiOperation({ summary: 'Retrieve aggregate non-sensitive audit summary' })
  async getSummary(@CurrentUser() principal: AuthenticatedPrincipal) {
    const list = await this.auditService.queryAuthorized(principal, { page: 1, limit: 10 });
    return {
      total: list.meta.total,
      recentActions: list.data.map((d) => ({
        id: d.id,
        action: d.action,
        resourceType: d.resourceType,
        timestampUtc: d.timestampUtc,
      })),
    };
  }
}
