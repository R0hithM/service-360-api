import { Body, Get, Hidden, Post, Query, Response, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import type { OtpSentResult } from '../otp/otp.service';
import { AuthService } from './auth.service';
import {
  AuthResponse,
  AuthUser,
  LoginInput,
  LogoutInput,
  RefreshInput,
  RegisterInput,
  RegistrationOtpInput,
} from './auth.schema';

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

  /**
   * Exchanges a refresh token for a new access token and a new refresh token.
   * The old refresh token stops working. The session ends after 7 days without use.
   */
  @Post('/refresh')
  @Response(401, 'The user must log in again')
  public async refresh(@Body() body: RefreshInput): Promise<AuthResponse> {
    return this.authService.refresh(body.refreshToken);
  }

  /** Ends the session of the given refresh token, or of the Bearer token when none is given. */
  @Post('/logout')
  public async logout(
    @Body() body: LogoutInput,
  ): Promise<{ success: true; data: { loggedOut: true } }> {
    return {
      success: true,
      data: await this.authService.logoutByRefreshToken(body.refreshToken ?? ''),
    };
  }

  @Get('/me')
  @Security('token')
  public async me(@Hidden() @Query() userId = ''): Promise<AuthUser> {
    return this.authService.getMe(userId);
  }
}
