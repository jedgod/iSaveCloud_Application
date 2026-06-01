var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { BadRequestException, Injectable, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import bcrypt from "bcryptjs";
import { PrismaService } from "../../prisma/prisma.service.js";
let AuthService = class AuthService {
    prisma;
    jwt;
    constructor(prisma, jwt) {
        this.prisma = prisma;
        this.jwt = jwt;
    }
    async register(dto) {
        const existing = await this.prisma.user.findUnique({ where: { email: dto.email.toLowerCase() } });
        if (existing)
            throw new BadRequestException("Email already registered");
        const passwordHash = await bcrypt.hash(dto.password, 12);
        const user = await this.prisma.user.create({
            data: {
                email: dto.email.toLowerCase(),
                name: dto.name,
                passwordHash,
                role: "USER"
            }
        });
        const tokens = await this.signTokens(user.id, user.email, user.role);
        return { user: this.safeUser(user), ...tokens };
    }
    async login(dto) {
        const user = await this.prisma.user.findUnique({ where: { email: dto.email.toLowerCase() } });
        if (!user)
            throw new UnauthorizedException("Invalid credentials");
        const ok = await bcrypt.compare(dto.password, user.passwordHash);
        if (!ok)
            throw new UnauthorizedException("Invalid credentials");
        const tokens = await this.signTokens(user.id, user.email, user.role);
        await this.prisma.session.create({
            data: {
                userId: user.id,
                refreshTokenHash: await bcrypt.hash(tokens.refreshToken, 12),
                expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
            }
        });
        return { user: this.safeUser(user), ...tokens };
    }
    async refresh(refreshToken) {
        let payload;
        try {
            payload = await this.jwt.verifyAsync(refreshToken, {
                secret: process.env.JWT_REFRESH_SECRET || "dev_refresh_secret"
            });
        }
        catch {
            throw new UnauthorizedException("Invalid refresh token");
        }
        const sessions = await this.prisma.session.findMany({
            where: {
                userId: payload.sub,
                revokedAt: null,
                expiresAt: { gt: new Date() }
            }
        });
        let valid = false;
        for (const session of sessions) {
            if (await bcrypt.compare(refreshToken, session.refreshTokenHash)) {
                valid = true;
                break;
            }
        }
        if (!valid)
            throw new UnauthorizedException("Refresh session not found");
        return this.signTokens(payload.sub, payload.email, payload.role);
    }
    async me(userId) {
        const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
        return this.safeUser(user);
    }
    async signTokens(userId, email, role) {
        const payload = { sub: userId, email, role };
        const accessToken = await this.jwt.signAsync(payload, {
            secret: process.env.JWT_ACCESS_SECRET || "dev_access_secret",
            expiresIn: process.env.JWT_ACCESS_TTL || "15m"
        });
        const refreshToken = await this.jwt.signAsync(payload, {
            secret: process.env.JWT_REFRESH_SECRET || "dev_refresh_secret",
            expiresIn: process.env.JWT_REFRESH_TTL || "30d"
        });
        return { accessToken, refreshToken };
    }
    safeUser(user) {
        return {
            id: user.id,
            email: user.email,
            name: user.name,
            role: user.role,
            createdAt: user.createdAt
        };
    }
};
AuthService = __decorate([
    Injectable(),
    __metadata("design:paramtypes", [PrismaService,
        JwtService])
], AuthService);
export { AuthService };
//# sourceMappingURL=auth.service.js.map