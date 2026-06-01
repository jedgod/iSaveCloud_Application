import { Injectable } from '@nestjs/common';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
@Injectable() export class StorageService { private client=new S3Client({ region:process.env.S3_REGION??'us-east-1', endpoint:process.env.S3_ENDPOINT, forcePathStyle:true, credentials:{ accessKeyId:process.env.S3_ACCESS_KEY??'', secretAccessKey:process.env.S3_SECRET_KEY??'' }}); private bucket=process.env.S3_BUCKET??'isavecloud';
 async upload(key:string, body:Buffer, contentType:string){ await this.client.send(new PutObjectCommand({Bucket:this.bucket,Key:key,Body:body,ContentType:contentType})); return {key}; }
 async download(key:string){ return this.client.send(new GetObjectCommand({Bucket:this.bucket,Key:key})); }
 async remove(key:string){ await this.client.send(new DeleteObjectCommand({Bucket:this.bucket,Key:key})); }
}
