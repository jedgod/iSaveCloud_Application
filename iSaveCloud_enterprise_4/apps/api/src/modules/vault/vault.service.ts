import { Injectable, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { encryptVaultValue, decryptVaultValue } from './vault.crypto';
@Injectable() export class VaultService { constructor(private prisma:PrismaService){}
 async create(userId:string,title:string,category:string,secret:string,userSecret:string){ const enc=encryptVaultValue(secret,userSecret); return this.prisma.vaultItem.create({data:{userId,title,category,...enc}}); }
 async list(userId:string){ return this.prisma.vaultItem.findMany({where:{userId},select:{id:true,title:true,category:true,createdAt:true,updatedAt:true}}); }
 async reveal(userId:string,id:string,userSecret:string){ const item=await this.prisma.vaultItem.findUniqueOrThrow({where:{id}}); if(item.userId!==userId) throw new ForbiddenException(); return {id:item.id,title:item.title,category:item.category,secret:decryptVaultValue(item,userSecret)}; }
}
