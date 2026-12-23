
const fs = require("node:fs");
const path = require("node:path");
const { spawn, execFileSync } = require("node:child_process");

class ProcessManager {
    constructor(configManager, stateManager) {
        this.configManager = configManager;
        this.stateManager = stateManager;

        this.logDir = path.resolve(
            path.dirname(configManager.configPath),
            "runtime",
            "logs"
        );

        fs.mkdirSync(this.logDir, { recursive: true });

        this.launcherDir = path.resolve(
            path.dirname(configManager.configPath),
            "runtime",
            "launchers"
        );

        fs.mkdirSync(this.launcherDir, { recursive: true });
    }

    // Khởi chạy process trong terminal Windows riêng
    startVisibleWindows(processInfo, logPath) {
        if (process.platform !== "win32") {
            throw new Error(
                "Visible terminal mode currently supports Windows only."
            );
        }

        const launcherName = Buffer.from(processInfo.id).toString("hex") + ".ps1";

        const launcherPath = path.join(
            this.launcherDir,
            launcherName
        );

        // Đóng gói thông tin process để truyền an toàn sang PowerShell
        const config = {
            title: processInfo.instanceName,
            cwd: processInfo.path,
            command: processInfo.cmd[0],
            args: processInfo.cmd.slice(1),
            env: processInfo.env,
            logPath
        };

        const configBase64 = Buffer
            .from(JSON.stringify(config), "utf8")
            .toString("base64");

        // Script thực thi bên trong terminal riêng
        const launcherScript = `
$config = [System.Text.Encoding]::UTF8.GetString(
    [System.Convert]::FromBase64String('${configBase64}')
) | ConvertFrom-Json

$Host.UI.RawUI.WindowTitle = $config.title

Set-Location -LiteralPath $config.cwd

foreach ($key in $config.env.PSObject.Properties.Name) {
    [Environment]::SetEnvironmentVariable(
        $key,
        [string]$config.env.$key,
        "Process"
    )
}

$exitCode = 0

Start-Transcript -LiteralPath $config.logPath -Append | Out-Null

try {
    & $config.command @($config.args)

    if ($null -ne $LASTEXITCODE) {
        $exitCode = $LASTEXITCODE
    }
}
catch {
    Write-Error $_
    $exitCode = 1
}
finally {
    Stop-Transcript | Out-Null
}

exit $exitCode
`;

        fs.writeFileSync(
            launcherPath,
            launcherScript,
            "utf8"
        );

        // Escape chuỗi theo cú pháp PowerShell
        const escapePowerShell = value => `'${String(value).replace(/'/g, "''")}'`;

        // Script khởi chạy terminal và lấy PID thực tế
        const powershellScript = `
$ProgressPreference = 'SilentlyContinue'
$ErrorActionPreference = 'Stop'

$launcher = ${escapePowerShell(launcherPath)}
$argumentLine = '-NoProfile -ExecutionPolicy Bypass -File "' + $launcher + '"'

$startParams = @{
    FilePath = 'powershell.exe'
    ArgumentList = $argumentLine
    WorkingDirectory = ${escapePowerShell(processInfo.path)}
    PassThru = $true
}

$child = Start-Process @startParams

[Console]::Out.WriteLine($child.Id)
`;

        const encodedScript = Buffer
            .from(powershellScript, "utf16le")
            .toString("base64");

        const output = execFileSync(
            "powershell.exe",
            [
                "-NoProfile",
                "-NonInteractive",
                "-EncodedCommand",
                encodedScript
            ],
            {
                encoding: "utf8",
                windowsHide: processInfo.hidden !== false,
            }
        );

        const pid = Number(output.trim());

        if (!Number.isInteger(pid) || pid <= 0) {
            throw new Error(
                `Unable to obtain terminal PID for ${processInfo.id}.`
            );
        }

        return pid;
    }

