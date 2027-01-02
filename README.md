# Process Configuration Documentation

## 1. Tổng quan

`process.config.json` là tệp cấu hình trung tâm của Process Manager, dùng để khai báo và quản lý nhiều Projects, mỗi Project có thể chứa nhiều Instances (processes).

Hệ thống hỗ trợ quản lý:
- Nhiều dự án độc lập (Multi-project).
- Nhiều tiến trình trong cùng một dự án (Multi-process).
- Các kiến trúc Microservices và Distributed Systems.
- Cấu hình đường dẫn thực thi, command và environment variables riêng cho từng instance.

## 2. Cấu trúc tổng quát

```json
{
    "version": "1.0.1",
    "projects": {
        "BE": {
            "name": "BE",
            "path": "D:/abc",
            "instances": {
                "gateway": {
                    "path": "./backend/gateway",
                    "cmd": ["npm.cmd", "run", "dev"],
                    "env": {
                        "SERVER_ID": "gateway",
                        "PORT": "3000"
                    },
                    "enabled": true
                }
            }
        }
    }
}
```

## 3. Bảng mô tả các thành phần

### 3.1. Cấu hình cấp hệ thống

| Thuộc tính | Kiểu dữ liệu | Bắt buộc | Mô tả |
|---|---|---|---|
| `version` | String | Có | Phiên bản cấu trúc configuration, phục vụ quản lý và nâng cấp schema. |
| `projects` | Object | Có | Danh sách các project được Process Manager quản lý. |

### 3.2. Cấu hình Project

Mỗi phần tử trong `projects` đại diện cho một dự án độc lập.

Ví dụ:

```json
"BE": {
    "name": "BE",
    "path": "D:/abc",
    "instances": {}
}
```

| Thuộc tính | Kiểu dữ liệu | Bắt buộc | Mô tả |
|---|---|---|---|
| `BE` | String (Object key) | Có | ID định danh duy nhất của project trong hệ thống. |
| `name` | String | Có | Tên hiển thị của project. |
| `path` | String | Có | Đường dẫn thư mục gốc của project. |
| `instances` | Object | Có | Danh sách các instance thuộc project. |

**Lưu ý:**

- `BE` là khóa định danh project, không phải tên thư mục.
- `name` có thể sử dụng để hiển thị hoặc nhận diện project.
- `path` có thể là đường dẫn tuyệt đối hoặc tương đối.
- Nếu `path` là tương đối, đường dẫn được tính từ vị trí của file `process.config.json`.

### 3.3. Cấu hình Instance

Mỗi instance đại diện cho một tiến trình độc lập trong project, ví dụ: API Gateway, Auth Service, User Service, Worker hoặc Message Consumer.

Ví dụ:

```json
"gateway": {
    "path": "./backend/gateway",
    "cmd": ["npm.cmd", "run", "dev"],
    "env": {
        "SERVER_ID": "gateway",
        "PORT": "3000"
    },
    "enabled": true
}
```

| Thuộc tính | Kiểu dữ liệu | Bắt buộc | Mô tả |
|---|---|---|---|
| `gateway` | String (Object key) | Có | ID định danh instance trong phạm vi project. |
| `path` | String | Có | Đường dẫn thư mục chứa ứng dụng cần thực thi. |
| `cmd` | Array[String] | Có | Command được sử dụng để khởi chạy tiến trình. |
| `env` | Object | Có | Tập hợp biến môi trường được thiết lập cho tiến trình. |
| `enabled` | Boolean | Không | Cho phép hoặc vô hiệu hóa instance. Mặc định là `true` nếu không khai báo. |

**Giải thích chi tiết:**

#### a. `path`

Xác định thư mục làm việc của instance.

Đường dẫn thực tế được xác định bằng:

```text
Final Path = Project Path + Instance Path
```

Ví dụ:

```json
{
    "path": "D:/abc",
    "instances": {
        "gateway": {
            "path": "./backend/gateway"
        }
    }
}
```

Kết quả:

```text
D:/abc/backend/gateway
```

#### b. `cmd`

Là mảng chứa command và các tham số thực thi.

| Cấu hình | Ý nghĩa |
|---|---|
| `["npm.cmd", "run", "dev"]` | Chạy npm script dev. |
| `["node", "server.js"]` | Chạy file server.js bằng Node.js. |
| `["python", "app.py"]` | Chạy ứng dụng Python. |
| `["python", "-m", "uvicorn", "main:app", "--reload"]` | Chạy FastAPI bằng Uvicorn. |
| `["java", "-jar", "app.jar"]` | Chạy ứng dụng Java. |

Mỗi phần tử trong mảng được truyền theo thứ tự vào chương trình thực thi.

#### c. `env`

Khai báo các biến môi trường dành riêng cho instance.

Ví dụ:

```json
"env": {
    "SERVER_ID": "gateway",
    "PORT": "3000",
    "NODE_ENV": "development"
}
```

