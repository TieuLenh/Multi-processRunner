
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const StateManager = require("./StateManager");
const LogManager = require("./LogManager");

class ProcessManager {
    constructor(configManager) {
        this.configManager = configManager;

        const runtimeDir = path.resolve(__dirname, "../runtime");

        this.stateManager = new StateManager(
            path.join(runtimeDir, "processes.json")
        );

        this.logManager = new LogManager(
            path.join(runtimeDir, "logs")
        );

        this.launcherDir = path.join(runtimeDir, "launchers");

        fs.mkdirSync(this.launcherDir, {
            recursive: true
        });

        if (process.platform !== "win32") {
            throw new Error(
                "This ProcessManager implementation requires Windows."
            );
        }
    }

    // =================================
    // HELPERS
    // =================================

    getKey(projectName, instanceName) {
        return `${projectName}:${instanceName}`;
    }

    quotePS(value) {
        return `'${String(value).replace(/'/g, "''")}'`;
    }

    resolveTargets(projectName, instanceName) {
        const projects = this.configManager.getProjects();
        const targets = [];

        if (projectName) {
            const project = projects[projectName];

            if (!project) {
                throw new Error(`Project "${projectName}" not found`);
            }

            if (instanceName) {
                const instance = project.instances[instanceName];

                if (!instance) {
                    throw new Error(
                        `Instance "${instanceName}" not found in "${projectName}"`
                    );
                }

                targets.push({
                    projectName,
                    project,
                    instanceName,
                    instance
                });
            } else {
                for (const [name, instance] of Object.entries(project.instances)) {
                    targets.push({
                        projectName,
                        project,
                        instanceName: name,
                        instance
                    });
                }
            }

            return targets;
        }

        // Không có project và instance:
        // Chọn toàn bộ instance của toàn bộ project
        if (!instanceName) {
            for (const [name, project] of Object.entries(projects)) {
                for (const [id, instance] of Object.entries(project.instances)) {
                    targets.push({
                        projectName: name,
                        project,
                        instanceName: id,
                        instance
                    });
                }
            }

            return targets;
        }

        // Tìm instance trên toàn bộ project
        for (const [name, project] of Object.entries(projects)) {
            const instance = project.instances[instanceName];

            if (instance) {
                targets.push({
                    projectName: name,
                    project,
                    instanceName,
                    instance
                });
            }
        }

        if (targets.length === 0) {
            throw new Error(`Instance "${instanceName}" not found`);
        }

        if (targets.length > 1) {
            throw new Error(
                `Instance "${instanceName}" exists in multiple projects. Use --project.`
            );
        }

        return targets;
    }

    getFolderPath(project, instance) {
        return path.resolve(project.path, instance.path);
    }

    validateTarget(target) {
        const folderPath = this.getFolderPath(
            target.project,
            target.instance
        );

        if (!fs.existsSync(folderPath)) {
            throw new Error(`Directory not found: ${folderPath}`);
        }

        if (!fs.statSync(folderPath).isDirectory()) {
            throw new Error(`Not a directory: ${folderPath}`);
        }

        if (
            !Array.isArray(target.instance.cmd) ||
            target.instance.cmd.length === 0
        ) {
            throw new Error("Invalid command configuration");
        }

        for (const [key, value] of Object.entries(target.instance.env || {})) {
            if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
                throw new Error(`Invalid environment variable: ${key}`);
            }

            if (value === null || typeof value === "object") {
                throw new Error(`Invalid environment value: ${key}`);
            }
        }

