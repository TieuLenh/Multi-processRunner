const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const {
    spawn,
    execFileSync
} = require("node:child_process");

class ProcessManager {
    constructor(configManager, stateManager) {
        this.configManager = configManager;
        this.stateManager = stateManager;

        const rootDir = path.dirname(configManager.configPath);

        this.logDir = path.join(rootDir, "runtime", "logs");
        this.launcherDir = path.join(rootDir, "runtime", "launchers");

        fs.mkdirSync(this.logDir, { recursive: true });
        fs.mkdirSync(this.launcherDir, { recursive: true });

        this.supervisorPath = path.join(
            __dirname,
            "ProcessSupervisor.js"
        );

        if (!fs.existsSync(this.supervisorPath)) {
            throw new Error(
                `Supervisor file not found: ${this.supervisorPath}`
            );
        }
    }

    // Escape một chuỗi thành PowerShell literal.
    escapePowerShell(value) {
        return `'${String(value).replace(/'/g, "''")}'`;
    }

    // Khởi chạy process trên Windows thông qua PowerShell launcher.
    startWindows(processInfo, logPath) {
        if (process.platform !== "win32") {
            throw new Error("Windows launcher is only available on Windows.");
        }

        const launcherName =
            Buffer.from(processInfo.id).toString("hex") + ".ps1";

        const launcherPath = path.join(
            this.launcherDir,
            launcherName
        );

        const config = {
            command: processInfo.cmd[0],
            args: processInfo.cmd.slice(1),
            cwd: processInfo.path,
            env: processInfo.env || {},
            logPath,
            ipcPath: this.getIpcPath(processInfo)
        };

        const payload = Buffer
            .from(JSON.stringify(config), "utf8")
            .toString("base64");

        const nodePath = this.escapePowerShell(process.execPath);
        const supervisorPath = this.escapePowerShell(this.supervisorPath);
        const title = this.escapePowerShell(processInfo.instanceName);

        // Launcher chỉ làm nhiệm vụ thiết lập terminal và gọi Supervisor.
        // Không sử dụng Start-Transcript.
        const launcherScript = `
$ErrorActionPreference = "Stop"

$Host.UI.RawUI.WindowTitle = ${title}

& ${nodePath} ${supervisorPath} '${payload}'

exit $LASTEXITCODE
`;

        fs.writeFileSync(
            launcherPath,
            launcherScript,
            "utf8"
        );

        const launcherLiteral = this.escapePowerShell(launcherPath);
        const workingDirLiteral = this.escapePowerShell(processInfo.path);

        const windowOption = processInfo.hidden
            ? "-WindowStyle Hidden"
            : "";

        const powershellScript = `
$ProgressPreference = 'SilentlyContinue'
$ErrorActionPreference = 'Stop'

$launcher = ${launcherLiteral}

$argumentLine = '-NoProfile -ExecutionPolicy Bypass -File "' +
    $launcher + '"'

$child = Start-Process -FilePath 'powershell.exe' \`
    -ArgumentList $argumentLine \`
    -WorkingDirectory ${workingDirLiteral} \`
    -PassThru ${windowOption}

[Console]::Out.WriteLine($child.Id)
`;

        const encodedScript = Buffer
            .from(powershellScript, "utf16le")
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
                timeout: 15000
            }
        );

        const pid = Number(output.trim());

        if (!Number.isInteger(pid) || pid <= 0) {
            throw new Error(
                `Unable to obtain launcher PID for ${processInfo.id}.`
            );
        }

        return pid;
    }

    // Phân giải target thành danh sách process.
    resolveTargets(targets = []) {
        const processes = this.configManager.getAllProcesses();

        // Không truyền target: lấy toàn bộ process.
        if (targets.length === 0) {
            return processes;
        }

        const result = new Map();

        for (const target of targets) {
            let matched;

            if (target.includes(":")) {
                const parts = target.split(":");

                if (
                    parts.length !== 2 ||
                    !parts[0] ||
                    !parts[1]
                ) {
                    throw new Error(`Invalid process ID: ${target}`);
                }

                matched = processes.filter(
                    item => item.id === target
                );

                if (matched.length === 0) {
                    throw new Error(`Process "${target}" not found.`);
                }
            } else {
                const projectExists =
                    this.configManager.config.projects[target];

                if (!projectExists) {
                    throw new Error(`Project "${target}" not found.`);
                }

                matched = processes.filter(
                    item => item.projectName === target
                );
            }

            for (const processInfo of matched) {
                result.set(processInfo.id, processInfo);
            }
        }

        return [...result.values()];
    }

    // Xác định đường dẫn log.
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

    getIpcPath(processInfo) {
        const ipcDir = path.join(
            path.dirname(this.logDir),
            "ipc"
        );

        fs.mkdirSync(ipcDir, {
            recursive: true
        });

        const socketName = Buffer
            .from(processInfo.id)
            .toString("hex");

        if (process.platform === "win32") {
            return `\\\\.\\pipe\\multi-process-runner-${socketName}`;
        }

        return path.join(ipcDir, `${socketName}.sock`);
    }

    // Kiểm tra PID còn tồn tại hay không.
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
                        stdio: ["ignore", "pipe", "ignore"]
                    }
                );

                const match = output.match(
                    /"[^"]+","(\d+)"/
                );

                return Boolean(
                    match && Number(match[1]) === processId
                );
            }

            process.kill(processId, 0);
            return true;
        } catch (error) {
            // EPERM nghĩa là process tồn tại nhưng không có quyền kiểm tra.
            if (error.code === "EPERM") return true;

            return false;
        }
    }

    // Lấy trạng thái process.
    // Hàm này chỉ đọc, tuyệt đối không tự xóa state.
    getStatus(processInfo) {
        const state = this.stateManager.get(processInfo.id);

        if (!state || !this.isProcessAlive(state.pid)) {
            return {
                id: processInfo.id,
                status: "stopped",
                // pid: state?.pid ?? null,
                enabled: processInfo.enabled,
                // logs: this.getLogPath(processInfo) ?? null
            };
        }

        return {
            id: processInfo.id,
            status: "running",
            pid: state.pid,
            enabled: processInfo.enabled,
            logs: this.getLogPath(processInfo)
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
                pid: current.pid,
                logs: this.getLogPath(processInfo)
            };
        }

        if (!fs.existsSync(processInfo.path)) {
            throw new Error(
                `Working directory not found: ${processInfo.path}`
            );
        }

        if (
            !Array.isArray(processInfo.cmd) ||
            processInfo.cmd.length === 0
        ) {
            throw new Error(
                `Invalid command configuration: ${processInfo.id}`
            );
        }

        const logPath = this.getLogPath(processInfo);

        let pid;

        if (process.platform === "win32") {
            // Cả hidden và visible đều sử dụng cùng một Supervisor.
            pid = this.startWindows(processInfo, logPath);
        } else {
            // Chạy Supervisor trong process group riêng.
            // stdout/stderr được chuyển tiếp vào file log.
            const payload = Buffer
                .from(
                    JSON.stringify({
                        command: processInfo.cmd[0],
                        args: processInfo.cmd.slice(1),
                        cwd: processInfo.path,
                        env: processInfo.env || {},
                        logPath,
                        ipcPath: this.getIpcPath(processInfo)
                    }),
                    "utf8"
                )
                .toString("base64");

            const child = spawn(
                process.execPath,
                [this.supervisorPath, payload],
                {
                    cwd: process.cwd(),
                    env: process.env,
                    detached: true,
                    windowsHide: true,
                    stdio: "ignore"
                }
            );

            if (!child.pid) {
                throw new Error("Unable to obtain supervisor PID.");
            }

            child.unref();
            pid = child.pid;
        }

        // Lưu PID của launcher/supervisor, không lưu PID ứng dụng con.
        this.stateManager.set(processInfo.id, {
            pid,
            status: "starting",
            startedAt: new Date().toISOString(),
            logPath
        });

        return {
            id: processInfo.id,
            status: "starting",
            pid,
            logs: this.getLogPath(processInfo)
        };
    }

    // Dừng một process và toàn bộ cây tiến trình.
    // Dừng một process và toàn bộ cây tiến trình.
    stopOne(processInfo, preserveState = false) {
        const state = this.stateManager.get(processInfo.id);

        // Khi restart, giữ state trung gian để logs -f biết
        // process đang khởi động lại chứ không phải đã bị stop.
        const updateRestartState = () => {
            this.stateManager.set(processInfo.id, {
                ...(state || {}),
                pid: null,
                status: "restarting"
            });
        };

        if (!state || !this.isProcessAlive(state.pid)) {
            if (preserveState) {
                updateRestartState();
            } else {
                this.stateManager.remove(processInfo.id);
            }

            return {
                id: processInfo.id,
                status: "already-stopped"
            };
        }

        try {
            if (process.platform === "win32") {
                execFileSync(
                    "taskkill",
                    [
                        "/PID",
                        String(state.pid),
                        "/T",
                        "/F"
                    ],
                    {
                        stdio: "ignore",
                        timeout: 15000
                    }
                );
            } else {
                // Supervisor được tạo với detached:true,
                // do đó PID của nó cũng là process group ID.
                process.kill(-Number(state.pid), "SIGTERM");
            }

            if (preserveState) {
                updateRestartState();
            } else {
                this.stateManager.remove(processInfo.id);
            }

            return {
                id: processInfo.id,
                status: "stopped"
            };
        } catch (error) {
            // Nếu process đã tự thoát trong lúc thực hiện stop.
            if (!this.isProcessAlive(state.pid)) {
                if (preserveState) {
                    updateRestartState();
                } else {
                    this.stateManager.remove(processInfo.id);
                }

                return {
                    id: processInfo.id,
                    status: "stopped"
                };
            }

            throw new Error(
                `Cannot stop ${processInfo.id}: ${error.message}`
            );
        }
    }

    // Restart một process.
    restartOne(processInfo) {
        // Process disabled thì không cần giữ state trung gian.
        this.stopOne(processInfo, Boolean(processInfo.enabled));

        return this.startOne(processInfo);
    }

    // Chạy thao tác hàng loạt.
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

    status(target) {
        return this.resolveTargets(target).map(
            processInfo => this.getStatus(processInfo)
        );
    }

    // Đọc những dòng log cuối cùng.
    logs(targets, lines = 20) {
        const processInfo = this.resolveTargets(targets)[0];

        if (!processInfo) {
            throw new Error(`Process "${targets}" not found.`);
        }

        const logPath = this.getLogPath(processInfo);

        if (!fs.existsSync(logPath)) {
            return {
                id: processInfo.id,
                content: "No logs available."
            };
        }

        const content = fs.readFileSync(logPath, "utf8");

        const result = content
            .split(/\r?\n/)
            .slice(-lines)
            .join("\n");

        return {
            id: processInfo.id,
            content: result
        };
    }

    
    followLogs(targets) {
        const matched = this.resolveTargets(targets);

        if (matched.length !== 1) {
            throw new Error(
                "--logs requires exactly one process target."
            );
        }

        const processInfo = matched[0];

        const state = this.stateManager.get(processInfo.id);

        if (!state || !this.isProcessAlive(state.pid)) {
            throw new Error(
                `Process "${processInfo.id}" is not running.`
            );
        }

        const ipcPath = this.getIpcPath(processInfo);

        console.log(
            `Following live logs: \x1b[34m${processInfo.id}\x1b[0m`
        );

        console.log(
            "\x1b[33mPress Ctrl+C to stop.\x1b[0m\n"
        );

        let socket = null;
        let retryTimer = null;
        let connected = false;
        let stopped = false;
        let reconnecting = false;

        const retryDelay = 1500;

        const cleanup = () => {
            if (stopped) return;

            stopped = true;

            if (retryTimer) {
                clearTimeout(retryTimer);
                retryTimer = null;
            }

            if (socket && !socket.destroyed) {
                socket.destroy();
            }
        };

        // Kiểm tra state hiện tại trước khi reconnect.
        const shouldContinue = () => {
            const currentState = this.stateManager.get(
                processInfo.id
            );

            // Người dùng đã chủ động stop process.
            if (!currentState) {
                return false;
            }

            // Restart đang diễn ra, tiếp tục chờ.
            if (currentState.status === "restarting") {
                return true;
            }

            // Process đang được khởi chạy.
            if (currentState.status === "starting") {
                return this.isProcessAlive(currentState.pid);
            }

            // State tồn tại nhưng PID đã chết.
            return this.isProcessAlive(currentState.pid);
        };

        const scheduleReconnect = () => {
            if (stopped || retryTimer) return;

            retryTimer = setTimeout(() => {
                retryTimer = null;

                if (stopped) return;

                if (!shouldContinue()) {
                    console.log(
                        "\n\x1b[31mProcess stopped. Log following ended.\x1b[0m"
                    );

                    cleanup();
                    return;
                }

                connect();
            }, retryDelay);
        };

        const connect = () => {
            if (stopped || connected) return;

            socket = net.createConnection(ipcPath);

            socket.once("connect", () => {
                if (stopped) {
                    socket.destroy();
                    return;
                }

                connected = true;

                if (reconnecting) {
                    console.log(
                        "\n\x1b[32mReconnected to live process output.\x1b[0m\n"
                    );

                    reconnecting = false;
                } else {
                    console.log(
                        "\x1b[32mConnected to live process output.\x1b[0m\n"
                    );
                }
            });

            socket.on("data", chunk => {
                process.stdout.write(chunk);
            });

            // Không retry tại error vì close sẽ xử lý
            // cả trường hợp connect thất bại và mất kết nối.
            socket.on("error", () => {});

            socket.once("close", () => {
                if (stopped) return;

                connected = false;
                reconnecting = true;

                console.log(
                    "\n\x1b[33mConnection lost. Waiting for process restart...\x1b[0m"
                );

                scheduleReconnect();
            });
        };

        connect();

        process.once("SIGINT", () => {
            cleanup();

            console.log("\nStopped following logs.");
            process.exit(0);
        });
    }
}

module.exports = ProcessManager;