
class CLI {
    constructor(argv) {
        this.argv = argv;

        this.actions = [
            "--start",
            "--stop",
            "--restart",
            "--status",
            "--logs"
        ];

        this.valueOptions = [
            "--init",
            "--project",
            "--lines"
        ];

        this.allowedOptions = [
            ...this.actions,
            ...this.valueOptions,
            "--help"
        ];
    }

    parse() {
        const options = {};

        for (let i = 0; i < this.argv.length; i++) {
            const key = this.argv[i];

            if (!key.startsWith("--")) {
                throw new Error(`Unexpected argument: ${key}`);
            }

            if (!this.allowedOptions.includes(key)) {
                throw new Error(`Unknown option: ${key}`);
            }

            if (options[key] !== undefined) {
                throw new Error(`Duplicate option: ${key}`);
            }

            if (key === "--help") {
                options.help = true;
                continue;
            }

            const next = this.argv[i + 1];

            // Action có giá trị tùy chọn
            if (this.actions.includes(key)) {
                if (!next || next.startsWith("--")) {
                    options[key] = null;
                } else {
                    options[key] = next;
                    i++;
                }

                continue;
            }

            // Init có thể không truyền tên project
            if (
                key === "--init" &&
                (!next || next.startsWith("--"))
            ) {
                options[key] = null;
                continue;
            }

            // Các option khác bắt buộc có value
            if (!next || next.startsWith("--")) {
                throw new Error(`Missing value for ${key}`);
            }

            options[key] = next;
            i++;
        }

        return options;
    }

    validate(options) {
        if (options.help) return;

        const isInit = options["--init"] !== undefined;

        const selectedActions = this.actions.filter(
            action => options[action] !== undefined
        );

        if (isInit) {
            if (
                selectedActions.length > 0 ||
                options["--project"] !== undefined ||
                options["--lines"] !== undefined
            ) {
                throw new Error(
                    "--init cannot be combined with other options"
                );
            }

            return;
        }

        if (selectedActions.length !== 1) {
            throw new Error(
                "Specify exactly one action: --start, --stop, --restart, --status or --logs"
            );
        }

        const action = selectedActions[0];
        const instanceName = options[action];

        if (
            action === "--logs" &&
            instanceName === null
        ) {
            throw new Error("--logs requires an instance name");
        }

        if (options["--lines"] !== undefined) {
            const lines = Number(options["--lines"]);

            if (
                !Number.isInteger(lines) ||
                lines < 1
            ) {
                throw new Error(
                    "--lines must be a positive integer"
                );
            }

            if (action !== "--logs") {
                throw new Error(
                    "--lines is only supported by --logs"
                );
            }
        }

        return true;
    }

    getAction(options) {
        return this.actions.find(
            action => options[action] !== undefined
        );
    }

    help() {
        console.log(`
==================================================
               PROCESS MANAGER
==================================================

INITIALIZE:

  node runner.js --init
  node runner.js --init BE

PROJECT:

  --project <name>

PROCESS ACTIONS:

  --start [instance]
  --stop [instance]
  --restart [instance]
  --status [instance]
  --logs <instance>

LOG OPTIONS:

  --lines <number>

HELP:

  --help

EXAMPLES:

  # Initialize configuration
  node runner.js --init

  # Create project
  node runner.js --init BE
  node runner.js --init FE

  # Start all projects
  node runner.js --start

  # Start one instance globally
  node runner.js --start gateway

  # Start all instances in BE
  node runner.js --project BE --start

  # Start a specific instance
  node runner.js --project BE --start gateway

  # Stop all processes
  node runner.js --stop

  # Stop all BE processes
  node runner.js --project BE --stop

  # Restart a specific instance
  node runner.js --project BE --restart gateway

  # Check all processes
  node runner.js --status

  # Check BE
  node runner.js --project BE --status

  # View logs
  node runner.js --project BE --logs gateway

  # View last 100 log lines
  node runner.js --project BE --logs gateway --lines 100

==================================================
`);
    }
}

module.exports = CLI;
