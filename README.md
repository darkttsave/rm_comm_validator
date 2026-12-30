# RM 通信协议工作台（DeepSeek Harness 插件）

在 DeepSeek Harness 的 Web / 桌面界面中使用
[`rm_comm_validator`](https://github.com/darkttsave/rm_comm_validator) 的**原始 Python 解析代码**
（插件内置只读运行时快照，也可配置指向外部 checkout）：

- **手动 HEX 解析**：粘贴 HEX → 结构化字段 + 校验结果；
- **实时串口接收**：枚举串口、常驻 Python 进程读取、`SerialFramer` 拆帧、
  `Decoder`/`Validator` 解析，帧列表实时显示，点击某帧查看字段与校验；
- **日志回放**：录制原始串口 RX 字节为 JSONL，历史日志重新选择协议解析、播放/逐帧查看。

内置的 `rm_comm_validator` 快照与外部 checkout 均保持只读（`protocol.py` / `decoder.py` /
`validator.py` / `serial_framer.py` 等直接 import），插件不发送任何串口指令，不自动连接设备，
不涉及 CAN/MQTT。

## 安装

插件是自包含的：内置 `rm_comm_validator` 的只读运行时快照（`vendor/rm_comm_validator/`）
和纯 Python 版 PyYAML / pyserial（`vendor/yaml/`、`vendor/serial/`）。目标电脑只需要：

- DSH（Web 或桌面端）和可用的 `python3`；
- 从 GitHub 安装（推荐），或使用本地插件目录。

**不需要**再克隆 `rm_comm_validator`，也**不需要** `pip install PyYAML pyserial`。

### 一键安装（GitHub）

插件直接发布在 GitHub 仓库根目录（仓库名沿用 `rm_comm_validator`）：

- **界面**：打开 **Plugins** → **Add plugin**，填入：

  ```text
  https://github.com/darkttsave/rm_comm_validator
  ```

- **命令行**（DSH 在 PATH 中）：

  ```bash
  dsh plugin --profile desktop add github:darkttsave/rm_comm_validator
  ```

  Web profile 把 `desktop` 换成 `web`。没有 `dsh` 命令时可用：

  ```bash
  npx -y @deepseek-ai/dsh@0.4.0-rc.2 plugin --profile desktop add github:darkttsave/rm_comm_validator
  ```

安装完成后刷新或重新打开 DSH（必要时重启），打开左侧 **RM 协议工作台**，点击“重新加载协议”。

### 本地目录安装（开发时）

把整个 `rm-comm-validator-workbench-v4/` 目录放在本机任意位置后：

- **界面**：打开 **Plugins** → **Add plugin**，选择该目录；
- **命令行**：

  ```bash
  dsh plugin --profile desktop add link:/absolute/path/rm-comm-validator-workbench-v4
  ```

插件系统只负责安装和启用插件包，不会帮你复制文件。

### 可选的仓库覆盖

默认使用内置快照 `vendor/rm_comm_validator/`。若要改用外部 `rm_comm_validator` checkout，
在 profile 的 `cordis.patch.yml` 中覆盖该行（`config` 会整体替换）：

```yaml
- id: rm-comm-validator
  name: '@local/rm-comm-validator-workbench-v4'
  config:
    repoPath: /absolute/path/to/rm_comm_validator
    pythonPath: python3
```

也可以设置环境变量 `RM_COMM_VALIDATOR_REPO=/absolute/path/to/rm_comm_validator`。
`pythonPath` 默认是 `python3`；如果目标机只有 `python` 命令（例如 Windows），在覆盖配置里
设置 `pythonPath: python`。本版本包名为 `@local/rm-comm-validator-workbench-v4`，目录为
`rm-comm-validator-workbench-v4/`。

## 使用

### 手动 HEX 解析

选协议/示例 → 粘贴 HEX（支持空格、换行、逗号、`0x` 前缀）→ **解析**（`Ctrl/Cmd+Enter`）。

### 实时串口接收

1. 选择串口协议；波特率默认取协议 YAML，可修改。
2. 选择枚举到的设备，或勾选“手动输入端口路径”（仍然必须显式点击连接）。
3. **连接** 后帧列表实时显示；点击任意一行查看字段/校验/原始 HEX。
4. **断开** 释放设备；连接期间协议/端口/波特率锁定。

**录制**（连接后可用）：点击 **开始录制** / **停止录制**。录制的是 `SerialFramer`
处理之前的**原始 RX 字节**，与协议是否解析成功无关；串口意外断开、插件卸载或进程退出时
录制会自动安全结束。界面显示录制状态、已写字节数/RX 块数、当前文件、日志目录和错误。

### 日志回放

1. 切到 **日志回放**，刷新/选择一条已录制日志（显示大小、录制时间、设备、录制协议、是否完整）。
2. 选择**回放协议**（默认录制时协议，可改成正确协议），点击 **用此协议重新解析**；
   即使录制时选错协议，也会基于原始 RX 字节重新拆帧/解析。
3. **播放/暂停/逐帧/重置**、0.5×–4× 速度；帧列表按接收顺序增长，点击行查看字段与校验。
4. **下载日志** 保存 JSONL 原文件。

回放每页按字节 offset 读取日志并携带 `SerialFramer` 缓冲状态，能正确还原跨 chunk 的分段帧；
界面最多显示最近 500 帧，单页最多处理 80 个 RX chunk，不会一次性加载整个大文件。

## 日志格式

- 专用目录：`$DSH_HOME/rm-comm-validator-logs`（默认 `~/.dsh/rm-comm-validator-logs`），
  可用环境变量 `RMCV_LOG_DIR` 覆盖（Host/worker/adapter 共用）。
- 文件名：`rmcv-YYYYMMDD-HHMMSS-<8位随机>.jsonl`；超过 `RMCV_LOG_MAX_BYTES`
  （默认 64 MiB）自动分卷为 `...-part002.jsonl`、`...-part003.jsonl`。
- 每个文件首行是会话头，其后逐行 RX chunk，最后一行是结束标记；
  全部为 UTF-8 JSONL，每行一个事件。

示例（格式版本 1）：

```json
{"type":"session","format":"rmcv-serial-log","version":1,"recorder":"0.1.0","sessionId":"20261105-214500-a1b2c3d4","part":1,"startedAt":"2026-11-05T21:45:00.123+08:00","startedAtMs":1793886300123,"port":"/dev/ttyUSB0","baudrate":115200,"bytesize":8,"parity":"none","stopbits":1,"protocolId":"dart_openmv_v1","protocolName":"Dart Openmv V1 Serial","messageName":"dart_visual_state","maxBytes":67108864}
{"type":"rx","seq":1,"ts":1793886300180,"hex":"FF010201000FFFF6"}
{"type":"rx","seq":2,"ts":1793886300190,"hex":"FF520102"}
{"type":"end","sessionId":"20261105-214500-a1b2c3d4","part":1,"stoppedAt":"2026-11-05T21:45:10.456+08:00","stoppedAtMs":1793886310456,"reason":"user","incomplete":false,"bytes":16,"chunks":2,"nextPart":false}
```

- `ts` 是读取到该 chunk 的软件时间（epoch 毫秒）；`seq` 是 RX 接收顺序。
- **一个 rx chunk 不等于一帧**；帧是回放时由 `SerialFramer` 从连续 chunk 中推导出来的。
- `end.reason` 取值：`user`、`closed`、`serial_disconnected`、`shutdown`、`part_complete`、
  `queue_full`、`write_error` 等；`incomplete: true` 表示该日志可能不完整。
- 未实现“丢弃噪声字节数”统计：`serial_framer.py` 不暴露该计数，界面只展示 RX 字节/块、
  提取帧、校验通过/失败和未成帧残留字节。

## 目录

| 路径 | 内容 |
| --- | --- |
| `index.js` | Host：手动解析、串口命令/SSE、日志列表/回放/下载路由与生命周期 |
| `bridge.js` | 一次性 Python 适配进程的 HTTP 桥 |
| `worker.js` / `serial_host.js` | 常驻串口 worker 的 Node 管理、命令与 SSE |
| `log_host.js` | 日志列表/回放代理与受限文件下载 |
| `python/adapter.py` | 手动解析与日志动作的一次性进程入口（协议目录合并） |
| `python/protocol_sources.py` | 运行时仓库（内置/外部）+ 插件 overlay 协议目录合并与查找 |
| `protocols/awakening_*.yaml` | AWAKENING（武科大）RX 协议定义 overlay |
| `python/serial_worker.py` | 常驻读取线程 + 录制接入 |
| `python/recording.py` | 有界队列 JSONL 录制器（分卷、错误、结束标记） |
| `python/log_tools.py` | 日志枚举、分页回放（携带 framer 状态） |
| `client.js` | Client：三种模式、录制控件、日志回放面板 |
| `vendor/rm_comm_validator/` | 内置只读 `rm_comm_validator` 运行时快照（解析模块 + protocols） |
| `vendor/yaml/`、`vendor/serial/` | 内置纯 Python PyYAML / pyserial |
| `vendor/README.md` | 内置依赖的来源、版本与许可证说明 |

## 数据流

```
实时帧:  pyserial read → 原始 RX chunk ─┬→ Recorder 队列 → JSONL 文件
                                       └→ SerialFramer → Decoder/Validator → SSE → UI
回放:    JSONL rx 行 → SerialFramer(按页恢复 buffer) → Decoder/Validator → 帧页 → UI
录制控制: POST /api/serial (record_start/record_stop)
日志:    POST /api/log (list/replay) · GET /api/log/download?name=...
```

## 测试

> 以下测试位于开发工作区，不随 GitHub 上的插件仓库发布；插件仓库只包含运行时文件与内置依赖。

```bash
python3 -m pytest -q tests/test_adapter.py tests/test_bundle_manifest.py tests/test_serial_worker.py tests/test_logging.py tests/test_awakening_protocol.py tests/test_self_contained.py
node --test tests/bridge.test.mjs tests/serial_host.test.mjs tests/log_host.test.mjs
python3 tests/serial_simulator.py --protocol tongji --rate 20 --count 0 --path-file /tmp/rmcv-sim
```

- `test_logging.py`：PTY 下真实录制、原始 chunk 早于拆帧、错误协议录制后正确协议回放、
  分段/多帧/噪声、断开/退出安全结束、分卷、目录错误、队列满、写失败、分页状态与路径安全。
- `serial_host.test.mjs`：worker 生命周期、命令/SSE、真实 worker+PTY 端到端。
- `log_host.test.mjs`：日志列表/回放/下载、文件名与路径限制、信任栅栏、真实 adapter 端到端。
- `test_awakening_protocol.py`：AWAKENING 协议结构偏移/长度、解析、枚举、分段接收与录制回放。
- `test_self_contained.py`：只带插件目录、禁用 site-packages 时，内置 `rm_comm_validator` 快照、
  PyYAML 与 pyserial 仍可完成协议目录、解析与串口 worker 启动。

## AWAKENING（武汉科技大学）自瞄协议 overlay

除内置 `rm_comm_validator` 快照自带协议外，本插件在自身 `protocols/` 目录提供 AWAKENING
（源码参考 `/home/lzy/opensource/rm_AWAKENING/`，仅用于溯源，目标机不需要该仓库）的只读 RX
协议定义，原仓库保持不修改。
Python 侧 `python/protocol_sources.py` 会把仓库协议与插件 overlay 协议合并；
Repo 协议 ID 优先，overlay 同名文件会被忽略。可用环境变量 `RMCV_PROTOCOL_DIRS`
覆盖 overlay 目录（`path1:path2`）。

来源均为 `src/tasks/base/packet_typedef_receive.hpp` 的 packed struct（x86 小端）：

| 协议 ID | 显示名 | 首字节 (同步字节) | 帧长 | 说明 |
| --- | --- | --- | --- | --- |
| `awakening_rx_robot_data` | AWAKENING 自瞄 RX RobotData (0x02) | `02` | 59 B | 云台/机器人状态（yaw/pitch/roll、速度、弹速、颜色、弹数等） |
| `awakening_rx_sentry_joint_state` | AWAKENING 哨兵 RX JointState (0x04) | `04` | 6 B | 哨兵大云台角、turtle 状态 |
| `awakening_rx_sentry_referee` | AWAKENING 哨兵 RX Referee (0x05) | `05` | 46 B | 裁判/多机位置状态 |
| `awakening_rx_hero_mode` | AWAKENING 英雄 RX HeroMode (0x07) | `07` | 2 B | 英雄模式（0 auto_aim / 1 blind） |

关键事实与限制（均来自源码，未臆造）：

- 源串口配置为 **115200 8N1**（`config/leg.yaml` 等；`SerialDriver` 默认 parity none、stopbits one）。
- 源协议**没有帧头、长度字段或 CRC/校验和**；`Receive*::create()` 只检查
  `data.size() == sizeof(struct)` 且 `data[0] == ID`，并且每个读取 chunk 必须恰好是一个包。
  工作台为兼容字节流，使用首字节（cmd_ID）作为 `SerialFramer` 的同步字节、`frame_length`
  为 packed 结构大小；**无校验意味着帧内损坏无法检测**，数据流中出现 accidental `0x02`
  时也可能误同步（协议本身无更可靠的定界信息）。解析结果只做源码中明确给出的枚举检查
  （如 detect_color 0/1、mode 0/1、姿态 1/2/3），不会报告 CRC 结果。
- 协议只定义了 **RX**（电控→视觉）方向；未把发送包（`packet_typedef_send.hpp` 的
  0x01/0x02/0x03/0x04/0x05）放进工作台（工作台保持只读、不发送）。手动 HEX 可用来解析
  从其他来源抓到的 RX 包。
- 同一 AWAKENING 串口上可能交织多种 RX ID（0x02/0x04/0x05/0x07）；当前工作台一次
  只按一个固定长度协议拆帧，其他 ID 会被当成噪声。要同时解析多种 RX 包需要后续增加
  按 ID 分发的多消息协议类型。
- `adapter.py` 的 SAMPLES 为按源码结构构造的测试向量（明确标注非实机采集），不是实测数据。
- 使用方式：在「手动 HEX 解析」或「实时串口接收」的协议下拉中选择
  `AWAKENING ...`；串口模式的默认波特率自动为 115200。若已打开页面，点
  “重新加载协议”或刷新页面后协议列表会更新。修改 overlay 后需重启串口 worker
  （断开再连接；或重新打开页面/重启插件）。

## 已知限制

- 常驻进程一次只维护一个串口连接；录制绑定当前连接，断开即安全停止。
- 录制队列有界（默认 4096 chunk）；写盘跟不上或磁盘满/无权限时停止录制并报错，
  日志标记 `incomplete: true`，不会静默丢数据。
- 分卷默认 64 MiB；分卷文件按文件名排序可分别下载/回放，尚未合并为逻辑会话。
- 回放播放节拍固定为 160 ms/速度（不按原始 `ts` 间隔），时间戳仍按录制值展示。
- 日志没有删除/重命名接口；下载仅限日志目录内的 `.jsonl` 文件。
- 页面关闭不会自动断开串口（避免非用户操作改变设备状态）；插件卸载/进程退出时释放。
- 未做真实硬件验证；使用 PTY + 仓库测试帧/模拟器验证。
- 不发送串口指令、不连接 CAN/MQTT、不修改协议定义。
