import { Injectable } from '@nestjs/common';
import nodemailer from 'nodemailer';

@Injectable()
export class EmailService {
  private transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT ?? 587),
    secure: false,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });

  async sendWelcome(to: string, name?: string) {
    return this.send({
      to,
      subject: 'Welcome to iSaveCloud',
      html: `<h2>Welcome${name ? `, ${name}` : ''}</h2><p>Your secure cloud vault is ready.</p>`,
    });
  }

  async sendSecurityAlert(to: string, message: string) {
    return this.send({ to, subject: 'Security alert for your iSaveCloud account', html: `<p>${message}</p>` });
  }

  async send(input: { to: string; subject: string; html: string }) {
    return this.transporter.sendMail({ from: process.env.EMAIL_FROM, ...input });
  }
}
