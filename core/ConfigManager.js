
const fs = require("node:fs");
const path = require("node:path");

class ConfigManager {
    constructor(configPath = path.resolve(process.cwd(), "process.config.json")) {
        this.configPath = path.resolve(configPath);
        this.configDir = path.dirname(this.configPath);
        this.config = null;
    }

    // Đọc file cấu hình
    load() {
        if (!fs.existsSync(this.configPath)) {
            throw new Error(`Config file not found: ${this.configPath}`);
        }

        try {
            const content = fs.readFileSync(this.configPath, "utf8");
            this.config = JSON.parse(content);
        } catch (error) {
            throw new Error(`Cannot read config: ${error.message}`);
        }

        this.validate();
        return this.config;
    }

    // Khởi tạo file config nếu chưa tồn tại
    init(version) {
        if (fs.existsSync(this.configPath)) {
            throw new Error("Config file already exists.");
        }

        fs.mkdirSync(this.configDir, { recursive: true });

        const initialConfig = {
            version: version ?? "hidden version",
            projects: {}
        };

        fs.writeFileSync(
            this.configPath,
            JSON.stringify(initialConfig, null, 4),
            "utf8"
        );

        this.config = initialConfig;
        return initialConfig;
    }

    // Thêm project mới
    addProject(projectName) {
        if (!this.config) this.load();

        if (this.config.projects[projectName]) {
            throw new Error(`Project "${projectName}" already exists.`);
        }

        this.config.projects[projectName] = {
            name: projectName,
            path: "./",
            cmd: [],
            env: {},
            instances: {}
        };

        this.save();
    }

    // Lưu config
    save() {
        fs.writeFileSync(
            this.configPath,
            JSON.stringify(this.config, null, 4),
            "utf8"
        );
    }

    // Kiểm tra cấu trúc config
    validate() {
        const config = this.config;

        if (!config || typeof config !== "object" || Array.isArray(config)) {
            throw new Error("Invalid config structure.");
        }

        if (!config.projects ||
            typeof config.projects !== "object" ||
            Array.isArray(config.projects)) {
            throw new Error("Config must contain a projects object.");
        }

        for (const [projectName, project] of Object.entries(config.projects)) {
            this.validateProject(projectName, project);
        }
    }

    validateProject(projectName, project) {
        if (!project || typeof project !== "object" || Array.isArray(project)) {
            throw new Error(`Invalid project: ${projectName}`);
        }

        if (typeof project.path !== "string" || !project.path.trim()) {
            throw new Error(`Project "${projectName}" requires a valid path.`);
        }

        // Có key instances => Multi-instance
        if (Object.hasOwn(project, "instances")) {
            if (!project.instances ||
                typeof project.instances !== "object" ||
                Array.isArray(project.instances)) {
                throw new Error(
                    `Project "${projectName}" has invalid instances.`
                );
            }

            for (const [instanceName, instance] of Object.entries(project.instances)) {
                this.validateProcess(
                    `${projectName}:${instanceName}`,
                    instance,
                    true
                );
            }

            return;
        }

        // Không có key instances => Monolith
        this.validateProcess(projectName, project, false);
    }

    validateProcess(processId, process, isInstance) {
        if (!process || typeof process !== "object" || Array.isArray(process)) {
            throw new Error(`Invalid process: ${processId}`);
        }

        if (isInstance &&
            (typeof process.path !== "string" || !process.path.trim())) {
            throw new Error(`Instance "${processId}" requires a valid path.`);
        }

        if (!Array.isArray(process.cmd) ||
            process.cmd.length === 0 ||
            process.cmd.some(item => typeof item !== "string" || !item.trim())) {
            throw new Error(`Process "${processId}" requires a valid cmd array.`);
        }

        if (process.env === undefined) {
            process.env = {};
        }

        if (!process.env ||
            typeof process.env !== "object" ||
            Array.isArray(process.env)) {
            throw new Error(`Process "${processId}" has invalid env.`);
        }

        for (const [key, value] of Object.entries(process.env)) {
            if (typeof value !== "string") {
                throw new Error(
                    `Environment variable "${key}" in "${processId}" must be a string.`
                );
            }
        }

        if (process.enabled !== undefined &&
            typeof process.enabled !== "boolean") {
            throw new Error(`Process "${processId}" has invalid enabled value.`);
        }

        if (process.hidden !== undefined &&
            typeof process.hidden !== "boolean") {
            throw new Error(`Process "${processId}" has invalid hidden value.`);
        }
    }

    // Chuẩn hóa tất cả project thành danh sách process
    getAllProcesses() {
        if (!this.config) this.load();

        const processes = [];

        for (const [projectName, project] of Object.entries(this.config.projects)) {
            const isMultiInstance = Object.hasOwn(project, "instances");

            if (!isMultiInstance) {
                processes.push({
                    id: `${projectName}:${projectName}`,
                    projectName,
                    instanceName: projectName,
                    type: "monolith",
                    path: path.resolve(this.configDir, project.path),
                    cmd: project.cmd,
                    env: project.env || {},
                    enabled: project.enabled !== false,
                    hidden: project.hidden !== false
                });

                continue;
            }

            for (const [instanceName, instance] of Object.entries(project.instances)) {
                processes.push({
                    id: `${projectName}:${instanceName}`,
                    projectName,
                    instanceName,
                    type: "instance",
                    path: path.resolve(
                        this.configDir,
                        project.path,
                        instance.path
                    ),
                    cmd: instance.cmd,
                    env: instance.env || {},
                    enabled: instance.enabled !== false,
                    hidden: instance.hidden !== false
                });
            }
        }

        return processes;
    }


    // Tìm process theo Process ID
    getProcess(processId) {
        const process = this.getAllProcesses()
            .find(item => item.id === processId);

        if (!process) {
            throw new Error(`Process "${processId}" not found.`);
        }

        return process;
    }

    // Tìm tất cả process thuộc project
    getProjectProcesses(projectName) {
        const processes = this.getAllProcesses()
            .filter(item => item.projectName === projectName);

        if (processes.length === 0 &&
            !this.config.projects[projectName]) {
            throw new Error(`Project "${projectName}" not found.`);
        }

        return processes;
    }
}

module.exports = ConfigManager;
