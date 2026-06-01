import { Injectable } from '@nestjs/common'; import Stripe from 'stripe'; import { PrismaService } from '../../common/prisma/prisma.service';
@Injectable() export class BillingService { private stripe=new Stripe(process.env.STRIPE_SECRET_KEY??'sk_test_replace'); constructor(private prisma:PrismaService){}
 plans(){ return [{code:'FREE',storage:'5GB',price:0},{code:'PREMIUM',storage:'2TB',price:9.99},{code:'BUSINESS',storage:'10TB',price:29.99}]; }
 async checkout(userId:string,priceId:string){ const user=await this.prisma.user.findUniqueOrThrow({where:{id:userId}}); const session=await this.stripe.checkout.sessions.create({mode:'subscription',customer_email:user.email,line_items:[{price:priceId,quantity:1}],success_url:`${process.env.WEB_URL}/billing?success=1`,cancel_url:`${process.env.WEB_URL}/billing?canceled=1`,metadata:{userId}}); return {url:session.url}; }
}