        return folderPath;
    }

    // =================================
    // PROCESS STATUS
    // =================================

    isRunning(record) {
        if (!record || !Number.isInteger(record.pid)) {
            return false;
        }

        try {
            const output = execFileSync(
                "powershell.exe",
                [
                    "-NoProfile",
                    "-Command",
                    `$p = Get-Process -Id ${record.pid} -ErrorAction SilentlyContinue; if ($p) { $p.StartTime.ToUniversalTime().ToString('o') }`
                ],
                {
                    encoding: "utf8",
                    stdio: ["ignore", "pipe", "ignore"]
                }
            ).trim();

            if (!output) return false;

            // So sánh thời điểm khởi chạy để tránh nhầm PID
            // đã được Windows tái sử dụng cho process khác.
            const currentStart = new Date(output).getTime();
            const savedStart = new Date(record.startedAt).getTime();

            return (
                Number.isFinite(currentStart) &&
                Number.isFinite(savedStart) &&
                Math.abs(currentStart - savedStart) < 2000
            );

        } catch {
            return false;
        }
    }

    getStatus(target) {
        const key = this.getKey(
            target.projectName,
            target.instanceName
        );

        const record = this.stateManager.get(key);

        const running = this.isRunning(record);

        if (!running && record) {
            this.stateManager.delete(key);
        }

        return {
            project: target.projectName,
            instance: target.instanceName,
            status: running ? "running" : "stopped",
            pid: running ? record.pid : null
        };
    }

    status(projectName, instanceName) {
        const targets = this.resolveTargets(
            projectName,
            instanceName
        );

        return targets.map(target => this.getStatus(target));
    }

    // =================================
    // BUILD POWERSHELL LAUNCHER
    // =================================

    createLauncher(target) {
        const { projectName, project, instanceName, instance } = target;

        const folderPath = this.validateTarget(target);

        const key = this.getKey(projectName, instanceName);

        const launcherPath = path.join(
            this.launcherDir,
            `${Buffer.from(key).toString("hex")}.ps1`
        );

        const logPath = this.logManager.getLogPath(
            projectName,
            instanceName
        );

        const envScript = Object.entries(instance.env || {})
            .map(([key, value]) => {
                return `$env:${key} = ${this.quotePS(value)}`;
            })
            .join("\r\n");

        const command = instance.cmd
            .map(value => this.quotePS(value))
            .join(" ");

        const script = [
            `$Host.UI.RawUI.WindowTitle = ${this.quotePS(key)}`,
            `Set-Location -LiteralPath ${this.quotePS(folderPath)}`,
            envScript,
            `Write-Host ${this.quotePS("Starting " + key)} -ForegroundColor Green`,
            `& ${command} 2>&1 | Tee-Object -FilePath ${this.quotePS(logPath)} -Append`,
            "exit $LASTEXITCODE"
        ].filter(Boolean).join("\r\n");

        fs.writeFileSync(launcherPath, script, "utf8");

        return launcherPath;
    }

    // =================================
    // START
    // =================================

    startOne(target) {
        const {
            projectName,
            instanceName,
            instance
        } = target;

        const key = this.getKey(projectName, instanceName);

        if (instance.enabled === false) {
            return {
                project: projectName,
                instance: instanceName,
                success: false,
                message: "Instance disabled"
            };
        }

        const oldRecord = this.stateManager.get(key);

        if (this.isRunning(oldRecord)) {
            return {
                project: projectName,
                instance: instanceName,
                success: true,
                status: "already-running",
                pid: oldRecord.pid
            };
        }

        // Xóa state cũ nếu process đã chết
        if (oldRecord) {
            this.stateManager.delete(key);
        }

        const launcherPath = this.createLauncher(target);

        const psQuote = value => this.quotePS(value);

        const argumentList = [
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            launcherPath
        ].map(psQuote).join(" ");

        const command = [
            `$p = Start-Process`,
            `-FilePath 'powershell.exe'`,
            `-ArgumentList ${psQuote(argumentList)}`,
            "-PassThru",
            ";",
            `Write-Output ($p.Id.ToString() + '|' + $p.StartTime.ToUniversalTime().ToString('o'))`
        ].join(" ");

        try {
            const output = execFileSync(
                "powershell.exe",
                ["-NoProfile", "-Command", command],
                {
                    encoding: "utf8",
                    windowsHide: true
                }
            ).trim();

            const separator = output.indexOf("|");

            if (separator < 1) {
                throw new Error(`Invalid process response: ${output}`);
            }

            const pid = Number(output.slice(0, separator));
            const startedAt = output.slice(separator + 1);

            if (
                !Number.isInteger(pid) ||
                pid <= 0 ||
                !Number.isFinite(new Date(startedAt).getTime())
            ) {
                throw new Error("Invalid process information");
            }

            this.stateManager.set(key, {
                project: projectName,
                instance: instanceName,
                pid,
                startedAt,
                status: "running"
            });

            console.log(`[START] ${key} | PID: ${pid}`);

            return {
                project: projectName,
                instance: instanceName,
                success: true,
                status: "started",
                pid
            };

        } catch (error) {
            console.error(`[START] ${key}: ${error.message}`);
            throw error;
        }
    }

    start(projectName, instanceName) {
        const targets = this.resolveTargets(
            projectName,
            instanceName
        );

        return this.runBatch(targets, target => this.startOne(target));
    }

    // =================================
    // STOP
    // =================================

    stopOne(target) {
        const key = this.getKey(
            target.projectName,
            target.instanceName
        );

        const record = this.stateManager.get(key);

        if (!this.isRunning(record)) {
            if (record) this.stateManager.delete(key);

            return {
                project: target.projectName,
                instance: target.instanceName,
                success: true,
                status: "already-stopped"
            };
        }

        try {
            execFileSync(
                "taskkill.exe",
                [
                    "/PID",
                    String(record.pid),
                    "/T",
                    "/F"
                ],
                {
                    stdio: "ignore"
                }
            );

            this.stateManager.delete(key);

            console.log(`[STOP] ${key}`);

            return {
                project: target.projectName,
                instance: target.instanceName,
                success: true,
                status: "stopped"
            };

        } catch (error) {
            // Chỉ xóa state nếu process thực sự đã dừng
            if (!this.isRunning(record)) {
                this.stateManager.delete(key);
            }

            throw error;
        }
    }

    stop(projectName, instanceName) {
        const targets = this.resolveTargets(
            projectName,
            instanceName
        );

        return this.runBatch(targets, target => this.stopOne(target));
    }

    // =================================
    // RESTART
    // =================================

    restartOne(target) {
        const stopped = this.stopOne(target);

        if (!stopped.success) {
            return stopped;
        }

        return this.startOne(target);
    }

    restart(projectName, instanceName) {
        const targets = this.resolveTargets(
            projectName,
            instanceName
        );

        return this.runBatch(targets, target => this.restartOne(target));
    }

    // =================================
    // LOGS
    // =================================

    logs(projectName, instanceName, lines = 30) {
        const targets = this.resolveTargets(
            projectName,
            instanceName
        );

        if (targets.length !== 1) {
            throw new Error("Logs requires exactly one instance");
        }

        const target = targets[0];

        return this.logManager.read(
            target.projectName,
            target.instanceName,
            lines
        );
    }

    // =================================
    // BATCH EXECUTION
    // =================================

    runBatch(targets, callback) {
        const results = [];

        for (const target of targets) {
            try {
                results.push(callback(target));
            } catch (error) {
                results.push({
                    project: target.projectName,
                    instance: target.instanceName,
                    success: false,
                    error: error.message
                });

                console.error(
                    `[ERROR] ${target.projectName}/${target.instanceName}: ${error.message}`
                );
            }
        }

        return results;
    }
}

module.exports = ProcessManager;
