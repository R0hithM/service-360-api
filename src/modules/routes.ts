import express from "express";
import userRouter from "./users/users.router";
import mastersRouter from "./masters/masters.router";

const mainRouter = express.Router();
mainRouter.use("/users", userRouter);
mainRouter.use("/masters", mastersRouter);

export default mainRouter;
