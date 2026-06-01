var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
import { Body, Controller, Get, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../../common/current-user.decorator.js";
import { JwtAuthGuard } from "../../common/jwt-auth.guard.js";
let BillingController = class BillingController {
    plans() {
        return [
            { id: "free", name: "Free", storageGb: 5, price: 0 },
            { id: "premium", name: "Premium", storageGb: 200, price: 9.99 },
            { id: "business", name: "Business", storageGb: 2000, price: 29.99 }
        ];
    }
    subscription(user) {
        return { userId: user.sub, plan: "free", status: "active", storageGb: 5 };
    }
    checkout(user, body) {
        return {
            checkoutUrl: `https://checkout.stripe.com/mock?user=${user.sub}&plan=${body.planId}`,
            note: "Replace mock URL with Stripe checkout.sessions.create in production."
        };
    }
};
__decorate([
    Get("plans"),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], BillingController.prototype, "plans", null);
__decorate([
    Get("subscription"),
    __param(0, CurrentUser()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], BillingController.prototype, "subscription", null);
__decorate([
    Post("checkout"),
    __param(0, CurrentUser()),
    __param(1, Body()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], BillingController.prototype, "checkout", null);
BillingController = __decorate([
    ApiTags("billing"),
    ApiBearerAuth(),
    UseGuards(JwtAuthGuard),
    Controller("billing")
], BillingController);
export { BillingController };
//# sourceMappingURL=billing.controller.js.map