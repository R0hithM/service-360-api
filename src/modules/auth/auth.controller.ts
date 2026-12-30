import { Body, Get, Hidden, Post, Query, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import type { OtpSentResult } from '../otp/otp.service';
import { AuthService } from './auth.service';
import { AuthResponse, AuthUser, LoginInput, RegisterInput, RegistrationOtpInput } from './auth.schema';

@Route('api/auth')
@Tags('Auth')
@Service()
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  /** Emails a 6-digit code that `POST /api/auth/register` requires. */
  @Post('/register/request-otp')
  public async requestRegistrationOtp(
    @Body() body: RegistrationOtpInput,
  ): Promise<{ success: true; data: OtpSentResult }> {
    return { success: true, data: await this.authService.requestRegistrationOtp(body) };
  }

  @Post('/register')
  public async register(@Body() body: RegisterInput): Promise<AuthResponse> {
    return this.authService.register(body);
  }

  @Post('/login')
  public async login(@Body() body: LoginInput): Promise<AuthResponse> {
    return this.authService.login(body);
  }

  @Get('/me')
  @Security('token')
  public async me(@Hidden() @Query() userId = ''): Promise<AuthUser> {
    return this.authService.getMe(userId);
  }
}
