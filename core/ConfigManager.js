
const fs = require("fs");
const path = require("path");

class ConfigManager {
    constructor(configPath = "../process.config.json") {
        this.configPath = path.resolve(__dirname, configPath);
    }

    // =================================
    // INIT
    // =================================

    init(projectName) {
        let config;

        if (fs.existsSync(this.configPath)) {
            config = this.load();
        } else {
            config = {
                version: "1.0.1",
                projects: {}
            };
        }

        // Chỉ khởi tạo file cấu hình
        if (!projectName) {
            if (!fs.existsSync(this.configPath)) {
                this.save(config);
                console.log("[INIT] Configuration created.");
            } else {
                console.log("[INIT] Configuration already exists.");
            }

            return config;
        }

        if (config.projects[projectName]) {
            console.log(`[INIT] Project "${projectName}" already exists.`);
            return config;
        }

        config.projects[projectName] = {
            name: projectName,
            path: "./",
            instances: {}
        };

        this.save(config);

        console.log(`[INIT] Project "${projectName}" created.`);

        return config;
    }

    // =================================
    // LOAD / SAVE
    // =================================

    load() {
        if (!fs.existsSync(this.configPath)) {
            throw new Error("Config not found. Use --init first.");
        }

        let config;

        try {
            config = JSON.parse(
                fs.readFileSync(this.configPath, "utf8")
            );
        } catch (error) {
            throw new Error(`Invalid JSON: ${error.message}`);
        }

        this.validate(config);

        return config;
    }

    save(config) {
        this.validate(config);

        fs.mkdirSync(path.dirname(this.configPath), {
            recursive: true
        });

        fs.writeFileSync(
            this.configPath,
            JSON.stringify(config, null, 4),
            "utf8"
        );
    }

    // =================================
    // VALIDATION
    // =================================

    validate(config) {
        if (!config || typeof config !== "object") {
            throw new Error("Invalid configuration");
        }

        if (typeof config.version !== "string") {
            throw new Error("Invalid config version");
        }

        if (
            !config.projects ||
            typeof config.projects !== "object" ||
            Array.isArray(config.projects)
        ) {
            throw new Error("projects must be an object");
        }

        for (const [projectId, project] of Object.entries(config.projects)) {
            if (!project || typeof project !== "object") {
                throw new Error(`Invalid project: ${projectId}`);
            }

            if (typeof project.path !== "string") {
                throw new Error(`Project "${projectId}" requires path`);
            }

            if (
                !project.instances ||
                typeof project.instances !== "object" ||
                Array.isArray(project.instances)
            ) {
                throw new Error(
                    `Project "${projectId}" requires instances object`
                );
            }

            for (const [instanceId, instance] of Object.entries(project.instances)) {
                if (!instance || typeof instance !== "object") {
                    throw new Error(`Invalid instance: ${instanceId}`);
                }

                if (typeof instance.path !== "string") {
                    throw new Error(
                        `Instance "${instanceId}" requires path`
                    );
                }

                if (
                    !Array.isArray(instance.cmd) ||
                    instance.cmd.length === 0 ||
                    instance.cmd.some(value => typeof value !== "string")
                ) {
                    throw new Error(
                        `Instance "${instanceId}" has invalid cmd`
                    );
                }

                if (
                    !instance.env ||
                    typeof instance.env !== "object" ||
                    Array.isArray(instance.env)
                ) {
                    throw new Error(
                        `Instance "${instanceId}" requires env object`
                    );
                }

                if (
                    instance.enabled !== undefined &&
                    typeof instance.enabled !== "boolean"
                ) {
                    throw new Error(
                        `Instance "${instanceId}" has invalid enabled value`
                    );
                }
            }
        }

        return true;
    }

    // =================================
    // PROJECT
    // =================================

    getProjects() {
        return this.load().projects;
    }

    getProject(projectName) {
        const projects = this.getProjects();
        const project = projects[projectName];

        if (!project) {
            throw new Error(`Project "${projectName}" not found`);
        }

        return project;
    }

    // =================================
    // INSTANCE
    // =================================

    getInstance(projectName, instanceName) {
        const project = this.getProject(projectName);
        const instance = project.instances[instanceName];

        if (!instance) {
            throw new Error(
                `Instance "${instanceName}" not found in "${projectName}"`
            );
        }

        return instance;
    }

    findInstances(instanceName) {
        const projects = this.getProjects();
        const matches = [];

        for (const [projectName, project] of Object.entries(projects)) {
            if (project.instances[instanceName]) {
                matches.push({
                    projectName,
                    instanceName,
                    project,
                    instance: project.instances[instanceName]
                });
            }
        }

        return matches;
    }
}

module.exports = ConfigManager;
