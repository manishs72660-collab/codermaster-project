const express = require("express");
const userAuth=require("../middleware/userauth");
const expensiveRateLimit = require("../middleware/expensiveRateLimit");
const adminmiddleware=require("../middleware/adminmiddleware");
const airoute = express.Router();
const solveDoubt=require("../controller/aichat");

airoute.post("/solve",userAuth,expensiveRateLimit("aiSolve"),solveDoubt);
module.exports=airoute;