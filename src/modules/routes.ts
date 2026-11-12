import express from 'express';
import userRouter from './users/users.router';
import mastersRouter from './masters/masters.router';
import leadsRouter from './leads/leads.router';
import customersRouter from './customers/customers.router';
import quotationsRouter from './quotations/quotations.router';
import rolesRouter from './roles/roles.router';
import staffRouter from './staff/staff.router';
import purchaseOrdersRouter from './purchase-orders/purchase-orders.router';
import salesOrdersRouter from './sales-orders/sales-orders.router';
import inventoryRouter from './inventory/inventory.router';
import expenseRouter from './expenses/expense.router';
import orderRequestsRouter from './order-requests/order-request.router';

const mainRouter = express.Router();
mainRouter.use('/users', userRouter);
mainRouter.use('/masters', mastersRouter);
mainRouter.use('/leads', leadsRouter);
mainRouter.use('/customers', customersRouter);
mainRouter.use('/quotations', quotationsRouter);
mainRouter.use('/roles', rolesRouter);
mainRouter.use('/staff', staffRouter);
mainRouter.use('/purchase-orders', purchaseOrdersRouter);
mainRouter.use('/sales-orders', salesOrdersRouter);
mainRouter.use('/inventory', inventoryRouter);
mainRouter.use('/expenses', expenseRouter);
mainRouter.use('/order-requests', orderRequestsRouter);

export default mainRouter;
