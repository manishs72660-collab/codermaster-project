const validator = require("../utils/Validator");
const bcrypt = require("bcrypt");
const crypto = require("crypto");
const User = require("../models/Userschema");
const College = require("../models/collagescheam");
const jwt = require("jsonwebtoken");
const client = require("../config/redis");
const firebaseAuth = require("../config/firebaseAdmin");
const Submission = require("../models/Submission");

const REFRESH_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
const ACCESS_COOKIE_MS = 60 * 60 * 1000; // 1 hour
const REFRESH_COOKIE_MS = REFRESH_TTL_SECONDS * 1000;

// ---------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------

const normalizeEmail = (email) => email?.trim().toLowerCase();

// ---------------------------------------------------------------------
// JWT helpers
// ---------------------------------------------------------------------

const generateAccessToken = (user) =>
  jwt.sign(
    {
      _id: user._id,
      emailId: user.emailId,
      role: user.role,
      ...(user.collegeId ? { collegeId: user.collegeId } : {}),
    },
    process.env.JWT_KEY,
    { expiresIn: "1h" }
  );

const generateRefreshToken = (user) =>
  jwt.sign(
    {
      _id: user._id,
      ...(user.collegeId ? { collegeId: user.collegeId } : {}),
    },
    process.env.JWT_REFRESH_KEY,
    { expiresIn: "7d" }
  );

// ---------------------------------------------------------------------
// Cookie configuration
//
// IMPORTANT:
// Frontend = Vercel
// Backend  = Render
//
// They are different sites, so production cookies must use:
// secure: true
// sameSite: "none"
// ---------------------------------------------------------------------

const cookieOptions = (maxAge) => ({
  httpOnly: true,
  secure: true,
  sameSite: "none",
  maxAge,
  path: "/",
});

const clearCookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "none",
  path: "/",
};

// ---------------------------------------------------------------------
// Issue access + refresh tokens
// ---------------------------------------------------------------------

const issueTokens = async (res, user) => {
  const accessToken = generateAccessToken(user);
  const refreshToken = generateRefreshToken(user);

  await client.set(`refreshToken:${user._id}`, refreshToken, {
    EX: REFRESH_TTL_SECONDS,
  });

  res.cookie(
    "accessToken",
    accessToken,
    cookieOptions(ACCESS_COOKIE_MS)
  );

  res.cookie(
    "refreshToken",
    refreshToken,
    cookieOptions(REFRESH_COOKIE_MS)
  );
};

// ---------------------------------------------------------------------
// Public user response
// ---------------------------------------------------------------------

const publicUser = (user) => ({
  firstName: user.firstName,
  emailId: user.emailId,
  _id: user._id,
  role: user.role,
  collegeId: user.collegeId,
});

// ---------------------------------------------------------------------
// Create account
// ---------------------------------------------------------------------

const createAccount = async ({
  firstName,
  lastName,
  emailId,
  password,
  age,
  profileImage,
  role = "User",
  collegeId,
}) => {
  if (typeof password !== "string" || password.length < 8) {
    const err = new Error("Password must be at least 8 characters long");
    err.statusCode = 400;
    throw err;
  }

  const normalizedEmail = normalizeEmail(emailId);

  const existingUser = await User.findOne({
    emailId: normalizedEmail,
  });

  if (existingUser) {
    const err = new Error("Email is already registered");
    err.statusCode = 409;
    throw err;
  }

  const userData = {
    firstName,
    emailId: normalizedEmail,
    password: await bcrypt.hash(password, 10),
    role,
  };

  if (lastName) userData.lastName = lastName;
  if (age !== undefined) userData.age = age;
  if (profileImage !== undefined) {
    userData.profileImage = profileImage;
  }
  if (collegeId) userData.collegeId = collegeId;

  return User.create(userData);
};

// ---------------------------------------------------------------------
// Register
// ---------------------------------------------------------------------

