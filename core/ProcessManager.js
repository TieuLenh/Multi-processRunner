const fs = require("node:fs");
const path = require("node:path");
const { spawn, execFileSync } = require("node:child_process");

class ProcessManager {
    constructor(configManager, stateManager) {
        this.configManager = configManager;
        this.stateManager = stateManager;

        const runtimeDir = path.resolve(
            path.dirname(configManager.configPath),
            "runtime"
        );

        this.logDir = path.join(runtimeDir, "logs");
        this.launcherDir = path.join(runtimeDir, "launchers");

        fs.mkdirSync(this.logDir, { recursive: true });
        fs.mkdirSync(this.launcherDir, { recursive: true });
    }

    // Escape chuỗi để đưa vào literal string của PowerShell.
    escapePowerShell(value) {
        return `'${String(value).replace(/'/g, "''")}'`;
    }

    // Tạo launcher PowerShell cho một process.
    createWindowsLauncher(processInfo, logPath) {
        const launcherPath = path.join(
            this.launcherDir,
            `${Buffer.from(processInfo.id).toString("hex")}.ps1`
        );

        const config = {
            id: processInfo.id,
            title: processInfo.instanceName,
            cwd: processInfo.path,
            command: processInfo.cmd[0],
            args: processInfo.cmd.slice(1),
            env: processInfo.env || {},
            logPath
        };

        const configBase64 = Buffer
            .from(JSON.stringify(config), "utf8")
            .toString("base64");

        const script = `
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$config = [System.Text.Encoding]::UTF8.GetString(
    [System.Convert]::FromBase64String('${configBase64}')
) | ConvertFrom-Json

$Host.UI.RawUI.WindowTitle = $config.title

Set-Location -LiteralPath $config.cwd

foreach ($entry in $config.env.PSObject.Properties) {
    [Environment]::SetEnvironmentVariable(
        $entry.Name,
        [string]$entry.Value,
        "Process"
    )
}

$exitCode = 0
$transcriptStarted = $false

try {
    Start-Transcript -LiteralPath $config.logPath -Append | Out-Null
    $transcriptStarted = $true

    $arguments = @($config.args)

    & $config.command @arguments

    if ($null -ne $LASTEXITCODE) {
        $exitCode = $LASTEXITCODE
    }
}
catch {
    Write-Error $_
    $exitCode = 1
}
finally {
    if ($transcriptStarted) {
        Stop-Transcript | Out-Null
    }
}

exit $exitCode
`;

        fs.writeFileSync(launcherPath, script, "utf8");

        return launcherPath;
    }

