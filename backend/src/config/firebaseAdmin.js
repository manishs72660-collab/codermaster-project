const { initializeApp, getApps } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");

// Verifying ID tokens needs only the project ID, no service account key.
const app =
  getApps()[0] ||
  initializeApp({
    projectId: process.env.FIREBASE_PROJECT_ID || "codemaster-6c776",
  });

module.exports = getAuth(app);