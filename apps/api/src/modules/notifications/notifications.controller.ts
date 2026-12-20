import { Controller, Get, NotFoundException, Param, ParseUUIDPipe, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/auth.decorators';
import { AuthenticatedPrincipal } from '../../common/types/request-context';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

@ApiTags('Notifications')
@ApiBearerAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @ApiOperation({ summary: 'List notifications scoped to current authenticated user' })
  async listNotifications(@CurrentUser() principal: AuthenticatedPrincipal) {
    const rows = await this.prisma.notification.findMany({
      where: { recipientUserId: principal.userId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map((n) => ({
      id: n.id,
      recipientUserId: n.recipientUserId,
      eventType: n.eventType,
      title: n.title,
      body: n.body,
      linkPath: n.linkPath ?? undefined,
      readAt: n.readAt?.toISOString(),
      createdAt: n.createdAt.toISOString(),
    }));
  }

  @Patch(':id/read')
  @ApiOperation({ summary: 'Mark own notification as read' })
  async markRead(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const existing = await this.prisma.notification.findUnique({ where: { id } });
    if (!existing || existing.recipientUserId !== principal.userId) {
      throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Notification not found.' });
    }
    const updated = await this.prisma.notification.update({
      where: { id },
      data: { readAt: existing.readAt ?? new Date() },
    });
    return {
      id: updated.id,
      recipientUserId: updated.recipientUserId,
      eventType: updated.eventType,
      title: updated.title,
      body: updated.body,
      linkPath: updated.linkPath ?? undefined,
      readAt: updated.readAt?.toISOString(),
      createdAt: updated.createdAt.toISOString(),
    };
  }
}
