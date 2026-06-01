import { Body, Controller, Get, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, RequestUser } from "../../common/current-user.decorator.js";
import { JwtAuthGuard } from "../../common/jwt-auth.guard.js";

@ApiTags("billing")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller("billing")
export class BillingController {
  @Get("plans")
  plans() {
    return [
      { id: "free", name: "Free", storageGb: 5, price: 0 },
      { id: "premium", name: "Premium", storageGb: 200, price: 9.99 },
      { id: "business", name: "Business", storageGb: 2000, price: 29.99 }
    ];
  }

  @Get("subscription")
  subscription(@CurrentUser() user: RequestUser) {
    return { userId: user.sub, plan: "free", status: "active", storageGb: 5 };
  }

  @Post("checkout")
  checkout(@CurrentUser() user: RequestUser, @Body() body: { planId: string }) {
    return {
      checkoutUrl: `https://checkout.stripe.com/mock?user=${user.sub}&plan=${body.planId}`,
      note: "Replace mock URL with Stripe checkout.sessions.create in production."
    };
  }
}
