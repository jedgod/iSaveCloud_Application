import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { StorageService } from './storage.service';
@Injectable() export class FilesService { constructor(private prisma:PrismaService, private storage:StorageService){}
 async upload(userId:string,file:Express.Multer.File,folderId?:string){ const checksum=crypto.createHash('sha256').update(file.buffer).digest('hex'); const key=`users/${userId}/${crypto.randomUUID()}-${file.originalname}`; await this.storage.upload(key,file.buffer,file.mimetype); return this.prisma.fileObject.create({data:{userId,folderId,name:file.originalname,mimeType:file.mimetype,sizeBytes:BigInt(file.size),storageKey:key,checksum}}); }
 list(userId:string){ return this.prisma.fileObject.findMany({where:{userId,status:'ACTIVE'},orderBy:{updatedAt:'desc'}}); }
 async trash(userId:string,id:string){ const f=await this.prisma.fileObject.findUnique({where:{id}}); if(!f) throw new NotFoundException(); if(f.userId!==userId) throw new ForbiddenException(); return this.prisma.fileObject.update({where:{id},data:{status:'TRASHED',trashedAt:new Date()}}); }
 async restore(userId:string,id:string){ return this.prisma.fileObject.update({where:{id,userId},data:{status:'ACTIVE',trashedAt:null}}); }
}
