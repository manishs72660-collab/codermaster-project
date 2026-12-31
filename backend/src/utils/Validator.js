const validator = require("validator");
const User=require("../models/Userschema");
async function validUser(data){
const mandatoryField = ["firstName","emailId","password"]
        const IsAllowed = mandatoryField.every((k)=> Object.keys(data).includes(k));
        if(!IsAllowed)
            throw new Error("Fields Missing");
        if(!validator.isEmail(data.emailId))
            throw new Error("Invalid Email");
        if(typeof data.password !== "string" || data.password.length < 8)
            throw new Error("Password must be at least 8 characters long");
        if(!(data.firstName.length>=3 && data.firstName.length<=20))
            throw new Error("Name should have atleast 3 char and atmost 20 char");
        const {emailId}=data;
        const isexit=await User.exists({ emailId });
        if(isexit){
            throw new Error("user user already exit");
        }
       
};

module.exports = validUser;