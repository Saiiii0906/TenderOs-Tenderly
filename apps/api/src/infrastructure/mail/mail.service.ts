import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { type Transporter } from 'nodemailer';

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter;
  private readonly fromAddress: string;

  constructor(private readonly configService: ConfigService) {
    const host = this.configService.get<string>('SMTP_HOST', '127.0.0.1');
    const port = this.configService.get<number>('SMTP_PORT', 1025);
    this.fromAddress = this.configService.get<string>('SMTP_FROM', 'no-reply@tenderly.local');

    const isLocalRelay = ['127.0.0.1', 'localhost', 'mailpit'].includes(host.trim().toLowerCase());

    this.transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      ignoreTLS: isLocalRelay,
      requireTLS: !isLocalRelay,
    });
  }

  async sendPasswordResetEmail(params: {
    toEmail: string;
    fullName: string;
    resetUrl: string;
    expiresMinutes: number;
  }): Promise<void> {
    try {
      await this.transporter.sendMail({
        from: this.fromAddress,
        to: params.toEmail,
        subject: 'Tenderly Password Reset Request',
        text: [
          `Hello ${params.fullName},`,
          '',
          `We received a request to reset your Tenderly password. This single-use link expires in ${params.expiresMinutes} minutes:`,
          params.resetUrl,
          '',
          'If you did not request a password reset, you can safely ignore this message.',
        ].join('\n'),
      });
    } catch (err) {
      // Never leak reset URLs/tokens or fail anti-enumeration flow when Mailpit isn't running in unit tests
      this.logger.warn(
        { err: err instanceof Error ? err.message : 'SMTP dispatch skipped' },
        'Unable to deliver password reset message to local SMTP relay',
      );
    }
  }
}
