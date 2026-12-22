
const fs = require("node:fs");
const path = require("node:path");

class StateManager {
    constructor(statePath = "../runtime/processes.json") {
        this.statePath = path.resolve(__dirname, statePath);
        this.stateDir = path.dirname(this.statePath);
        this.state = {};
        this.load();
    }

    load() {
        fs.mkdirSync(this.stateDir, { recursive: true });

        if (!fs.existsSync(this.statePath)) {
            this.state = {};
            this.save();
            return this.state;
        }

        try {
            const content = fs.readFileSync(this.statePath, "utf8");
            this.state = JSON.parse(content);

            if (!this.state || typeof this.state !== "object" ||
                Array.isArray(this.state)) {
                throw new Error("Invalid state structure.");
            }

            return this.state;
        } catch (error) {
            throw new Error(`Cannot load process state: ${error.message}`);
        }
    }

    save() {
        fs.mkdirSync(this.stateDir, { recursive: true });

        const tempPath = `${this.statePath}.${process.pid}.tmp`;

        fs.writeFileSync(
            tempPath,
            JSON.stringify(this.state, null, 4),
            "utf8"
        );

        fs.renameSync(tempPath, this.statePath);
    }

    get(processId) {
        return this.state[processId] || null;
    }

    set(processId, data) {
        this.state[processId] = {
            ...data,
            updatedAt: new Date().toISOString()
        };

        this.save();
    }

    remove(processId) {
        if (!Object.hasOwn(this.state, processId)) {
            return false;
        }

        delete this.state[processId];
        this.save();

        return true;
    }

    getAll() {
        return { ...this.state };
    }
}

module.exports = StateManager;
