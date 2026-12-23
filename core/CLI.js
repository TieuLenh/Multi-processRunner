
class CLI {
    static parse(argv) {
        const options = {
            action: null,
            target: null,
            lines: 20,
            help: false
        };

        const actions = [
            "--init",
            "--start",
            "--stop",
            "--restart",
            "--status",
            "--version",
            "--logs"
        ];

        const seen = new Set();

        for (let i = 0; i < argv.length; i++) {
            const arg = argv[i];

            if (arg === "--help" || arg === "-h") {
                if (seen.has("--help")) {
                    throw new Error("Duplicate option: --help");
                }

                seen.add("--help");
                options.help = true;
                continue;
            }

            if (actions.includes(arg)) {
                if (seen.has(arg)) {
                    throw new Error(`Duplicate option: ${arg}`);
                }

                if (options.action) {
                    throw new Error("Only one action is allowed.");
                }

                seen.add(arg);
                options.action = arg.slice(2);

                const next = argv[i + 1];

                // --init, --start, --stop, --restart,
                // --status, --logs có thể nhận target
                if (next && !next.startsWith("--")) {
                    options.target = next;
                    i++;
                }

                continue;
            }

            if (arg === "--lines") {
                if (seen.has(arg)) {
                    throw new Error("Duplicate option: --lines");
                }

                seen.add(arg);

                const value = argv[++i];

                if (!value || !/^\d+$/.test(value)) {
                    throw new Error("--lines requires a positive integer.");
                }

                options.lines = Number(value);

                if (options.lines < 1) {
                    throw new Error("--lines must be greater than 0.");
                }

                continue;
            }

            throw new Error(`Unknown option or unexpected argument: ${arg}`);
        }

        if (options.help) {
            if (options.action || options.target || seen.has("--lines")) {
                throw new Error("--help cannot be combined with other options.");
            }

            return options;
        }

        if (!options.action) {
            throw new Error("Missing action. Use --help for instructions.");
        }

        if (options.action === "logs" && !options.target) {
            throw new Error("--logs requires a process target.");
        }

        if (options.action !== "logs" && seen.has("--lines")) {
            throw new Error("--lines can only be used with --logs.");
        }

        return options;
    }

    static showHelp() {
        console.log(`
Process Manager

Usage:
  node runner.js --init [projectName]

  node runner.js --start [target]
  node runner.js --stop [target]
  node runner.js --restart [target]
  node runner.js --status [target]

  node runner.js --logs projectName:instanceName [--lines N]

Targets:
  (empty)                 All processes
  projectName             All processes in a project
  projectName:instance    One specific process

Examples:
  node runner.js --init
  node runner.js --init BE

  node runner.js --start
  node runner.js --start BE
  node runner.js --start BE:BE
  node runner.js --start API:gateway

  node runner.js --stop API:gateway
  node runner.js --restart API
  node runner.js --status
  node runner.js --logs API:gateway --lines 50
`);
    }
}

module.exports = CLI;
