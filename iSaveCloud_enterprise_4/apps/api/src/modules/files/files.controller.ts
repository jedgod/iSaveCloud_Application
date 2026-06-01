import { Controller, Get, Post, Delete, Param, UseGuards, UploadedFile, UseInterceptors, Body } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../../common/auth/jwt.guard'; import { CurrentUser } from '../../common/auth/current-user.decorator'; import { FilesService } from './files.service';
@UseGuards(JwtAuthGuard) @Controller('files') export class FilesController { constructor(private files:FilesService){}
 @Get() list(@CurrentUser() u:any){ return this.files.list(u.id); }
 @Post('upload') @UseInterceptors(FileInterceptor('file')) upload(@CurrentUser() u:any,@UploadedFile() file:Express.Multer.File,@Body('folderId') folderId?:string){ return this.files.upload(u.id,file,folderId); }
 @Delete(':id') trash(@CurrentUser() u:any,@Param('id') id:string){ return this.files.trash(u.id,id); }
 @Post(':id/restore') restore(@CurrentUser() u:any,@Param('id') id:string){ return this.files.restore(u.id,id); }
}
