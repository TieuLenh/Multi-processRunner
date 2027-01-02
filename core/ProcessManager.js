const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const readline = require("node:readline");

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

    getLogDateStamp(date = new Date()) {
        const day = String(date.getDate()).padStart(2, "0");
        const month = String(date.getMonth() + 1).padStart(2, "0");
        const year = date.getFullYear();

        return `${day}-${month}-${year}`;
    }

    // Monolith: <logDir>/<projectName>/logs_dd-mm-yyyy.log
    // Instance: <logDir>/<projectName>/<instanceName>/logs_dd-mm-yyyy.log
    getLogPath(processInfo, date = new Date()) {
        const isMonolith =
            processInfo.type === "monolith" ||
            processInfo.instanceName === processInfo.projectName;

        const targetDir = isMonolith
            ? path.join(this.logDir, processInfo.projectName)
            : path.join(
                  this.logDir,
                  processInfo.projectName,
                  processInfo.instanceName
              );

        fs.mkdirSync(targetDir, { recursive: true });

        const filePath = path.join(
            targetDir,
            `logs_${this.getLogDateStamp(date)}.log`
        );

        // Tự tạo file rỗng nếu chưa tồn tại.
        if (!fs.existsSync(filePath)) {
            fs.closeSync(fs.openSync(filePath, "a"));
        }

        return filePath;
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
        const cycleDurationMs = 10000; // 1 chu kỳ retry = 10 giây
        const retryStepMs = 1500;      // mỗi 1.5s thử kết nối lại 1 lần

        console.log(
            `Following live logs: \x1b[34m${processInfo.id}\x1b[0m`
        );
        console.log(
            "\x1b[33mPress Ctrl+C to stop.\x1b[0m\n"
        );

        let socket = null;
        let retryTimer = null;
        let rl = null;
        let connected = false;
        let stopped = false;
        let reconnecting = false;
        let prompting = false;
        let cycleStartAt = null;

        const clearRetryTimer = () => {
            if (retryTimer) {
                clearTimeout(retryTimer);
                retryTimer = null;
            }
        };

        const closePrompt = () => {
            prompting = false;
            if (rl) {
                rl.close();
                rl = null;
            }
        };

        const cleanup = (exitCode = 0) => {
            if (stopped) return;
            stopped = true;

            clearRetryTimer();
            closePrompt();

            if (socket && !socket.destroyed) {
                socket.destroy();
            }

            process.exitCode = exitCode;
        };

        // Đọc lại file state mới nhất để bắt được trạng thái restarting từ terminal khác
        const getFreshState = () => {
            try {
                this.stateManager.load();
            } catch {
                // Bỏ qua lỗi tạm thời nếu file đang được ghi/rename (processes.json.tmp)
            }
            return this.stateManager.get(processInfo.id);
        };

        const shouldContinue = () => {
            const currentState = getFreshState();

            if (!currentState) {
                return false;
            }

            if (currentState.status === "restarting") {
                return true;
            }

            if (currentState.status === "starting") {
                return currentState.pid ? this.isProcessAlive(currentState.pid) : true;
            }

            return this.isProcessAlive(currentState.pid);
        };

        const askContinueRetry = () => {
            if (stopped || connected || prompting) return;

            if (!process.stdin.isTTY) {
                console.error(
                    "\n\x1b[31mUnable to reconnect after 10s (non-interactive terminal). Stopping.\x1b[0m"
                );
                cleanup(1);
                return;
            }

            prompting = true;
            rl = readline.createInterface({
                input: process.stdin,
                output: process.stdout
            });

            rl.question(
                "\n\x1b[33mUnable to reconnect after 10s. Continue retrying? (Y/n): \x1b[0m",
                answer => {
                    const normalized = String(answer || "").trim().toLowerCase();
                    closePrompt();

                    if (stopped || connected) return;

                    if (normalized === "n" || normalized === "no") {
                        console.log("\x1b[31mStopped retrying. Log following ended.\x1b[0m");
                        cleanup(0);
                        return;
                    }

                    if (normalized === "y" || normalized === "yes" || normalized === "") {
                        // Bắt đầu chu kỳ 10s mới
                        cycleStartAt = Date.now();
                        console.log("\x1b[36mRetrying connection for another 10s...\x1b[0m");
                        connect();
                        return;
                    }

                    console.log("\x1b[31mInvalid input. Please enter Y or n.\x1b[0m");
                    askContinueRetry();
                }
            );
        };

        const scheduleNextAttempt = () => {
            if (stopped || connected || retryTimer || prompting) return;

            if (cycleStartAt === null) {
                cycleStartAt = Date.now();
            }

            const elapsed = Date.now() - cycleStartAt;

            // Đã hết 1 chu kỳ 10s mà vẫn chưa kết nối lại được -> hỏi Y/n
            if (elapsed >= cycleDurationMs) {
                cycleStartAt = null;
                askContinueRetry();
                return;
            }

            const remaining = cycleDurationMs - elapsed;
            const waitMs = Math.min(retryStepMs, remaining);

            retryTimer = setTimeout(() => {
                retryTimer = null;
                if (stopped || connected || prompting) return;

                connect();
            }, waitMs);
        };

        const connect = () => {
            if (stopped || connected || prompting) return;

            socket = net.createConnection(ipcPath);

            socket.once("connect", () => {
                if (stopped) {
                    socket.destroy();
                    return;
                }

                connected = true;
                cycleStartAt = null;
                clearRetryTimer();
                closePrompt();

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

            // Không xử lý retry ở error để tránh chạy trùng với close
            socket.on("error", () => {});

            socket.once("close", () => {
                if (stopped) return;

                const wasConnected = connected;
                connected = false;
                reconnecting = true;

                // Nếu vừa đang chạy bình thường mà mất kết nối -> bắt đầu chu kỳ 10s mới
                if (wasConnected || cycleStartAt === null) {
                    cycleStartAt = Date.now();
                    console.log(
                        "\n\x1b[33mConnection lost. Waiting for process restart (10s cycle)...\x1b[0m"
                    );
                }

                // Nếu state đã bị xóa hẳn (user gọi --stop) và không phải đang restart -> dừng ngay
                if (!shouldContinue() && !wasConnected) {
                    // Nếu đang trong chu kỳ 10s (ví dụ vừa restart xong nhưng IPC chưa mở kịp),
                    // vẫn tiếp tục hết chu kỳ rồi hỏi Y/n nếu muốn.
                    scheduleNextAttempt();
                    return;
                }

                if (!shouldContinue() && wasConnected) {
                    console.log(
                        "\n\x1b[31mProcess stopped. Log following ended.\x1b[0m"
                    );
                    cleanup(0);
                    return;
                }

                scheduleNextAttempt();
            });
        };

        connect();

        process.once("SIGINT", () => {
            cleanup(0);
            console.log("\nStopped following logs.");
            process.exit(0);
        });
    }


}

module.exports = ProcessManager;