
const Instance = require("./core/Instance");

const instances = {
    gateway: new Instance({
        folderPath: "../backend/gateway",
        cmd: ["npm", "run", "dev"],
        env: {
            serverId: "gateway",
            port: "3000"
        }
    }),

    auth: new Instance({
        folderPath: "../backend/services/auth-service",
        cmd: ["npm", "run", "dev"],
        env: {
            serverId: "auth",
            port: "3001"
        }
    }),

    user: new Instance({
        folderPath: "../backend/user",
        cmd: ["npm", "run", "dev"],
        env: {
            serverId: "user",
            port: "3002"
        }
    })
};

module.exports = instances;
