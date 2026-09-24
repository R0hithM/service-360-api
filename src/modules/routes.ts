import express from 'express';
import userRouter from './users/users.router';
import mastersRouter from './masters/masters.router';
import leadsRouter from './leads/leads.router';

const mainRouter = express.Router();
mainRouter.use('/users', userRouter);
mainRouter.use('/masters', mastersRouter);
mainRouter.use('/leads', leadsRouter);

export default mainRouter;
