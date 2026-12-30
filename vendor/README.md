# 内置依赖（vendor）

这些文件让工作台只通过 DSH 插件系统安装即可运行：

- 不需要目标电脑单独克隆 `rm_comm_validator`；
- 不需要 `pip install PyYAML pyserial`；
- 只需要系统有 `python3`（能运行标准库即可）。

## rm_comm_validator/

- 来源：`https://github.com/darkttsave/rm_comm_validator.git`，本机 checkout
  `/home/lzy/文档/deepseek-harness/default-workspace/repo`，提交
  `d0ce10c83f757a4947aa37580fe068d3d233033b`。
- 文件：`protocol.py`、`protocol_registry.py`、`decoder.py`、`validator.py`、
  `serial_framer.py`、`crc_algorithms.py`，以及 `protocols/*.yaml`。
- 快照未做修改。源仓库没有 LICENSE 文件；这些文件版权归源仓库作者。
- 更新：原仓库的解析模块或 `protocols/` 升级后不会自动同步；要更新内置快照需重新复制，
  或通过插件配置 `repoPath` / 环境变量 `RM_COMM_VALIDATOR_REPO` 指向外部 checkout。
- 快照中的 `protocols/dart_comm_t071.yaml` 来自当时 checkout 的未跟踪文件（当时已经被
  本机工作台加载），仍按原样收录。

## yaml/（PyYAML 6.0.1）

系统 `python3-yaml` 6.0.1 的纯 Python 源码副本，不包含 `_yaml` C 扩展，可在不同 Python
版本/平台上运行（速度略慢）。许可证见 `yaml/LICENSE`（MIT）。

## serial/（pyserial 3.5）

系统 `python3-serial` 3.5 的纯 Python 源码副本。许可证见 `serial/LICENSE`
（Python Software Foundation License）。

## 加载顺序

`python/adapter.py` 与 `python/serial_worker.py` 启动时把本目录放到 `sys.path` 前面；
`index.js` 默认把 `repoPath` 定位到 `vendor/rm_comm_validator`。