| Biến | Ví dụ | Ý nghĩa |
|---|---|---|
| `SERVER_ID` | `gateway` | Định danh service. |
| `PORT` | `3000` | Cổng chạy ứng dụng. |
| `NODE_ENV` | `development` | Môi trường thực thi Node.js. |

Các biến môi trường được truyền vào tiến trình và kế thừa bởi các tiến trình con.

Các giá trị nên được khai báo dưới dạng String để đảm bảo tính nhất quán.

#### d. `enabled`

Điều khiển việc một instance có được phép khởi chạy hay không.

```json
{
    "enabled": false
}
```

- `true`: Cho phép khởi chạy.
- `false`: Bỏ qua khi thực hiện khởi chạy instance.
- Không khai báo: Mặc định được xem là `true`.

Thuộc tính này không tự động dừng một tiến trình đã chạy nếu bạn thay đổi từ `true` sang `false`.

## 4. Quan hệ giữa các thành phần

```text
process.config.json
│
├── version
│
└── projects
    │
    ├── BE
    │   ├── name
    │   ├── path
    │   │
    │   └── instances
    │       ├── gateway
    │       │   ├── path
    │       │   ├── cmd
    │       │   ├── env
    │       │   └── enabled
    │       │
    │       └── auth
    │           ├── path
    │           ├── cmd
    │           ├── env
    │           └── enabled
    │
    └── FE
        ├── name
        ├── path
        └── instances
            └── admin
                ├── path
                ├── cmd
                ├── env
                └── enabled
```

Quan hệ phân cấp:

- Một configuration có nhiều projects.
- Một project có nhiều instances.
- Mỗi instance có cấu hình thực thi độc lập.
- Các instance có thể hoạt động đồng thời và không phụ thuộc vào việc chúng thuộc cùng project hay khác project.

## 5. Ví dụ cấu hình thực tế

```json
{
    "version": "1.0.1",
    "projects": {
        "BE": {
            "name": "Backend",
            "path": "D:/Workspace/MySystem",
            "instances": {
                "gateway": {
                    "path": "./backend/gateway",
                    "cmd": ["npm.cmd", "run", "dev"],
                    "env": {
                        "SERVER_ID": "gateway",
                        "PORT": "3000"
                    },
                    "enabled": true
                },
                "auth": {
                    "path": "./backend/auth",
                    "cmd": ["npm.cmd", "run", "dev"],
                    "env": {
                        "SERVER_ID": "auth",
                        "PORT": "3001"
                    },
                    "enabled": true
                },
                "worker": {
                    "path": "./backend/worker",
                    "cmd": ["node", "worker.js"],
                    "env": {
                        "SERVER_ID": "worker",
                        "QUEUE_NAME": "orders"
                    },
                    "enabled": true
                }
            }
        },
        "FE": {
            "name": "Frontend",
            "path": "D:/Workspace/MySystem",
            "instances": {
                "admin": {
                    "path": "./frontend/admin",
                    "cmd": ["npm.cmd", "run", "dev"],
                    "env": {
                        "PORT": "5173"
                    },
                    "enabled": true
                }
            }
        }
    }
}
```

## 6. Nguyên tắc thiết kế

1. **Project Isolation:** Mỗi project có cấu hình và danh sách instance độc lập.
2. **Process Isolation:** Mỗi instance chạy trong một process riêng, có environment riêng.
3. **Path Resolution:** Đường dẫn instance được xác định dựa trên thư mục gốc của project.
4. **Configuration Separation:** Cấu hình khai báo trong `process.config.json` được tách biệt với trạng thái runtime.
5. **Extensibility:** Có thể mở rộng cấu hình instance với các thuộc tính như `dependsOn`, `healthCheck`, `restartPolicy`, `watch` mà không cần thay đổi cấu trúc phân cấp tổng thể.

## 7. Đưa vào package của NodeJS

- Phải đảm bảo có cấu hình bin trong package.json
```json
{
    "name": "multi-process-runner",
    "version": "2.3.4",
    ...
    "main": "index.js",
    "bin": {
        "{declared_name}": "./index.js"
    }
    ...
}
```
- Chú ý: declared_name bạn đặt sẽ dùng tương tự npm
- chạy lệnh: npm.cmd link 
- Muốn thay đổi declared_name:
```cmd
npm.cmd unlink -g multi-process-runner
npm.cmd link
```
## 8. Đối tượng sử dụng
- Với người chỉ chạy dự án: chỉ cần link và dùng
- Với người muốn cấu hình chuyên sâu: cần `npm install` để cài devDependency modules
    - dotenv: Bạn có thể tự cấu hình thêm trong .env ở thư mục gõ lệnh init
---

**File:** `process.config.json`  
**Configuration Version:** `2.3.4`  
**Purpose:** Multi-Project & Multi-Process Management for Microservices and Distributed Systems.
