import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { validateEnv } from './config/env.validation';
import { AllExceptionsFilter } from './common/filters/http-exception.filter';
import { CsrfGuard } from './common/guards/csrf.guard';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { PlatformAdminBlindnessGuard } from './common/guards/platform-admin-blindness.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { TenantScopeGuard } from './common/guards/tenant-scope.guard';
import { RequestIdMiddleware } from './common/middleware/request-id.middleware';
import { RequestWithPrincipal } from './common/decorators/auth.decorators';
import { InfrastructureModule } from './infrastructure/infrastructure.module';
import { AdminTelemetryModule } from './modules/admin-telemetry/admin-telemetry.module';
import { AiJobsModule } from './modules/ai-jobs/ai-jobs.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { AwardsModule } from './modules/awards/awards.module';
import { ClarificationsModule } from './modules/clarifications/clarifications.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { EnvelopeOpeningModule } from './modules/envelope-opening/envelope-opening.module';
import { EvaluationsModule } from './modules/evaluations/evaluations.module';
import { HealthModule } from './modules/health/health.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { OutboxWorkerModule } from './modules/outbox-worker/outbox-worker.module';
import { ProposalsModule } from './modules/proposals/proposals.module';
import { TendersModule } from './modules/tenders/tenders.module';
import { UsersModule } from './modules/users/users.module';
import { VendorsModule } from './modules/vendors/vendors.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
    }),
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        pinoHttp: {
          level: config.get<string>('LOG_LEVEL', 'info'),
          genReqId: (req) => (req as unknown as RequestWithPrincipal).requestId ?? 'req',
          customProps: (req) => {
            const principal = (req as unknown as RequestWithPrincipal).principal;
            return {
              actorUserId: principal?.userId,
              organizationId: principal?.activeOrgId,
            };
          },
          redact: {
            paths: [
              'req.headers.authorization',
              'req.headers.cookie',
              'req.headers["x-csrf-token"]',
              'req.headers["x-api-key"]',
              'res.headers["set-cookie"]',
              'req.body.password',
              'req.body.currentPassword',
              'req.body.newPassword',
              'req.body.adminPassword',
              'req.body.refreshToken',
              'req.body.totpCode',
              'req.body.recoveryCode',
              'req.body.mfaSecret',
              'req.body.secret',
              'req.body.token',
              'req.body.financialTotal',
            ],
            remove: true,
          },
        },
      }),
    }),
    ThrottlerModule.forRoot([
      {
        ttl: 60_000,
        limit: 120,
      },
    ]),
    InfrastructureModule,
    AuditModule,
    AuthModule,
    UsersModule,
    OrganizationsModule,
    VendorsModule,
    DocumentsModule,
    TendersModule,
    ClarificationsModule,
    ProposalsModule,
    EnvelopeOpeningModule,
    EvaluationsModule,
    AwardsModule,
    AiJobsModule,
    NotificationsModule,
    OutboxWorkerModule,
    AdminTelemetryModule,
    HealthModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: PlatformAdminBlindnessGuard },
    { provide: APP_GUARD, useClass: TenantScopeGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes('{*path}');
  }
}