    // Khởi chạy launcher trên Windows và lấy PID của tiến trình giám sát.
    startWindows(processInfo, logPath) {
        const launcherPath = this.createWindowsLauncher(
            processInfo,
            logPath
        );

        const escape = value =>
            String(value).replace(/"/g, '\\"');

        const argumentLine = [
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy Bypass",
            "-File",
            `"${escape(launcherPath)}"`
        ].join(" ");

        const hiddenOption = processInfo.hidden !== false
            ? "-WindowStyle Hidden"
            : "";

        const starterScript = `
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$argumentLine = ${this.escapePowerShell(argumentLine)}

$startParams = @{
    FilePath = "powershell.exe"
    ArgumentList = $argumentLine
    WorkingDirectory = ${this.escapePowerShell(processInfo.path)}
    PassThru = $true
}

${hiddenOption ? `$startParams.WindowStyle = "Hidden"` : ""}

$child = Start-Process @startParams

[Console]::Out.WriteLine($child.Id)
`;

        const encodedScript = Buffer
            .from(starterScript, "utf16le")
            .toString("base64");

        const output = execFileSync(
            "powershell.exe",
            [
                "-NoLogo",
                "-NoProfile",
                "-NonInteractive",
                "-EncodedCommand",
                encodedScript
            ],
            {
                encoding: "utf8",
                windowsHide: true,
                stdio: ["ignore", "pipe", "pipe"]
            }
        );

        const lines = output
            .split(/\r?\n/)
            .map(line => line.trim())
            .filter(Boolean);

        const pid = Number(lines[lines.length - 1]);

        if (!Number.isInteger(pid) || pid <= 0) {
            throw new Error(
                `Unable to obtain launcher PID: ${processInfo.id}`
            );
        }

        return pid;
    }

    // Phân giải target thành danh sách process.
    resolveTargets(target) {
        const processes = this.configManager.getAllProcesses();

        if (!target) {
            return processes;
        }

        if (target.includes(":")) {
            const parts = target.split(":");

            if (
                parts.length !== 2 ||
                !parts[0] ||
                !parts[1]
            ) {
                throw new Error(`Invalid process ID: ${target}`);
            }

            const processInfo = processes.find(
                item => item.id === target
            );

            if (!processInfo) {
                throw new Error(`Process "${target}" not found.`);
            }

            return [processInfo];
        }

        const projectExists =
            this.configManager.config.projects[target];

        if (!projectExists) {
            throw new Error(`Project "${target}" not found.`);
        }

        return processes.filter(
            item => item.projectName === target
        );
    }

    // Lấy đường dẫn log.
    getLogPath(processInfo) {
        const projectDir = path.join(
            this.logDir,
            processInfo.projectName
        );

        fs.mkdirSync(projectDir, { recursive: true });

        return path.join(
            projectDir,
            `${processInfo.instanceName}.log`
        );
    }

    // Kiểm tra PID có tồn tại hay không.
    isProcessAlive(pid) {
        const processId = Number(pid);

        if (
            !Number.isInteger(processId) ||
            processId <= 0
        ) {
            return false;
        }

        try {
            if (process.platform === "win32") {
                const output = execFileSync(
                    "tasklist",
                    [
                        "/FI",
                        `PID eq ${processId}`,
                        "/FO",
                        "CSV",
                        "/NH"
                    ],
                    {
                        encoding: "utf8",
                        windowsHide: true,
                        stdio: ["ignore", "pipe", "ignore"]
                    }
                );

                // Không dùng includes() vì có thể khớp nhầm PID.
                const escapedPid = String(processId).replace(
                    /[.*+?^${}()|[\]\\]/g,
                    "\\$&"
                );

                return new RegExp(
                    `,"${escapedPid}",`
                ).test(output);
            }

            process.kill(processId, 0);
            return true;
        } catch {
            return false;
        }
    }

    // Đọc trạng thái: tuyệt đối không thay đổi process.json.
    getStatus(processInfo) {
        const state = this.stateManager.get(processInfo.id);

        if (!state) {
            return {
                id: processInfo.id,
                status: "stopped",
                pid: null,
                enabled: processInfo.enabled
            };
        }

        const alive = this.isProcessAlive(state.pid);

        return {
            id: processInfo.id,
            status: alive ? "running" : "stopped",
            pid: alive ? state.pid : null,
            lastPid: state.pid,
            enabled: processInfo.enabled,
            startedAt: state.startedAt,
            logPath: state.logPath
        };
    }

    // Khởi chạy một process.
    startOne(processInfo) {
        if (!processInfo.enabled) {
            return {
                id: processInfo.id,
                status: "skipped",
                message: "Process is disabled."
            };
        }

        const current = this.getStatus(processInfo);

        if (current.status === "running") {
            return {
                id: processInfo.id,
                status: "already-running",
                pid: current.pid
            };
        }

        if (!fs.existsSync(processInfo.path)) {
            throw new Error(
                `Working directory not found: ${processInfo.path}`
            );
        }

        const logPath = this.getLogPath(processInfo);

        let pid;

        if (process.platform === "win32") {
            // Cả hidden và visible đều sử dụng launcher giám sát.
            pid = this.startWindows(processInfo, logPath);
        } else {
            const logFd = fs.openSync(logPath, "a");

            try {
                const [command, ...args] = processInfo.cmd;

                const child = spawn(command, args, {
                    cwd: processInfo.path,
                    env: {
                        ...process.env,
                        ...processInfo.env
                    },
                    detached: true,
                    stdio: ["ignore", logFd, logFd],
                    shell: false
                });

                if (!child.pid) {
                    throw new Error("Unable to obtain process PID.");
                }

                child.unref();
                pid = child.pid;
            } finally {
                fs.closeSync(logFd);
            }
        }

        const startedAt = new Date().toISOString();

        this.stateManager.set(processInfo.id, {
            pid,
            supervisorPid: pid,
            status: "starting",
            startedAt,
            logPath
        });

        return {
            id: processInfo.id,
            status: "starting",
            pid
        };
    }

    // Dừng một process.
    stopOne(processInfo) {
        const state = this.stateManager.get(processInfo.id);

        if (!state) {
            return {
                id: processInfo.id,
                status: "already-stopped"
            };
        }

        const pid = Number(state.supervisorPid || state.pid);

        if (!this.isProcessAlive(pid)) {
            // Chỉ xóa state khi người dùng chủ động gọi --stop.
            this.stateManager.remove(processInfo.id);

            return {
                id: processInfo.id,
                status: "already-stopped",
                previousPid: pid
            };
        }

        try {
            if (process.platform === "win32") {
                execFileSync(
                    "taskkill",
                    [
                        "/PID",
                        String(pid),
                        "/T",
                        "/F"
                    ],
                    {
                        windowsHide: true,
                        stdio: "ignore"
                    }
                );
            } else {
                process.kill(-pid, "SIGTERM");
            }

            if (this.isProcessAlive(pid)) {
                throw new Error(
                    `Process ${pid} is still alive after stop.`
                );
            }

            this.stateManager.remove(processInfo.id);

            return {
                id: processInfo.id,
                status: "stopped",
                pid
            };
        } catch (error) {
            // Nếu process đã thoát trong lúc stop thì xem là đã dừng.
            if (!this.isProcessAlive(pid)) {
                this.stateManager.remove(processInfo.id);

                return {
                    id: processInfo.id,
                    status: "stopped",
                    pid
                };
            }

            throw new Error(
                `Cannot stop ${processInfo.id}: ${error.message}`
            );
        }
    }

    // Khởi động lại một process.
    restartOne(processInfo) {
        this.stopOne(processInfo);
        return this.startOne(processInfo);
    }

    // Thực hiện thao tác trên nhiều process.
    runBatch(processes, operation) {
        const results = [];

        for (const processInfo of processes) {
            try {
                results.push(
                    operation.call(this, processInfo)
                );
            } catch (error) {
                results.push({
                    id: processInfo.id,
                    status: "error",
                    message: error.message
                });
            }
        }

        return results;
    }

    start(target) {
        return this.runBatch(
            this.resolveTargets(target),
            this.startOne
        );
    }

    stop(target) {
        return this.runBatch(
            this.resolveTargets(target),
            this.stopOne
        );
    }

    restart(target) {
        return this.runBatch(
            this.resolveTargets(target),
            this.restartOne
        );
    }

    // Chỉ đọc trạng thái, không xóa hoặc ghi state.
    status(target) {
        return this.resolveTargets(target).map(
            processInfo => this.getStatus(processInfo)
        );
    }

    // Đọc log.
    logs(target, lines = 20) {
        const processInfo = this.resolveTargets(target)[0];

        if (!processInfo) {
            throw new Error(`Process "${target}" not found.`);
        }

        const logPath = this.getLogPath(processInfo);

        if (!fs.existsSync(logPath)) {
            return {
                id: processInfo.id,
                content: "No logs available."
            };
        }

        const content = fs.readFileSync(logPath, "utf8");

        return {
            id: processInfo.id,
            content: content
                .split(/\r?\n/)
                .slice(-lines)
                .join("\n")
        };
    }
}

module.exports = ProcessManager;
