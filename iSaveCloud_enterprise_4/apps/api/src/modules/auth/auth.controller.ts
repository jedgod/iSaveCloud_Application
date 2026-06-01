import { Body, Controller, Post, Req } from '@nestjs/common';
import { AuthService } from './auth.service';
import { LoginDto, RefreshDto, RegisterDto } from './dto';
@Controller('auth') export class AuthController { constructor(private auth:AuthService){}
 @Post('register') register(@Body() d:RegisterDto){ return this.auth.register(d.email,d.name,d.password); }
 @Post('login') login(@Body() d:LoginDto,@Req() req:any){ return this.auth.login(d.email,d.password,req.headers['user-agent'],req.ip); }
 @Post('refresh') refresh(@Body() d:RefreshDto){ return this.auth.refresh(d.refreshToken); }
}
