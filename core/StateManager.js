const fs = require("node:fs");
const path = require("node:path");

class StateManager {
    constructor(statePath = path.resolve(process.cwd(), "runtime", "processes.json")) {
        this.statePath = path.resolve(statePath);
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
            const content = fs.readFileSync(
                this.statePath,
                "utf8"
            );

            const parsed = JSON.parse(content);

            if (
                !parsed ||
                typeof parsed !== "object" ||
                Array.isArray(parsed)
            ) {
                throw new Error("Invalid state structure.");
            }

            this.state = parsed;

            return this.state;
        } catch (error) {
            throw new Error(
                `Cannot load process state: ${error.message}`
            );
        }
    }

    save() {
        fs.mkdirSync(this.stateDir, { recursive: true });

        const tempPath = `${this.statePath}.${process.pid}.tmp`;

        try {
            fs.writeFileSync(
                tempPath,
                JSON.stringify(this.state, null, 4),
                "utf8"
            );

            fs.renameSync(tempPath, this.statePath);
        } catch (error) {
            if (fs.existsSync(tempPath)) {
                fs.unlinkSync(tempPath);
            }

            throw new Error(
                `Cannot save process state: ${error.message}`
            );
        }
    }

    get(processId) {
        return this.state[processId] || null;
    }

    set(processId, data) {
        if (!processId || typeof processId !== "string") {
            throw new Error("Invalid process ID.");
        }

        if (!data || typeof data !== "object") {
            throw new Error("Invalid process state.");
        }

        this.state[processId] = {
            ...data,
            updatedAt: new Date().toISOString()
        };

        this.save();

        return this.state[processId];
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
