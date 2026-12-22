
const path = require("path");

class Instance {
    constructor({
        folderPath,
        cmd,
        env = {}
    }) {
        if (!folderPath) {
            throw new Error("folderPath is required");
        }

        if (!Array.isArray(cmd) || cmd.length === 0) {
            throw new Error("cmd must be a non-empty array");
        }

        if (typeof env !== "object" || env === null || Array.isArray(env)) {
            throw new Error("env must be an object");
        }

        this.folderPath = path.resolve(folderPath);
        this.cmd = cmd.map(String);
        this.env = env;
    }
}

module.exports = Instance;