const register = async (req, res) => {
  try {
    await validator(req.body);

    const {
      password,
      firstName,
      lastName,
      age,
      profileImage,
      collegeCode,
    } = req.body;

    const emailId = normalizeEmail(req.body.emailId);

    let collegeId;

    if (collegeCode) {
      const college = await College.findOne({
        collegeCode: String(collegeCode).trim().toUpperCase(),
      });

      if (!college || !college.isActive) {
        return res.status(400).json({
          message: "Invalid or inactive college code",
        });
      }

      collegeId = college._id;
    }

    const avatar =
      profileImage ||
      `https://api.dicebear.com/9.x/bottts/png?seed=${Math.floor(
        Math.random() * 1000000
      )}`;

    const user = await createAccount({
      firstName,
      lastName,
      emailId,
      password,
      age,
      profileImage: avatar,
      role: "User",
      collegeId,
    });

    await issueTokens(res, user);

    res.status(201).json({
      user: publicUser(user),
      message: "Registered successfully",
    });
  } catch (err) {
    res.status(err.statusCode || 400).json({
      message: err.message,
    });
  }
};

// ---------------------------------------------------------------------
// Login
// ---------------------------------------------------------------------

const login = async (req, res) => {
  try {
    const emailId = normalizeEmail(req.body.emailId);
    const { password } = req.body;

    if (!emailId || !password) {
      throw new Error("Invalid credentials");
    }

    const user = await User.findOne({ emailId });

    if (!user) {
      throw new Error("Invalid credentials");
    }

    const match = await bcrypt.compare(password, user.password);

    if (!match) {
      throw new Error("Invalid credentials");
    }

    await issueTokens(res, user);

    res.status(200).json({
      user: publicUser(user),
      message: "Logged in successfully",
    });
  } catch (err) {
    res.status(401).json({
      message: err.message,
    });
  }
};

// ---------------------------------------------------------------------
// Google authentication
// ---------------------------------------------------------------------

const googleAuth = async (req, res) => {
  try {
    // Never trust an email sent by the client: verify the Firebase ID token
    const { idToken } = req.body;

    if (!idToken) {
      return res.status(400).json({
        message: "Google ID token is required",
      });
    }

    let decoded;
    try {
      decoded = await firebaseAuth.verifyIdToken(idToken);
    } catch (err) {
      return res.status(401).json({
        message: "Invalid Google token",
      });
    }

    if (
      !decoded.email_verified ||
      decoded.firebase?.sign_in_provider !== "google.com"
    ) {
      return res.status(401).json({
        message: "A verified Google account is required",
      });
    }

    const emailId = normalizeEmail(decoded.email);
    const firstName = decoded.name?.trim().slice(0, 20);

    let user = await User.findOne({ emailId });

    if (!user) {
      const randomPassword = await bcrypt.hash(
        crypto.randomBytes(32).toString("hex"),
        10
      );

      const userData = {
        firstName: firstName?.length >= 3 ? firstName : "User",
        emailId,
        password: randomPassword,
        role: "User",
      };

      user = await User.create(userData);
    }

    await issueTokens(res, user);

    res.status(200).json({
      user: publicUser(user),
      message: "Google sign-in successful",
    });
  } catch (err) {
    res.status(400).json({
      message: err.message,
    });
  }
};

// ---------------------------------------------------------------------
// Refresh token
// ---------------------------------------------------------------------

const refresh = async (req, res) => {
  try {
    const { refreshToken } = req.cookies;

    if (!refreshToken) {
      return res.status(401).json({
        message: "Refresh token missing",
      });
    }

    let payload;

    try {
      payload = jwt.verify(
        refreshToken,
        process.env.JWT_REFRESH_KEY
      );
    } catch (err) {
      return res.status(401).json({
        message: "Invalid or expired refresh token",
      });
    }

    const stored = await client.get(
      `refreshToken:${payload._id}`
    );

    if (!stored || stored !== refreshToken) {
      await client.del(`refreshToken:${payload._id}`);

      res.clearCookie(
        "accessToken",
        clearCookieOptions
      );

      res.clearCookie(
        "refreshToken",
        clearCookieOptions
      );

      return res.status(401).json({
        message: "Session invalid, please log in again",
      });
    }

    const user = await User.findById(payload._id);

    if (!user) {
      return res.status(401).json({
        message: "User no longer exists",
      });
    }

    await issueTokens(res, user);

    res.status(200).json({
      message: "Token refreshed",
    });
  } catch (err) {
    res.status(500).json({
      message: "Error: " + err.message,
    });
  }
};

