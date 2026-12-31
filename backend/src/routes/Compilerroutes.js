
const express = require("express");
const compilerRouter = express.Router();
const { runCode } = require("../controller/Compilercontroller");

const userAuth = require("../middleware/userauth");
const expensiveRateLimit = require("../middleware/expensiveRateLimit");

compilerRouter.post("/run", userAuth, expensiveRateLimit("compilerRun"), runCode);

module.exports = compilerRouter;