import { Injectable, UnauthorizedException, ConflictException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../../prisma/prisma.service';
import { LoginDto, RegisterDto } from './dto';

@Injectable()
export class AuthService {
  constructor(private prisma: PrismaService, private jwt: JwtService) {}
  private sign(user: { id: string; email: string; role: string }) {
    const payload = { sub: user.id, email: user.email, role: user.role };
    return {
      accessToken: this.jwt.sign(payload, { secret: process.env.JWT_ACCESS_SECRET || 'dev-access', expiresIn: '15m' }),
      refreshToken: this.jwt.sign(payload, { secret: process.env.JWT_REFRESH_SECRET || 'dev-refresh', expiresIn: '7d' })
    };
  }
  async register(dto: RegisterDto) {
    const exists = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (exists) throw new ConflictException('Email already registered');
    const user = await this.prisma.user.create({ data: { email: dto.email, fullName: dto.fullName, passwordHash: await bcrypt.hash(dto.password, 12), subscription: { create: { plan: 'FREE' } } } });
    await this.prisma.auditLog.create({ data: { userId: user.id, action: 'REGISTER', entity: 'User', entityId: user.id } });
    return { user: { id: user.id, email: user.email, fullName: user.fullName, role: user.role }, ...this.sign(user) };
  }
  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (!user || !(await bcrypt.compare(dto.password, user.passwordHash))) throw new UnauthorizedException('Invalid credentials');
    await this.prisma.auditLog.create({ data: { userId: user.id, action: 'LOGIN', entity: 'User', entityId: user.id } });
    return { user: { id: user.id, email: user.email, fullName: user.fullName, role: user.role }, ...this.sign(user) };
  }
}
