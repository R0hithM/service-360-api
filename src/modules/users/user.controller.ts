import { Body, Delete, Get, Hidden, Path, Post, Put, Query, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import { UserService } from './user.service';
import { CreateUserInput, ResetUserPasswordInput, UpdateUserInput, UserDto } from './users.schema';

@Route('api/users')
@Tags('Users')
@Security('token')
@Service()
export class UserController {
  constructor(private readonly userService: UserService) {}

  @Post('/')
  public async createUser(
    @Body() userData: CreateUserInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<UserDto> {
    return this.userService.createUser(organizationId, userId, userData);
  }

  @Get('/')
  public async getUsers(@Hidden() @Query() organizationId = ''): Promise<UserDto[]> {
    return this.userService.getUsers(organizationId);
  }

  @Get('/{id}')
  public async getUserById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<UserDto> {
    return this.userService.getUserById(organizationId, id);
  }

  @Put('/{id}')
  public async updateUser(
    @Path() id: string,
    @Body() body: UpdateUserInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<UserDto> {
    return this.userService.updateUser(organizationId, id, userId, body);
  }

  @Put('/{id}/password')
  public async resetPassword(
    @Path() id: string,
    @Body() body: ResetUserPasswordInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
    @Hidden() @Query() sessionId?: string,
  ): Promise<{ success: boolean }> {
    return this.userService.resetPassword(organizationId, id, userId, body.password, sessionId);
  }

  @Delete('/{id}')
  public async deleteUser(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<boolean> {
    return this.userService.deleteUser(organizationId, id);
  }
}