// ---------------------------------------------------------------------
// Logout
// ---------------------------------------------------------------------

const logout = async (req, res) => {
  try {
    const { accessToken } = req.cookies;

    if (accessToken) {
      const payload = jwt.decode(accessToken);

      if (payload?.exp) {
        await client.set(
          `token:${accessToken}`,
          "Blocked"
        );

        await client.expireAt(
          `token:${accessToken}`,
          payload.exp
        );
      }
    }

    if (req.result?._id) {
      await client.del(
        `refreshToken:${req.result._id}`
      );
    }

    res.clearCookie(
      "accessToken",
      clearCookieOptions
    );

    res.clearCookie(
      "refreshToken",
      clearCookieOptions
    );

    res.status(200).send("Logout successful");
  } catch (err) {
    res.status(500).send(
      "Error: " + err.message
    );
  }
};

// ---------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------

const profile = async (req, res) => {
  try {
    res.status(200).send(req.result);
  } catch (err) {
    res.status(500).send(
      "Error: " + err.message
    );
  }
};

// ---------------------------------------------------------------------
// Delete user
// ---------------------------------------------------------------------

const deleteUser = async (req, res) => {
  try {
    const { _id } = req.result;

    await User.findByIdAndDelete(_id);

    await Submission.deleteMany({
      userId: _id,
    });

    await client.del(
      `refreshToken:${_id}`
    );

    res.status(200).send(
      "User deleted successfully"
    );
  } catch (err) {
    res.status(500).send(
      "Error: " + err.message
    );
  }
};

// ---------------------------------------------------------------------
// Admin register
// ---------------------------------------------------------------------

const adminRegister = async (req, res) => {
  try {
    await validator(req.body);

    const {
      password,
      firstName,
      lastName,
      age,
      profileImage,
      role,
    } = req.body;

    const emailId = normalizeEmail(
      req.body.emailId
    );

    const user = await createAccount({
      firstName,
      lastName,
      emailId,
      password,
      age,
      profileImage,
      role,
    });

    await issueTokens(res, user);

    res.status(201).json({
      user: publicUser(user),
      message: "User registered successfully",
    });
  } catch (err) {
    res.status(err.statusCode || 400).json({
      message: err.message,
    });
  }
};

// ---------------------------------------------------------------------
// Bootstrap admin
// ---------------------------------------------------------------------

const bootstrapAdmin = async (req, res) => {
  try {
    const existingAdmin = await User.findOne({
      role: "Admin",
    });

    if (existingAdmin) {
      return res.status(403).json({
        message:
          "An admin already exists - use /auth/admin/register instead",
      });
    }

    await validator(req.body);

    const {
      password,
      firstName,
      lastName,
      age,
      profileImage,
    } = req.body;

    const emailId = normalizeEmail(
      req.body.emailId
    );

    const user = await createAccount({
      firstName,
      lastName,
      emailId,
      password,
      age,
      profileImage,
      role: "Admin",
    });

    await issueTokens(res, user);

    res.status(201).json({
      user: publicUser(user),
      message: "First admin created",
    });
    
  } catch (err) {
    res.status(err.statusCode || 400).json({
      message: err.message,
    });
  }
};

// ---------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------

module.exports = {
  register,
  login,
  googleAuth,
  refresh,
  logout,
  profile,
  deleteUser,
  adminRegister,
  bootstrapAdmin,
  createAccount,
  issueTokens,
  publicUser,
  normalizeEmail,
};