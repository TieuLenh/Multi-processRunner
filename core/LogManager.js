const fs = require("node:fs");
const path = require("node:path");

class LogManager {
    constructor(logDir) {
        this.logDir = path.resolve(logDir);

        fs.mkdirSync(this.logDir, {
            recursive: true
        });
    }

    getLogPath(projectName, instanceName) {
        const directory = path.join(
            this.logDir,
            projectName
        );

        fs.mkdirSync(directory, {
            recursive: true
        });

        return path.join(
            directory,
            `${instanceName}.log`
        );
    }

    read(projectName, instanceName, lines = 30) {
        const filePath = this.getLogPath(
            projectName,
            instanceName
        );

        if (!fs.existsSync(filePath)) {
            console.log("[LOG] No log found.");
            return "";
        }

        const content = fs.readFileSync(filePath, "utf8");

        const result = content
            .split(/\r?\n/)
            .slice(-lines)
            .join("\n");

        console.log(result);

        return result;
    }

    clear(projectName, instanceName) {
        const filePath = this.getLogPath(
            projectName,
            instanceName
        );

        fs.writeFileSync(filePath, "", "utf8");

        console.log(
            `[LOG] Cleared ${projectName}/${instanceName}`
        );
    }
}

module.exports = LogManager;
