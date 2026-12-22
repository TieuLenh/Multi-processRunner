
const {
    execFileSync
} = require("child_process");

const fs = require("fs");
const path = require("path");

class ProcessManager {
    constructor(instances) {
        this.instances = instances;

        this.logDir = path.resolve("./logs");
        this.pidFile = path.join(this.logDir, ".pids.json");

        fs.mkdirSync(this.logDir, { recursive: true });

        // Đọc PID đã lưu từ lần chạy trước
        this.processes = this.loadPids();
    }

    // ==============================
    // PID MANAGEMENT
    // ==============================

    loadPids() {
        try {
            if (!fs.existsSync(this.pidFile)) {
                return {};
            }

            return JSON.parse(
                fs.readFileSync(this.pidFile, "utf8")
            );
        } catch {
            return {};
        }
    }

    savePids() {
        fs.writeFileSync(
            this.pidFile,
            JSON.stringify(this.processes, null, 4)
        );
    }

    // ==============================
    // VALIDATION
    // ==============================

    getInstance(name) {
        const instance = this.instances[name];

        if (!instance) {
            throw new Error(`Instance "${name}" not found`);
        }

        if (!fs.existsSync(instance.folderPath)) {
            throw new Error(
                `Folder not found: ${instance.folderPath}`
            );
        }

        return instance;
    }

    // ==============================
    // STATUS
    // ==============================

    isRunning(pid) {
        if (!pid) return false;

        try {
            const result = execFileSync(
                "powershell.exe",
                [
                    "-NoProfile",
                    "-Command",
                    `$p = Get-Process -Id ${Number(pid)} -ErrorAction SilentlyContinue; if ($p) { 'running' } else { 'stopped' }`
                ],
                { encoding: "utf8" }
            );

            return result.trim() === "running";

        } catch {
            return false;
        }
    }

    status(name) {
        const names = name
            ? [name]
            : Object.keys(this.instances);

        const result = {};

        for (const currentName of names) {
            this.getInstance(currentName);

            const pid = this.processes[currentName];

            const running = this.isRunning(pid);

            result[currentName] = {
                status: running ? "running" : "stopped",
                pid: running ? pid : null
            };

            // Xóa PID cũ nếu tiến trình đã kết thúc
            if (!running && pid) {
                delete this.processes[currentName];
            }
        }

        this.savePids();

        return result;
    }

    // ==============================
    // START
    // ==============================

    start(name) {
        const instance = this.getInstance(name);

        // Không khởi chạy trùng instance
        if (this.isRunning(this.processes[name])) {
            console.log(`[${name}] Already running`);
            return this.processes[name];
        }

        const logPath = path.join(
            this.logDir,
            `${name}.log`
        );

        // Xây dựng PowerShell script
        const envScript = Object.entries(instance.env)
            .map(([key, value]) => {
                if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
                    throw new Error(`Invalid env key: ${key}`);
                }

                return `$env:${key} = '${String(value).replace(/'/g, "''")}'`;
            })
            .join("\n");

        const quotePS = value =>
            `'${String(value).replace(/'/g, "''")}'`;

        const command = instance.cmd
            .map(quotePS)
            .join(" ");

        const script = `
            $Host.UI.RawUI.WindowTitle = '${name}'

            Set-Location -LiteralPath '${instance.folderPath.replace(/'/g, "''")}'

            ${envScript}

            Write-Host "Starting ${name}..." -ForegroundColor Green

            & ${command} 2>&1 |
                Tee-Object -FilePath '${logPath.replace(/'/g, "''")}' -Append
        `;

        // PowerShell EncodedCommand sử dụng UTF-16LE
        const encodedScript = Buffer
            .from(script, "utf16le")
            .toString("base64");

        // Mở một cửa sổ PowerShell độc lập
        const launchScript = `
            $p = Start-Process `
            + `-FilePath 'powershell.exe' `
            // + `-ArgumentList @('-NoLogo', '-NoExit', '-EncodedCommand', '${encodedScript}') ` // only 1 in 2 ArgumentList can be used
            + `-ArgumentList @('-NoLogo', '-EncodedCommand', '${encodedScript}') `
            + `-PassThru; `
            + `[Console]::WriteLine($p.Id)
        `;

        try {
            const output = execFileSync(
                "powershell.exe",
                [
                    "-NoProfile",
                    "-Command",
                    launchScript
                ],
                { encoding: "utf8" }
            );

            const pid = Number(output.trim());

            if (!Number.isInteger(pid) || pid <= 0) {
                throw new Error("Cannot retrieve process PID");
            }

            this.processes[name] = pid;
            this.savePids();

            console.log(`[${name}] Started. PID: ${pid}`);

            return pid;

        } catch (error) {
            console.error(`[${name}] Start failed:`, error.message);
            throw error;
        }
    }

    // ==============================
    // STOP
    // ==============================

    stop(name) {
        this.getInstance(name);

        const pid = this.processes[name];

        if (!this.isRunning(pid)) {
            console.log(`[${name}] Already stopped`);

            delete this.processes[name];
            this.savePids();

            return false;
        }

        try {
            // Dừng cả process tree
            execFileSync(
                "taskkill.exe",
                [
                    "/PID",
                    String(pid),
                    "/T",
                    "/F"
                ],
                { stdio: "ignore" }
            );

            console.log(`[${name}] Stopped`);

            delete this.processes[name];
            this.savePids();

            return true;

        } catch (error) {
            console.error(`[${name}] Stop failed:`, error.message);
            throw error;
        }
    }

    // ==============================
    // RESTART
    // ==============================

    restart(name) {
        console.log(`[${name}] Restarting...`);

        if (this.isRunning(this.processes[name])) {
            this.stop(name);
        }

        return this.start(name);
    }

    // ==============================
    // LOGS
    // ==============================

    logs(name, lines = 30) {
        this.getInstance(name);

        const logPath = path.join(
            this.logDir,
            `${name}.log`
        );

        if (!fs.existsSync(logPath)) {
            console.log(`[${name}] No logs found`);
            return "";
        }

        const content = fs.readFileSync(logPath, "utf8");

        const result = content
            .split(/\r?\n/)
            .slice(-lines)
            .join("\n");

        console.log(result);

        return result;
    }

    // ==============================
    // BATCH OPERATIONS
    // ==============================

    startAll() {
        const result = {};

        for (const name of Object.keys(this.instances)) {
            try {
                result[name] = {
                    success: true,
                    pid: this.start(name)
                };
            } catch (error) {
                result[name] = {
                    success: false,
                    error: error.message
                };
            }
        }

        return result;
    }

    stopAll() {
        const result = {};

        for (const name of Object.keys(this.instances)) {
            try {
                result[name] = {
                    success: this.stop(name)
                };
            } catch (error) {
                result[name] = {
                    success: false,
                    error: error.message
                };
            }
        }

        return result;
    }
}

module.exports = ProcessManager;
