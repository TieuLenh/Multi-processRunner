
const instances = require("./config.js");
const ProcessManager = require("./core/ProcessManager.js");

const manager = new ProcessManager(instances);

// ==============================
// HELP
// ==============================

function printHelp() {
    console.log(`
========================================
           PROCESS MANAGER
========================================

USAGE:

  node runner.js [action] [options]

ACTIONS:

  --start [name]       Start instance (default: all)
  --stop [name]        Stop instance (default: all)
  --restart [name]     Restart instance (default: all)
  --status [name]      Show status (default: all)
  --logs <name>        Show instance logs
  --help               Show help

OPTIONS:

  --lines <number>     Number of log lines (default: 30)

EXAMPLES:

  node runner.js --start gateway
  node runner.js --start

  node runner.js --stop gateway
  node runner.js --stop

  node runner.js --restart auth
  node runner.js --restart

  node runner.js --status gateway
  node runner.js --status

  node runner.js --logs gateway
  node runner.js --logs gateway --lines 50

  node runner.js --help

========================================
`);
}

// ==============================
// ARGUMENT PARSER
// ==============================

function parseArgs(argv) {
    const options = {};

    const actions = [
        "--start",
        "--stop",
        "--restart",
        "--status",
        "--logs"
    ];

    const valueOptions = ["--lines"];

    for (let i = 0; i < argv.length; i++) {
        const key = argv[i];

        if (key === "--help") {
            options.help = true;
            continue;
        }

        if (!key.startsWith("--")) {
            throw new Error(`Unexpected argument: ${key}`);
        }

        if (![...actions, ...valueOptions].includes(key)) {
            throw new Error(`Unknown option: ${key}`);
        }

        if (options[key] !== undefined) {
            throw new Error(`Duplicate option: ${key}`);
        }

        const next = argv[i + 1];

        // Action options
        if (actions.includes(key)) {
            // Không có value hoặc value là option tiếp theo
            // thì mặc định chạy tất cả
            if (next === undefined || next.startsWith("--")) {
                options[key] = null;
            } else {
                options[key] = next;
                i++;
            }

            continue;
        }

        // Value options
        if (
            next === undefined ||
            next.startsWith("--")
        ) {
            throw new Error(`Missing value for ${key}`);
        }

        options[key] = next;
        i++;
    }

    return options;
}

// ==============================
// VALIDATION
// ==============================

function validateOptions(options) {
    if (options.help) return;

    const selectedActions = [
        "--start",
        "--stop",
        "--restart",
        "--status",
        "--logs"
    ].filter(key => options[key] !== undefined);

    if (selectedActions.length === 0) {
        throw new Error("Please specify an action");
    }

    if (selectedActions.length > 1) {
        throw new Error("Only one action is allowed at a time");
    }

    const action = selectedActions[0];
    const name = options[action];

    if (name !== null && !instances[name]) {
        throw new Error(`Instance "${name}" not found`);
    }

    if (action === "--logs" && name === null) {
        throw new Error("--logs requires an instance name");
    }

    if (options["--lines"] !== undefined) {
        const lines = Number(options["--lines"]);

        if (!Number.isInteger(lines) || lines <= 0) {
            throw new Error("--lines must be a positive integer");
        }

        if (action !== "--logs") {
            throw new Error("--lines only supports --logs");
        }
    }
}

// ==============================
// EXECUTOR
// ==============================

function execute(options) {
    const action = [
        "--start",
        "--stop",
        "--restart",
        "--status",
        "--logs"
    ].find(key => options[key] !== undefined);

    const name = options[action];

    const lines = Number(options["--lines"]) || 30;

    const all = name === null;

    switch (action) {

        case "--start":
            if (all) {
                console.table(manager.startAll());
            } else {
                manager.start(name);
            }
            break;

        case "--stop":
            if (all) {
                console.table(manager.stopAll());
            } else {
                manager.stop(name);
            }
            break;

        case "--restart":
            if (all) {
                for (const instanceName of Object.keys(instances)) {
                    manager.restart(instanceName);
                }
            } else {
                manager.restart(name);
            }
            break;

        case "--status":
            console.table(manager.status(all ? undefined : name));
            break;

        case "--logs":
            manager.logs(name, lines);
            break;
    }
}

// ==============================
// MAIN
// ==============================

function main() {
    try {
        const options = parseArgs(process.argv.slice(2));

        if (options.help) {
            printHelp();
            return;
        }

        validateOptions(options);
        execute(options);

    } catch (error) {
        console.error(`\n[ERROR] ${error.message}\n`);
        console.log("Use --help to see available commands.");

        process.exitCode = 1;
    }
}

main();
