import { Body, Post, Route, Tags } from 'tsoa';
import { Service } from 'typedi';
import { AuthService } from './auth.service';
import { AuthResponse, LoginInput, RegisterInput } from './auth.schema';

@Route('api/auth')
@Tags('Auth')
@Service()
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('/register')
  public async register(@Body() body: RegisterInput): Promise<AuthResponse> {
    return this.authService.register(body);
  }

  @Post('/login')
  public async login(@Body() body: LoginInput): Promise<AuthResponse> {
    return this.authService.login(body);
  }
}
