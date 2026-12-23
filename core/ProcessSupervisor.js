const fs = require("node:fs");
const { spawn } = require("node:child_process");

function main() {
    const encodedConfig = process.argv[2];

    if (!encodedConfig) {
        throw new Error("Missing supervisor configuration.");
    }

    const config = JSON.parse(
        Buffer.from(encodedConfig, "base64").toString("utf8")
    );

    const {
        command,
        args,
        cwd,
        env,
        logPath
    } = config;

    if (!command || !Array.isArray(args) || !cwd || !logPath) {
        throw new Error("Invalid supervisor configuration.");
    }

    fs.mkdirSync(require("node:path").dirname(logPath), {
        recursive: true
    });

    // Mở file log ở chế độ append.
    // Ghi đồng bộ từng chunk để hạn chế mất log khi process bị dừng.
    const logFd = fs.openSync(logPath, "a");

    let child;
    let finished = false;

    function stripAnsi(text) {
        return text.replace(
            /[\u001B\u009B][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[a-zA-Z\d]*)*)?\u001B?\][^\u0007]*(?:\u0007|\u001B\\))|(?:\d{1,4}(?:;\d{0,4})*)?[a-zA-Z])?/g,
            ""
        );
    }

    function writeOutput(stream, chunk) {
        // Xóa ANSI color codes trước khi ghi log
        const cleanChunk = Buffer.from(
            stripAnsi(chunk.toString("utf8")),
            "utf8"
        );

        try {
            fs.writeSync(logFd, cleanChunk);
        } catch (error) {
            process.stderr.write(
                `[Supervisor] Cannot write log: ${error.message}\n`
            );
        }

        // Terminal vẫn nhận output gốc, giữ nguyên màu sắc
        if (stream && !stream.destroyed) {
            stream.write(chunk);
        }
    }

    function finish(code) {
        if (finished) return;
        finished = true;

        try {
            fs.closeSync(logFd);
        } catch {}

        process.exitCode = Number.isInteger(code) ? code : 1;
    }

    try {
        child = spawn(command, args, {
            cwd,
            env: {
                ...process.env,
                ...env
            },

            // Windows cần shell để chạy được npm.cmd, npx.cmd...
            shell: process.platform === "win32",

            windowsHide: true,

            stdio: [
                "ignore",
                "pipe",
                "pipe"
            ]
        });
    } catch (error) {
        writeOutput(
            process.stderr,
            Buffer.from(`[Supervisor] ${error.stack || error.message}\n`)
        );

        finish(1);
        return;
    }

    child.stdout.on("data", chunk => {
        writeOutput(process.stdout, chunk);
    });

    child.stderr.on("data", chunk => {
        writeOutput(process.stderr, chunk);
    });

    child.on("error", error => {
        writeOutput(
            process.stderr,
            Buffer.from(`[Supervisor] ${error.message}\n`)
        );
    });

    child.on("close", (code, signal) => {
        if (signal) {
            writeOutput(
                process.stderr,
                Buffer.from(`[Supervisor] Process exited by signal: ${signal}\n`)
            );
        }

        finish(code);
    });
}

try {
    main();
} catch (error) {
    process.stderr.write(`[Supervisor] ${error.stack || error.message}\n`);
    process.exitCode = 1;
}
