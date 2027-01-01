const cloudinary = require("cloudinary").v2;

function getCloudinaryConfig() {
  const cloudName =
    process.env.CLOUDINARY_CLOUD_NAME || process.env.CLOUDNAME;
  const apiKey =
    process.env.CLOUDINARY_API_KEY || process.env.CLOUD_KEY;
  const apiSecret =
    process.env.CLOUDINARY_API_SECRET ||
    process.env.CLOUD_Secret ||
    process.env.CLOUD_SIGNATURE;

  const missing = [
    ["CLOUDINARY_CLOUD_NAME", cloudName],
    ["CLOUDINARY_API_KEY", apiKey],
    ["CLOUDINARY_API_SECRET", apiSecret],
  ].filter(([, value]) => !value).map(([name]) => name);

  if (missing.length) {
    throw new Error(
      `Cloudinary configuration missing: ${missing.join(", ")}`
    );
  }

  return { cloudName, apiKey, apiSecret };
}

function configureCloudinary() {
  const { cloudName, apiKey, apiSecret } = getCloudinaryConfig();
  cloudinary.config({
    cloud_name: cloudName,
    api_key: apiKey,
    api_secret: apiSecret,
  });
  return cloudinary;
}

module.exports = {
  cloudinary,
  getCloudinaryConfig,
  configureCloudinary,
};
