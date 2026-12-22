
const CLI = require("./core/CLI");
const ConfigManager = require("./core/ConfigManager");
const ProcessManager = require("./core/ProcessManager");

// =================================
// INITIALIZE
// =================================

const cli = new CLI(process.argv.slice(2));

const configManager = new ConfigManager();

// =================================
// HELPERS
// =================================

function printResults(results) {
    if (!Array.isArray(results)) {
        return;
    }

    console.table(results);
}

// =================================
// EXECUTOR
// =================================

function execute(options) {
    // Initialize
    if (options["--init"] !== undefined) {
        configManager.init(options["--init"]);
        return;
    }

    // Load configuration
    configManager.load();

    // Initialize process manager
    const manager = new ProcessManager(configManager);

    const projectName = options["--project"];

    const action = cli.getAction(options);

    const instanceName = options[action];

    const all = instanceName === null;

    const lines = Number(options["--lines"]) || 30;

    switch (action) {

        case "--start": {
            const result = manager.start(
                projectName,
                all ? undefined : instanceName
            );

            printResults(result);
            break;
        }

        case "--stop": {
            const result = manager.stop(
                projectName,
                all ? undefined : instanceName
            );

            printResults(result);
            break;
        }

        case "--restart": {
            const result = manager.restart(
                projectName,
                all ? undefined : instanceName
            );

            printResults(result);
            break;
        }

        case "--status": {
            const result = manager.status(
                projectName,
                all ? undefined : instanceName
            );

            printResults(result);
            break;
        }

        case "--logs": {
            manager.logs(
                projectName,
                instanceName,
                lines
            );

            break;
        }

        default:
            cli.help();
    }
}

// =================================
// MAIN
// =================================

function main() {
    try {
        const options = cli.parse();

        if (options.help) {
            cli.help();
            return;
        }

        cli.validate(options);

        execute(options);

    } catch (error) {
        console.error(`\n[ERROR] ${error.message}\n`);

        console.log("Use --help for available commands.");

        process.exitCode = 1;
    }
}

main();
