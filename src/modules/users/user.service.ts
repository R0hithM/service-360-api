import { Service } from 'typedi';
import { ApiError } from '../../models/api-error';
import { User } from '../../models/entities/user';
import { UserRepository } from './user.repository';
import { CreateUserInput } from './users.schema';

function omitPasswordHash(user: User): User {
  const copy = { ...user };
  delete (copy as { passwordHash?: string }).passwordHash;
  return copy;
}

@Service()
export class UserService {
  constructor(private readonly userRepository: UserRepository) {}

  async createUser(_userData: CreateUserInput): Promise<User> {
    throw new ApiError(
      'Users.createUser',
      'Use POST /api/auth/register to create an organization and the first user',
    );
  }

  async getUsers(): Promise<User[]> {
    const users = await this.userRepository.getUsers();
    return users.map(omitPasswordHash);
  }

  async getUserById(userId: string): Promise<User> {
    const user = await this.userRepository.getUserById(userId);
    if (!user) {
      throw new Error('User not found');
    }
    return omitPasswordHash(user);
  }

  async updateUser(userId: string, updatedData: Partial<User>): Promise<boolean> {
    const { passwordHash: _ignored, ...safeData } = updatedData;
    return this.userRepository.updateUser(userId, safeData);
  }

  async deleteUser(userId: string): Promise<boolean> {
    return this.userRepository.deleteUser(userId);
  }
}
