import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/auth/jwt.guard'; import { CurrentUser } from '../../common/auth/current-user.decorator'; import { VaultService } from './vault.service';
@UseGuards(JwtAuthGuard) @Controller('vault') export class VaultController { constructor(private vault:VaultService){}
 @Get() list(@CurrentUser() u:any){ return this.vault.list(u.id); }
 @Post() create(@CurrentUser() u:any,@Body() b:any){ return this.vault.create(u.id,b.title,b.category,b.secret,b.pinOrPassphrase); }
 @Post(':id/reveal') reveal(@CurrentUser() u:any,@Param('id') id:string,@Body() b:any){ return this.vault.reveal(u.id,id,b.pinOrPassphrase); }
}
