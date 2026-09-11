import { Router } from 'express';
import { Container } from 'typedi';
import { validate } from '../../middlewares/validation';
import { UserController } from './user.controller';
import { usersSchemas } from './users.schema';
import { ApiError } from '../../models/api-error';

const userController = Container.get(UserController);
const userRouter = Router();

userRouter.post('/', validate({ body: usersSchemas.create }), async (req, res, next) => {
  try {
    const user = await userController.createUser(req.body);
    res.status(201).json(user);
  } catch (error: unknown) {
    next(new ApiError('Users.createUser', error instanceof Error ? error.message : String(error)));
  }
});

userRouter.get('/', async (req, res, next) => {
  try {
    const users = await userController.getUsers();
    res.json(users);
  } catch (error: unknown) {
    next(new ApiError('Users.getUsers', error instanceof Error ? error.message : String(error)));
  }
});

userRouter.get('/:id', async (req, res, next) => {
  try {
    const user = await userController.getUserById(req.params.id);
    res.json(user);
  } catch (error: unknown) {
    next(new ApiError('Users.getUserById', error instanceof Error ? error.message : String(error)));
  }
});

userRouter.put('/:id', validate({ body: usersSchemas.update }), async (req, res, next) => {
  try {
    const success = await userController.updateUser(req.params.id, req.body);
    res.json({ success });
  } catch (error: unknown) {
    next(new ApiError('Users.updateUser', error instanceof Error ? error.message : String(error)));
  }
});

userRouter.delete('/:id', async (req, res, next) => {
  try {
    const success = await userController.deleteUser(req.params.id);
    res.json({ success });
  } catch (error: unknown) {
    next(new ApiError('Users.deleteUser', error instanceof Error ? error.message : String(error)));
  }
});

export default userRouter;