import { Injectable } from '@nestjs/common'; import * as crypto from 'crypto'; import * as bcrypt from 'bcryptjs'; import { PrismaService } from '../../common/prisma/prisma.service';
@Injectable() export class SharingService { constructor(private prisma:PrismaService){}
 async create(userId:string,fileId:string,opts:any){ const token=crypto.randomBytes(32).toString('hex'); const tokenHash=crypto.createHash('sha256').update(token).digest('hex'); const passwordHash=opts.password?await bcrypt.hash(opts.password,12):undefined; const link=await this.prisma.sharedLink.create({data:{userId,fileId,tokenHash,passwordHash,permission:opts.permission??'VIEW',expiresAt:opts.expiresAt?new Date(opts.expiresAt):undefined,downloadLimit:opts.downloadLimit}}); return {id:link.id, url:`${process.env.WEB_URL}/s/${token}`}; }
 list(userId:string){ return this.prisma.sharedLink.findMany({where:{userId,revokedAt:null},include:{file:true}}); }
}
