#!/usr/bin/env node
const CLI = require("./core/CLI");
const ConfigManager = require("./core/ConfigManager");
const StateManager = require("./core/StateManager");
const ProcessManager = require("./core/ProcessManager");
const APP_VERSION = 'v2.3.4';

function printResults(results, tableName) {
    if (!Array.isArray(results)) {
        console.log(results);
        return;
    }
    console.log(`--- ${typeof tableName === 'string' ? tableName.toUpperCase() + ' ' : ' '}TABLE ---`);
    console.table(results);
    console.log();
}

function main() {
    process.removeAllListeners("warning"); // Ẩn warning của NodeJS - hide warning of NodeJS
    try {
        const options = CLI.parse(process.argv.slice(2));

        if (options.help) {
            CLI.showHelp();
            return;
        }

        if(options.action == 'version'){
            console.log('version:', APP_VERSION);
            return;
        }

        const configManager = new ConfigManager();

        // Init config hoặc thêm project
        if (options.action === "init") {
            if (!require("node:fs").existsSync(configManager.configPath)) {
                configManager.init(APP_VERSION);
            }

            if (options.targets?.length > 0) {
                options.targets.forEach(target => {
                    configManager.addProject(target);
                    console.log(`Project "${target}" initialized.`);
                });
            } else {
                console.log("Process config initialized.");
            }

            return;
        }

        configManager.load();

        const stateManager = new StateManager();
        const manager = new ProcessManager(
            configManager,
            stateManager
        );

        let result;

        switch (options.action) {
            case "start":
                result = manager.start(options.targets);
                break;

            case "stop":
                result = manager.stop(options.targets);
                break;

            case "restart":
                result = manager.restart(options.targets);
                break;

            case "status":
                result = manager.status(options.targets);
                break;    

            case "logs":
                if (options.follow) {
                    manager.followLogs(
                        options.targets,
                        options.lines
                    );
                } else {
                    result = manager.logs(
                        options.targets,
                        options.lines
                    );
                    console.log(result.content);
                }
                return;

            default:
                throw new Error(`Unsupported action: ${options.action}`);
        }

        printResults(result, options.action);
    } catch (error) {
        console.error(`[ERROR] ${error.message}`);
        process.exitCode = 1;
    }
}

main();
