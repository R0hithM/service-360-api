import { Service } from 'typedi';
import { dbConfig } from '../../config/db';
import { User } from '../../models/entities/user';

@Service()
export class UserRepository {
  private readonly userRepo = dbConfig.getRepository(User);

  async createUser(user: User): Promise<User> {
    return this.userRepo.save(user);
  }

  async getUsers(): Promise<User[]> {
    return this.userRepo.find();
  }

  async getUserById(userId: string): Promise<User | null> {
    return this.userRepo.findOne({ where: { userId } });
  }

  async updateUser(userId: string, updatedData: Partial<User>): Promise<boolean> {
    const result = await this.userRepo.update({ userId }, updatedData);
    return result ? result.affected! > 0 : false;
  }

  async deleteUser(userId: string): Promise<boolean> {
    const result = await this.userRepo.delete({ userId });
    return result ? result.affected! > 0 : false;
  }
}
