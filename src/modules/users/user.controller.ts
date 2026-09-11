import { Body, Delete, Get, Path, Post, Put, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import { UserService } from './user.service';
import { CreateUserInput, UpdateUserInput } from './users.schema';
import { User } from '../../models/entities/user';


@Route('api/users')
@Tags('Users')
@Security('token')
@Service()
export class UserController {
  constructor(private readonly userService: UserService) {}

  @Post("/")
  public async createUser(@Body() userData: CreateUserInput): Promise<User> {
    return this.userService.createUser(userData);
  }
  
  @Get("/")
  public async getUsers(): Promise<User[]> {
    return this.userService.getUsers();
  }

   
  @Get('/{id}')
  public async getUserById(@Path() id: string): Promise<User> {
    return this.userService.getUserById(id);
  }

  
  @Put('/{id}')
  public async updateUser(
    @Path() id: string,
    @Body() body: UpdateUserInput,
  ): Promise<boolean> {
    return this.userService.updateUser(id, body);
  }

  
  @Delete('/{id}')
  public async deleteUser(@Path() id: string): Promise<boolean> {
    return await this.userService.deleteUser(id);
  }
}
