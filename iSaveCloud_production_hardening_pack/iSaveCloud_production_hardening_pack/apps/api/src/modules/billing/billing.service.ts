import { Injectable, BadRequestException } from '@nestjs/common';
import Stripe from 'stripe';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

@Injectable()
export class BillingService {
  private stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, { apiVersion: '2024-06-20' as any });

  constructor(private prisma: PrismaService, private audit: AuditService) {}

  async createCheckoutSession(input: { userId: string; email?: string; priceId: string; plan: string }) {
    if (!input.priceId) throw new BadRequestException('priceId is required');
    const session = await this.stripe.checkout.sessions.create({
      mode: 'subscription',
      customer_email: input.email,
      line_items: [{ price: input.priceId, quantity: 1 }],
      success_url: `${process.env.WEB_URL}/billing?checkout=success`,
      cancel_url: `${process.env.WEB_URL}/billing?checkout=cancelled`,
      metadata: { userId: input.userId, plan: input.plan },
    });
    await this.audit.record({ actorId: input.userId, action: 'BILLING_CHECKOUT_CREATED', metadata: { plan: input.plan } });
    return { url: session.url, sessionId: session.id };
  }

  async createBillingPortal(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.stripeCustomerId) throw new BadRequestException('No billing customer found');
    const portal = await this.stripe.billingPortal.sessions.create({
      customer: user.stripeCustomerId,
      return_url: `${process.env.WEB_URL}/billing`,
    });
    return { url: portal.url };
  }

  async handleWebhook(rawBody: Buffer | string, signature: string) {
    let event: Stripe.Event;
    try {
      event = this.stripe.webhooks.constructEvent(rawBody, signature, process.env.STRIPE_WEBHOOK_SECRET!);
    } catch (err: any) {
      throw new BadRequestException(`Webhook signature failed: ${err.message}`);
    }

    await this.prisma.subscriptionEvent.upsert({
      where: { stripeEventId: event.id },
      update: {},
      create: { stripeEventId: event.id, type: event.type, raw: event as any },
    });

    if (event.type === 'checkout.session.completed') {
      const session = event.data.object as Stripe.Checkout.Session;
      const userId = session.metadata?.userId;
      if (userId) {
        await this.prisma.user.update({
          where: { id: userId },
          data: {
            stripeCustomerId: String(session.customer),
            subscriptionPlan: session.metadata?.plan ?? 'PREMIUM',
            subscriptionStatus: 'ACTIVE',
          } as any,
        });
      }
    }

    if (event.type === 'customer.subscription.deleted') {
      const sub = event.data.object as Stripe.Subscription;
      await this.prisma.user.updateMany({
        where: { stripeCustomerId: String(sub.customer) },
        data: { subscriptionStatus: 'CANCELLED', subscriptionPlan: 'FREE' } as any,
      });
    }

    await this.audit.record({ action: 'BILLING_WEBHOOK_RECEIVED', metadata: { type: event.type, id: event.id } });
  }
}
