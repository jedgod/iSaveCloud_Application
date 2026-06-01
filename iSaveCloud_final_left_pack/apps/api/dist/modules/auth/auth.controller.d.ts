import { RequestUser } from "../../common/current-user.decorator.js";
import { AuthService } from "./auth.service.js";
import { LoginDto, RefreshDto, RegisterDto } from "./dto.js";
export declare class AuthController {
    private readonly auth;
    constructor(auth: AuthService);
    register(dto: RegisterDto): Promise<{
        accessToken: string;
        refreshToken: string;
        user: {
            id: any;
            email: any;
            name: any;
            role: any;
            createdAt: any;
        };
    }>;
    login(dto: LoginDto): Promise<{
        accessToken: string;
        refreshToken: string;
        user: {
            id: any;
            email: any;
            name: any;
            role: any;
            createdAt: any;
        };
    }>;
    refresh(dto: RefreshDto): Promise<{
        accessToken: string;
        refreshToken: string;
    }>;
    me(user: RequestUser): Promise<{
        id: any;
        email: any;
        name: any;
        role: any;
        createdAt: any;
    }>;
}
