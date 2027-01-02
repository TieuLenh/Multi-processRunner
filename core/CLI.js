const {
    NODE_ENV,
} = require('../configs/config.js');

class CLI {
    static parse(argv) {

        if(NODE_ENV === 'development') console.log("ARGV:", argv);

        const options = {
            action: null,
            targets: [],
            lines: 20,
            follow: false,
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

            if (arg === "--follow" || arg === "-f") {
                if (seen.has("--follow")) {
                    throw new Error("Duplicate option: --follow");
                }

                seen.add("--follow");
                options.follow = true;

                if (options.follow && options.action !== "logs") {
                    throw new Error("--follow can only be used with --logs.");
                }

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

                while (
                    i + 1 < argv.length &&
                    !argv[i + 1].startsWith("-")
                ) {
                    options.targets.push(argv[++i]);
                }

                continue;
            }

            if (arg === "--lines" || arg === '-l') {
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

        if(NODE_ENV === 'development') console.log('OPTION:', options);

        if (options.help) {
            if (options.action || options.targets.length || seen.has("--lines") || options.follow) {
                throw new Error("--help cannot be combined with other options.");
            }

            return options;
        }

        if (!options.action) {
            throw new Error("Missing action. Use --help for instructions.");
        }

        if (options.action === "logs" && options.targets.length !== 1) {
            throw new Error("--logs requires exactly one process target.");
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

  node runner.js --logs projectName:instanceName [--lines N] [--follow]

Targets:
  (empty)                 All processes
  projectName             All processes in a project
  projectName:instance    One specific process
`);
    }
}

module.exports = CLI;
