const jwt = require("jsonwebtoken");
const User = require("../models/Userschema");
const client = require("../config/redis");

const adminMiddleware = async (req, res, next) => {
  try {
    const { accessToken } = req.cookies;
    if (!accessToken) {
      // The browser drops the access cookie when it expires. If a refresh
      // cookie is still there, tell the frontend to refresh.
      if (req.cookies.refreshToken) {
        return res
          .status(401)
          .json({ message: "Token expired", code: "TOKEN_EXPIRED" });
      }
      return res.status(401).json({ message: "Token doesn't exist" });
    }

    const isBlocked = await client.exists(`token:${accessToken}`);
    if (isBlocked) {
      return res.status(401).json({ message: "Invalid token" });
    }

    let payload;
    try {
      payload = jwt.verify(accessToken, process.env.JWT_KEY);
    } catch (err) {
      if (err.name === "TokenExpiredError") {
        return res
          .status(401)
          .json({ message: "Token expired", code: "TOKEN_EXPIRED" });
      }
      return res.status(401).json({ message: "Invalid token" });
    }

    const { _id, role } = payload;
    if (!_id) {
      return res.status(401).json({ message: "Id is missing" });
    }
    // was `role != 'admin'` - schema enum is "Admin"/"User" (capital A),
    // so this previously rejected every real admin token
    if (role !== "Admin") {
      return res.status(403).json({ message: "Invalid Admin" });
    }

    const result = await User.findById(_id).select("-password");
    if (!result) {
      return res.status(401).json({ message: "User doesn't exist" });
    }

    req.result = result;
    next();
  } catch (err) {
    res.status(500).json({ message: "Error: " + err.message });
  }
};

module.exports = adminMiddleware;