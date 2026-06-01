import { Body, Controller, Headers, Post, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { BillingService } from './billing.service';

@Controller('billing')
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Post('checkout')
  async createCheckout(@Req() req: Request, @Body() body: { priceId: string; plan: string }) {
    const user = (req as any).user;
    return this.billing.createCheckoutSession({
      userId: user?.id ?? 'dev-user',
      email: user?.email ?? body['email'],
      priceId: body.priceId,
      plan: body.plan,
    });
  }

  @Post('portal')
  async createPortal(@Req() req: Request) {
    const user = (req as any).user;
    return this.billing.createBillingPortal(user?.id ?? 'dev-user');
  }

  @Post('webhook')
  async webhook(@Req() req: Request, @Res() res: Response, @Headers('stripe-signature') sig: string) {
    await this.billing.handleWebhook((req as any).rawBody ?? req.body, sig);
    return res.status(200).send({ received: true });
  }
}