    // Phân giải target thành danh sách process
    resolveTargets(target) {
        const processes = this.configManager.getAllProcesses();

        if (!target) return processes;

        if (target.includes(":")) {
            const parts = target.split(":");

            if (parts.length !== 2 || !parts[0] || !parts[1]) {
                throw new Error(`Invalid process ID: ${target}`);
            }

            const process = processes.find(item => item.id === target);

            if (!process) {
                throw new Error(`Process "${target}" not found.`);
            }

            return [process];
        }

        const projectExists = this.configManager.config.projects[target];

        if (!projectExists) {
            throw new Error(`Project "${target}" not found.`);
        }

        return processes.filter(item => item.projectName === target);
    }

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

    isProcessAlive(pid) {
        if (!pid || !Number.isInteger(Number(pid))) return false;

        try {
            if (process.platform === "win32") {
                execFileSync(
                    "tasklist",
                    ["/FI", `PID eq ${pid}`, "/NH"],
                    { stdio: "pipe" }
                );

                const output = execFileSync(
                    "tasklist",
                    ["/FI", `PID eq ${pid}`, "/NH"],
                    { encoding: "utf8", stdio: "pipe" }
                );

                return output.includes(String(pid));
            }

            process.kill(pid, 0);
            return true;
        } catch {
            return false;
        }
    }

    getStatus(processInfo) {
        const state = this.stateManager.get(processInfo.id);

        if (!state || !this.isProcessAlive(state.pid)) {
            if (state) this.stateManager.remove(processInfo.id);

            return {
                id: processInfo.id,
                status: "stopped",
                pid: null,
                enabled: processInfo.enabled
            };
        }

        return {
            id: processInfo.id,
            status: "running",
            pid: state.pid,
            enabled: processInfo.enabled
        };
    }

    // Start một process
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

        // Chế độ hiện terminal riêng
        if (processInfo.hidden === false) {
            pid = this.startVisibleWindows(
                processInfo,
                logPath
            );
        }

        // Chế độ chạy ngầm - giữ nguyên cơ chế cũ
        else {
            const logFd = fs.openSync(logPath, "a");

            try {
                const [command, ...args] = processInfo.cmd;

                const child = spawn(command, args, {
                    cwd: processInfo.path,
                    env: {
                        ...process.env,
                        ...processInfo.env
                    },
                    detached: false,
                    stdio: ["ignore", logFd, logFd],
                    windowsHide: true,
                    shell: process.platform === "win32"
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

        // Lưu PID để tiếp tục quản lý process
        this.stateManager.set(processInfo.id, {
            pid,
            status: "starting",
            startedAt: new Date().toISOString(),
            logPath
        });

        return {
            id: processInfo.id,
            status: "starting",
            pid
        };
    }

    // Stop một process
    stopOne(processInfo) {
        const state = this.stateManager.get(processInfo.id);

        if (!state || !this.isProcessAlive(state.pid)) {
            this.stateManager.remove(processInfo.id);

            return {
                id: processInfo.id,
                status: "already-stopped"
            };
        }

        try {
            if (process.platform === "win32") {
                execFileSync(
                    "taskkill",
                    ["/PID", String(state.pid), "/T", "/F"],
                    { stdio: "ignore" }
                );
            } else {
                process.kill(-state.pid, "SIGTERM");
            }

            this.stateManager.remove(processInfo.id);

            return {
                id: processInfo.id,
                status: "stopped"
            };
        } catch (error) {
            throw new Error(
                `Cannot stop ${processInfo.id}: ${error.message}`
            );
        }
    }

    // Restart một process
    restartOne(processInfo) {
        this.stopOne(processInfo);

        return this.startOne(processInfo);
    }

    // Chạy một thao tác trên nhiều process
    runBatch(processes, operation) {
        const results = [];

        for (const processInfo of processes) {
            try {
                results.push(operation.call(this, processInfo));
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

    status(target) {
        return this.resolveTargets(target).map(processInfo =>
            this.getStatus(processInfo)
        );
    }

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
        const result = content.split(/\r?\n/).slice(-lines).join("\n");

        return {
            id: processInfo.id,
            content: result
        };
    }
}

module.exports = ProcessManager;
