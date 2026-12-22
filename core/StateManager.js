
const fs = require("fs");
const path = require("path");

class StateManager {
    constructor(filePath) {
        this.filePath = path.resolve(filePath);

        fs.mkdirSync(path.dirname(this.filePath), {
            recursive: true
        });
    }

    load() {
        if (!fs.existsSync(this.filePath)) {
            return {};
        }

        try {
            const state = JSON.parse(
                fs.readFileSync(this.filePath, "utf8")
            );

            if (!state || typeof state !== "object" || Array.isArray(state)) {
                throw new Error("Invalid state structure");
            }

            return state;
        } catch (error) {
            throw new Error(`Cannot read process state: ${error.message}`);
        }
    }

    save(state) {
        const tempPath = `${this.filePath}.tmp`;

        fs.writeFileSync(
            tempPath,
            JSON.stringify(state, null, 4),
            "utf8"
        );

        // Rename giúp tránh file JSON bị ghi dở
        fs.renameSync(tempPath, this.filePath);
    }

    get(key) {
        return this.load()[key] || null;
    }

    set(key, value) {
        const state = this.load();

        state[key] = value;

        this.save(state);
    }

    delete(key) {
        const state = this.load();

        delete state[key];

        this.save(state);
    }

    getAll() {
        return this.load();
    }
}

module.exports = StateManager;
