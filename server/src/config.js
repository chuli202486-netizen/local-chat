const path = require("path");

module.exports = {
  port: Number(process.env.PORT || 3000),
  jwtSecret: process.env.JWT_SECRET || "local-dev-change-this-secret",
  dataFile: process.env.DATA_FILE || path.join(__dirname, "..", "data", "chat-data.json"),
  uploadsDir: process.env.UPLOADS_DIR || path.join(__dirname, "..", "uploads"),
  adminSeed: {
    username: process.env.ADMIN_USERNAME || "admin",
    password: process.env.ADMIN_PASSWORD || "Admin123456",
    nickname: "管理员"
  }
};
