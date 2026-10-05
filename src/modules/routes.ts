import express from 'express';
import userRouter from './users/users.router';
import mastersRouter from './masters/masters.router';
import leadsRouter from './leads/leads.router';
import customersRouter from './customers/customers.router';
import quotationsRouter from './quotations/quotations.router';

const mainRouter = express.Router();
mainRouter.use('/users', userRouter);
mainRouter.use('/masters', mastersRouter);
mainRouter.use('/leads', leadsRouter);
mainRouter.use('/customers', customersRouter);
mainRouter.use('/quotations', quotationsRouter);

export default mainRouter;
