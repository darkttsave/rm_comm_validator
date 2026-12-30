/**
 * Client half of the RM communication protocol workbench.
 *
 * Registers a full main-column panel plus its sidebar launcher. All protocol
 * parsing happens in the Host half (Python adapter around the rm_comm_validator
 * checkout); this file only renders requests and their JSON results.
 */

window.__ModuleLoader__.load({
  id: '@local/rm-comm-validator-workbench-v4',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const PANEL_ID = 'rm-comm-validator'
    const NS = 'rm-comm-validator'
    const API = '/rm-comm-validator/api/run'
    const SERIAL_API = '/rm-comm-validator/api/serial'
    const SERIAL_STREAM = '/rm-comm-validator/api/serial/stream'
    const LOG_API = '/rm-comm-validator/api/log'
    const LOG_DOWNLOAD = '/rm-comm-validator/api/log/download'
    const MAX_SERIAL_FRAMES = 200
    const MAX_REPLAY_FRAMES = 500
    const MAX_REPLAY_BUFFER = 800

    // ------------------------------------------------------------------
    // Copy
    // ------------------------------------------------------------------

    const zh = {
      'preview.play': '点击播放或逐帧查看日志。',
      'preview.info': '解析环境',
      'preview.source': '示例来源与预期结果',
      'preview.invalid': '请先修正 HEX 输入。',
      'preview.tip': '点选字节查看位值，点击「解析」查看字段与校验结果。',
      'preview.limit': '仅预览前 64 字节',
      'preview.offset': '字节偏移量（十六进制）',
      'preview.bytes': '字节预览',
      'preview.header': '协议帧头',
      'preview.target': '协议帧长',
      'preview.length': '当前长度',
      'nav.label': 'RM 协议工作台',
      'title': 'RM 通信协议解析工作台',
      'subtitle': '粘贴下位机 HEX 帧，交给 rm_comm_validator 的真实 Python 解析代码，按协议定义解码字段并运行校验。',
      'header.adapter': '适配器',
      'header.repo': '仓库',
      'header.clean': '工作区干净',
      'header.dirty': '工作区有改动',
      'header.reload': '重新加载协议',
      'catalog.loading': '正在加载协议目录…',
      'catalog.error': '加载协议目录失败',
      'catalog.retry': '重试',
      'input.title': '数据输入',
      'input.protocol': '协议',
      'input.transport': '传输',
      'input.transport.serial': 'Serial 定长帧',
      'input.transport.socketcan': 'CAN 帧',
      'input.canId': 'CAN ID',
      'input.canId.placeholder': '如 0x110',
      'input.canId.known': '已知 ID',
      'input.canId.error': 'CAN ID 应为十六进制，例如 0x110。',
      'input.message': '串口消息',
      'input.hex': 'HEX 数据',
      'input.hex.placeholder': '例如：FF 01 02 01 00 0F FF F6（支持空格、换行、逗号或 0x 前缀）',
      'input.bytes': '{count} 字节',
      'input.sample': '示例数据',
      'input.sample.placeholder': '选择一条仓库测试数据…',
      'input.sample.expected': '预期结果：{status}',
      'input.sample.source': '来源：{source}',
      'input.parse': '解析',
      'input.parsing': '解析中…',
      'input.clear': '清空',
      'input.keyHint': 'Ctrl / Cmd + Enter 直接解析',
      'input.engineNote': '解析在 Harness 主进程调用的 Python 中执行；协议逻辑来自仓库 protocol.py / decoder.py / validator.py。',
      'hex.error.empty': '请输入 HEX 数据。',
      'hex.error.odd': '十六进制位数必须为偶数（当前 {digits} 位）。',
      'hex.error.illegal': '第 {position} 个字符 “{char}” 不是合法的十六进制字符。',
      'result.title': '解析结果',
      'result.idle': '输入 HEX 或选择示例，即可预览字节。',
      'result.busy': '正在解析…',
      'status.ok': '解析成功，全部校验通过',
      'status.validation_error': '字段校验失败',
      'status.crc_error': '校验和错误',
      'status.incomplete': '数据不完整',
      'status.no_frame': '未找到协议帧',
      'status.format_error': '输入格式错误',
      'status.unknown_message': '未知命令字 / CAN ID',
      'status.unknown_protocol': '未知协议',
      'status.unsupported': '当前协议不支持该输入',
      'status.repo_unavailable': '无法访问协议仓库',
      'status.bad_request': '请求参数错误',
      'status.bridge_error': '解析桥接失败',
      'error.title': '错误信息',
      'error.detail': '详情',
      'error.hint.format': '请检查是否混入了非十六进制字符，或单个字节少写了一位。',
      'error.hint.incomplete': '继续粘贴剩余字节，或缩短到完整帧后再解析。',
      'error.hint.no_frame': '当前协议要求固定帧头；请确认没有把其他报文、就绪横幅或噪声混入。',
      'error.hint.crc': '帧结构被识别，但校验和与协议定义不一致；检查发送端 CRC 计算范围或数据是否损坏。',
      'error.hint.unknown': '该 ID / 消息名不在协议 YAML 中；检查协议选择或下位机固件版本。',
      'error.hint.repo': '检查插件配置中的 repoPath 是否指向 rm_comm_validator 仓库，以及 Python 是否安装了 PyYAML。',
      'error.hint.bridge': '检查 Harness Host 日志中 [rm-comm-validator] 的输出，以及 python3 是否可用。',
      'error.hint.generic': '请查看下方错误详情与协议元数据。',
      'section.raw': '原始 HEX 帧',
      'section.fields': '结构化字段',
      'section.checks': '校验结果',
      'section.protocol': '协议与引擎信息',
      'raw.input': '输入数据',
      'raw.frame': '识别出的帧',
      'raw.length': '帧长',
      'raw.leading': '帧头前丢弃 {count} 字节',
      'raw.trailing': '帧后剩余 {count} 字节',
      'raw.multi': '检测到 {count} 帧，仅解析第 1 帧',
      'fields.name': '字段',
      'fields.offset': '偏移',
      'fields.type': '类型',
      'fields.rawBytes': '原始字节',
      'fields.value': '解析值',
      'fields.enum': '枚举',
      'checks.name': '检查项',
      'checks.result': '结果',
      'checks.category': '分类',
      'checks.message': '说明',
      'checks.pass': '通过',
      'checks.fail': '失败',
      'checks.empty': '没有可展示的校验项（解析未进入校验阶段）。',
      'cat.frame': '帧结构',
      'cat.enum': '枚举',
      'cat.crc': '校验和',
      'cat.range': '取值范围',
      'cat.numeric': '数值约束',
      'cat.semantic': '语义约束',
      'cat.other': '其他',
      'proto.file': '协议文件',
      'proto.message': '消息',
      'proto.description': '说明',
      'proto.expectedLength': '帧长',
      'proto.expectedDlc': 'DLC',
      'proto.header': '帧头',
      'proto.baudrate': '波特率',
      'proto.engine': '解析引擎',
      'proto.reused': '复用的仓库文件',
      'proto.repoPath': '仓库路径',
      'proto.commit': '仓库提交',
      'proto.python': 'Python',
      'proto.adapter': '适配器版本',
      'proto.sources': '数据来源',
      'record.title': '录制',
      'record.start': '开始录制',
      'record.stop': '停止录制',
      'record.starting': '开始中…',
      'record.stopping': '停止中…',
      'record.state.idle': '未录制',
      'record.state.active': '录制中',
      'record.state.stopped': '已停止',
      'record.state.error': '录制错误',
      'record.bytesLabel': '已记录',
      'record.bytesShort': '{bytes} 字节',
      'record.bytes': '{bytes} 字节（{chunks} 个 RX 块）',
      'record.file': '当前文件',
      'record.dir': '日志目录',
      'record.part': '第 {part} 卷',
      'record.requiresConnection': '连接串口后才能开始录制。',
      'record.errorHint': '录制已停止；未写入部分可能不完整，请检查磁盘空间与目录权限。',
      'record.note': '保存分帧前的原始 RX 字节，包含解析失败的数据。',
      'tabs.replay': '日志回放',
      'replay.title': '日志回放',
      'replay.files': '已录制日志',
      'replay.refresh': '刷新日志',
      'replay.empty': '还没有日志文件；先在「实时串口接收」里录制。',
      'replay.select': '选择一条日志…',
      'replay.protocol': '回放协议',
      'replay.reparse': '用此协议重新解析',
      'replay.play': '播放',
      'replay.pause': '暂停',
      'replay.step': '逐帧',
      'replay.reset': '重置',
      'replay.speed': '速度',
      'replay.speedX': '{speed}×',
      'replay.stats': '回放统计',
      'replay.stats.bytes': 'RX 字节',
      'replay.stats.chunks': 'RX 块',
      'replay.stats.frames': '提取帧',
      'replay.stats.passed': '校验通过',
      'replay.stats.failed': '校验失败',
      'replay.stats.residual': '未成帧残留',
      'replay.progress': '已显示 {shown} 帧 · 已处理 {chunks} 块',
      'replay.done': '已到日志末尾',
      'replay.buffering': '正在读取…',
      'replay.error': '回放错误',
      'replay.detail': '选中帧详情',
      'replay.detailEmpty': '点击帧列表中的一行，查看字段与校验结果。',
      'replay.complete': '完整',
      'replay.incomplete': '不完整',
      'replay.size': '大小',
      'replay.recordedAt': '录制时间',
      'replay.device': '设备',
      'replay.recordedProtocol': '录制协议',
      'replay.download': '下载日志',
      'replay.bufferLimit': '界面最多保留最近 {max} 帧',
      'replay.noProtocol': '没有可用的串口协议',
      'replay.loading': '加载中…',
      'replay.frames': '回放帧',
      'replay.selectProtocolHint': '录制时协议可能不对；可换正确协议后重新解析。',
      'replay.logDir': '日志目录',
      'replay.readError': '读取日志失败',
      'replay.needFile': '请先选择一条日志。',
      'replay.fileInfo': '日志信息',
      'nothing': '—',
      'tabs.manual': '手动 HEX 解析',
      'tabs.serial': '实时串口接收',
      'tabs.serial.unavailable': '无串口协议',
      'serial.connection': '串口连接',
      'serial.protocol': '协议',
      'serial.baud': '波特率',
      'serial.baud.default': '协议默认值 {baud}',
      'serial.baud.manual': '协议 YAML 未定义波特率，请手动填写。',
      'serial.baud.invalid': '波特率必须是 1–4000000 之间的整数。',
      'serial.device': '串口设备',
      'serial.device.placeholder': '选择串口设备…',
      'serial.device.detail': '描述：{description}',
      'serial.device.hwid': 'HWID：{hwid}',
      'serial.device.none': '没有枚举到串口设备；可勾选“手动输入端口路径”。',
      'serial.refresh': '刷新设备',
      'serial.refreshing': '枚举中…',
      'serial.manual': '手动输入端口路径',
      'serial.manual.placeholder': '/dev/ttyUSB0 或 /tmp/rmcv_validator',
      'serial.manual.hint': '只有勾选并点击“连接”后才会打开该路径，不会自动连接。',
      'serial.connect': '连接',
      'serial.connecting': '连接中…',
      'serial.disconnect': '断开',
      'serial.disconnecting': '断开中…',
      'serial.state.label': '连接状态',
      'serial.state.disconnected': '未连接',
      'serial.state.connected': '已连接',
      'serial.state.connecting': '连接中',
      'serial.state.error': '连接失败',
      'serial.frames.title': '接收帧',
      'serial.frames.count': '界面缓存 {count}/{max} 帧',
      'serial.frames.total': '累计接收 {total} 帧',
      'serial.frames.clear': '清空列表',
      'serial.frames.empty': '尚未收到数据。连接串口后，帧会实时出现在这里。',
      'serial.col.time': '时间',
      'serial.col.message': '消息',
      'serial.col.status': '校验状态',
      'serial.col.length': '帧长',
      'serial.col.failed': '失败项',
      'serial.col.hex': '原始 HEX',
      'serial.detail.title': '选中帧详情',
      'serial.detail.empty': '点击上方任意一行查看现有结构化字段解析结果。',
      'serial.stats': '接收统计',
      'serial.stats.bytes': '字节',
      'serial.stats.frames': '帧',
      'serial.stats.errors': '错误',
      'serial.worker': '常驻工作进程',
      'serial.worker.python': 'Python',
      'serial.worker.pyserial': 'pyserial',
      'serial.worker.commit': '仓库提交',
      'serial.stream.open': '事件流就绪',
      'serial.stream.connecting': '事件流连接中…',
      'serial.stream.lost': '事件流断开，正在重连…',
      'serial.error.title': '串口错误',
      'serial.error.hint.port_not_found': '设备路径不存在或已被拔出；刷新设备列表后重试。',
      'serial.error.hint.permission_denied': '当前用户没有串口访问权限（检查 dialout 组或 udev 规则）。',
      'serial.error.hint.port_busy': '设备已被其他程序占用（或另一个工作台连接）；关闭占用进程后重试。',
      'serial.error.hint.serial_open_failed': '打开串口失败，请查看错误详情。',
      'serial.error.hint.serial_disconnected': '串口读取失败，设备可能已拔出或断电；请重新连接。',
      'serial.error.hint.already_open': '已有串口连接，请先断开。',
      'serial.error.hint.worker': '常驻 Python 工作进程不可用；下一次操作会尝试重启它。',
      'serial.error.hint.generic': '查看错误详情与连接配置。',
      'serial.notice.noAutoConnect': '仅在点击「连接」后打开串口。',
      'serial.notice.readOnly': '串口只读，不发送指令。',
      'serial.notice.locked': '连接期间不能修改协议、端口或波特率，请先断开。',
      'serial.notice.capped': '界面只保留最近 {max} 帧，避免长期运行占用内存。',
      'serial.notice.dropped': '实时通道拥塞，已丢弃 {count} 帧（串口读取未被阻塞）。',
      'serial.error.noPort': '请先选择一个串口设备或手动输入端口路径。',
    }

    const en = {
      'preview.play': 'Play the log or step through frames.',
      'preview.info': 'Parser info',
      'preview.source': 'Sample details',
      'preview.invalid': 'Correct the HEX input first.',
      'preview.tip': 'Select a byte to inspect bits. Parse for fields and checks.',
      'preview.limit': 'First 64 bytes',
      'preview.offset': 'Offset · HEX',
      'preview.bytes': 'Byte preview',
      'preview.header': 'Header',
      'preview.target': 'Expected',
      'preview.length': 'Input',
      'nav.label': 'RM Protocol Workbench',
      'title': 'RM Communication Protocol Workbench',
      'subtitle': 'Paste a lower-computer HEX frame, let the real rm_comm_validator Python code decode it with the selected protocol YAML, and run its validators.',
      'header.adapter': 'Adapter',
      'header.repo': 'Repo',
      'header.clean': 'working tree clean',
      'header.dirty': 'working tree modified',
      'header.reload': 'Reload protocols',
      'catalog.loading': 'Loading protocol catalog…',
      'catalog.error': 'Could not load the protocol catalog',
      'catalog.retry': 'Retry',
      'input.title': 'Input',
      'input.protocol': 'Protocol',
      'input.transport': 'Transport',
      'input.transport.serial': 'Serial fixed frame',
      'input.transport.socketcan': 'CAN frame',
      'input.canId': 'CAN ID',
      'input.canId.placeholder': 'e.g. 0x110',
      'input.canId.known': 'Known IDs',
      'input.canId.error': 'CAN ID must be hexadecimal, e.g. 0x110.',
      'input.message': 'Serial message',
      'input.hex': 'HEX data',
      'input.hex.placeholder': 'e.g. FF 01 02 01 00 0F FF F6 (spaces, newlines, commas and 0x prefixes are accepted)',
      'input.bytes': '{count} bytes',
      'input.sample': 'Sample data',
      'input.sample.placeholder': 'Pick a sample from the repository tests…',
      'input.sample.expected': 'Expected: {status}',
      'input.sample.source': 'Source: {source}',
      'input.parse': 'Parse',
      'input.parsing': 'Parsing…',
      'input.clear': 'Clear',
      'input.keyHint': 'Ctrl / Cmd + Enter parses immediately',
      'input.engineNote': 'Parsing runs in Python spawned by the Harness Host process; the protocol logic is the repo’s protocol.py / decoder.py / validator.py.',
      'hex.error.empty': 'Enter some HEX data.',
      'hex.error.odd': 'A HEX byte needs two digits (currently {digits} digits).',
      'hex.error.illegal': 'Character “{char}” at position {position} is not a valid HEX digit.',
      'result.title': 'Result',
      'result.idle': 'Paste HEX and press Parse, or load one of the samples first.',
      'result.busy': 'Parsing…',
      'status.ok': 'Parsed successfully; all checks passed',
      'status.validation_error': 'Field validation failed',
      'status.crc_error': 'Checksum error',
      'status.incomplete': 'Incomplete data',
      'status.no_frame': 'No protocol frame found',
      'status.format_error': 'Invalid HEX input',
      'status.unknown_message': 'Unknown command / CAN ID',
      'status.unknown_protocol': 'Unknown protocol',
      'status.unsupported': 'Unsupported input for this protocol',
      'status.repo_unavailable': 'Protocol repository unavailable',
      'status.bad_request': 'Bad request',
      'status.bridge_error': 'Parse bridge failed',
      'error.title': 'Error',
      'error.detail': 'Detail',
      'error.hint.format': 'Check for a non-HEX character or a byte written with a single digit.',
      'error.hint.incomplete': 'Paste the remaining bytes, or reduce the input to a complete frame.',
      'error.hint.no_frame': 'This protocol requires a fixed frame header; make sure no other message, ready banner or noise is mixed in.',
      'error.hint.crc': 'The frame was recognized but its checksum disagrees with the protocol definition; check the sender’s CRC range or data corruption.',
      'error.hint.unknown': 'That ID / message name is not declared in the protocol YAML; check the selected protocol or firmware version.',
      'error.hint.repo': 'Check that repoPath in the bundle config points at the rm_comm_validator checkout and that Python has PyYAML installed.',
      'error.hint.bridge': 'Check the Harness Host log for [rm-comm-validator] output and that python3 is on PATH.',
      'error.hint.generic': 'See the error detail and protocol metadata below.',
      'section.raw': 'Raw HEX frame',
      'section.fields': 'Structured fields',
      'section.checks': 'Validation checks',
      'section.protocol': 'Protocol and engine',
      'raw.input': 'Input data',
      'raw.frame': 'Recognized frame',
      'raw.length': 'Length',
      'raw.leading': '{count} leading bytes discarded',
      'raw.trailing': '{count} trailing bytes after the frame',
      'raw.multi': '{count} frames found; only frame 1 is parsed',
      'fields.name': 'Field',
      'fields.offset': 'Offset',
      'fields.type': 'Type',
      'fields.rawBytes': 'Raw bytes',
      'fields.value': 'Value',
      'fields.enum': 'Enum',
      'checks.name': 'Check',
      'checks.result': 'Result',
      'checks.category': 'Category',
      'checks.message': 'Message',
      'checks.pass': 'PASS',
      'checks.fail': 'FAIL',
      'checks.empty': 'No checks to show (parsing did not reach the validation stage).',
      'cat.frame': 'Frame',
      'cat.enum': 'Enum',
      'cat.crc': 'Checksum',
      'cat.range': 'Range',
      'cat.numeric': 'Numeric',
      'cat.semantic': 'Semantic',
      'cat.other': 'Other',
      'proto.file': 'Protocol file',
      'proto.message': 'Message',
      'proto.description': 'Description',
      'proto.expectedLength': 'Frame length',
      'proto.expectedDlc': 'DLC',
      'proto.header': 'Header',
      'proto.baudrate': 'Baudrate',
      'proto.engine': 'Parse engine',
      'proto.reused': 'Reused repo files',
      'proto.repoPath': 'Repo path',
      'proto.commit': 'Repo commit',
      'proto.python': 'Python',
      'proto.adapter': 'Adapter version',
      'proto.sources': 'Data source',
      'record.title': 'Recording',
      'record.start': 'Start recording',
      'record.stop': 'Stop recording',
      'record.starting': 'Starting…',
      'record.stopping': 'Stopping…',
      'record.state.idle': 'Not recording',
      'record.state.active': 'Recording',
      'record.state.stopped': 'Stopped',
      'record.state.error': 'Recording error',
      'record.bytesLabel': 'Written',
      'record.bytesShort': '{bytes} bytes',
      'record.bytes': '{bytes} bytes ({chunks} RX chunks)',
      'record.file': 'Current file',
      'record.dir': 'Log directory',
      'record.part': 'Part {part}',
      'record.requiresConnection': 'Connect a serial port before starting a recording.',
      'record.errorHint': 'Recording stopped; the unwritten tail may be incomplete. Check free space and directory permissions.',
      'record.note': 'Records raw RX bytes before SerialFramer, independent of whether the protocol parses them.',
      'tabs.replay': 'Log replay',
      'replay.title': 'Log replay',
      'replay.files': 'Recorded logs',
      'replay.refresh': 'Refresh logs',
      'replay.empty': 'No log files yet; record one in Serial live first.',
      'replay.select': 'Pick a log file…',
      'replay.protocol': 'Replay protocol',
      'replay.reparse': 'Re-parse with this protocol',
      'replay.play': 'Play',
      'replay.pause': 'Pause',
      'replay.step': 'Step',
      'replay.reset': 'Reset',
      'replay.speed': 'Speed',
      'replay.speedX': '{speed}×',
      'replay.stats': 'Replay stats',
      'replay.stats.bytes': 'RX bytes',
      'replay.stats.chunks': 'RX chunks',
      'replay.stats.frames': 'Frames',
      'replay.stats.passed': 'Passed',
      'replay.stats.failed': 'Failed',
      'replay.stats.residual': 'Residual bytes',
      'replay.progress': '{shown} frames shown · {chunks} chunks processed',
      'replay.done': 'End of log',
      'replay.buffering': 'Reading…',
      'replay.error': 'Replay error',
      'replay.detail': 'Selected frame',
      'replay.detailEmpty': 'Click a row in the frame list to see its fields and checks.',
      'replay.complete': 'complete',
      'replay.incomplete': 'incomplete',
      'replay.size': 'Size',
      'replay.recordedAt': 'Recorded at',
      'replay.device': 'Device',
      'replay.recordedProtocol': 'Recorded protocol',
      'replay.download': 'Download log',
      'replay.bufferLimit': 'The UI keeps the latest {max} frames',
      'replay.noProtocol': 'No serial protocol available',
      'replay.loading': 'Loading…',
      'replay.frames': 'Replay frames',
      'replay.selectProtocolHint': 'The recorded protocol may be wrong; pick the correct one and re-parse.',
      'replay.logDir': 'Log directory',
      'replay.readError': 'Could not read the log',
      'replay.needFile': 'Select a log file first.',
      'replay.fileInfo': 'Log information',
      'nothing': '—',
      'tabs.manual': 'Manual HEX',
      'tabs.serial': 'Serial live',
      'tabs.serial.unavailable': 'no serial protocol',
      'serial.connection': 'Serial connection',
      'serial.protocol': 'Protocol',
      'serial.baud': 'Baudrate',
      'serial.baud.default': 'Default from the protocol YAML: {baud} (editable)',
      'serial.baud.manual': 'The protocol YAML defines no baudrate; enter one explicitly.',
      'serial.baud.invalid': 'Baudrate must be an integer between 1 and 4000000.',
      'serial.device': 'Serial device',
      'serial.device.placeholder': 'Pick a serial device…',
      'serial.device.detail': 'Description: {description}',
      'serial.device.hwid': 'HWID: {hwid}',
      'serial.device.none': 'No serial devices enumerated; tick “manual port path” to enter one.',
      'serial.refresh': 'Refresh devices',
      'serial.refreshing': 'Enumerating…',
      'serial.manual': 'Manual port path (when enumeration cannot see it)',
      'serial.manual.placeholder': '/dev/ttyUSB0 or /tmp/rmcv_validator',
      'serial.manual.hint': 'This path is opened only after you tick the box and press Connect; nothing is opened automatically.',
      'serial.connect': 'Connect',
      'serial.connecting': 'Connecting…',
      'serial.disconnect': 'Disconnect',
      'serial.disconnecting': 'Disconnecting…',
      'serial.state.label': 'Connection',
      'serial.state.disconnected': 'Not connected',
      'serial.state.connected': 'Connected',
      'serial.state.connecting': 'Connecting',
      'serial.state.error': 'Connection failed',
      'serial.frames.title': 'Received frames',
      'serial.frames.count': 'UI cache {count}/{max} frames',
      'serial.frames.total': '{total} frames received',
      'serial.frames.clear': 'Clear list',
      'serial.frames.empty': 'No data yet. Frames appear here as soon as you connect a serial port.',
      'serial.col.time': 'Time',
      'serial.col.message': 'Message',
      'serial.col.status': 'Validation',
      'serial.col.length': 'Length',
      'serial.col.failed': 'Failures',
      'serial.col.hex': 'Raw HEX',
      'serial.detail.title': 'Selected frame',
      'serial.detail.empty': 'Click any row above to see the structured fields and checks for that frame.',
      'serial.stats': 'Receive stats',
      'serial.stats.bytes': 'Bytes',
      'serial.stats.frames': 'Frames',
      'serial.stats.errors': 'Errors',
      'serial.worker': 'Persistent worker',
      'serial.worker.python': 'Python',
      'serial.worker.pyserial': 'pyserial',
      'serial.worker.commit': 'Repo commit',
      'serial.stream.open': 'Live channel connected',
      'serial.stream.connecting': 'Live channel connecting…',
      'serial.stream.lost': 'Live channel lost, reconnecting…',
      'serial.error.title': 'Serial error',
      'serial.error.hint.port_not_found': 'The device path does not exist or was unplugged; refresh the device list and retry.',
      'serial.error.hint.permission_denied': 'This user lacks serial access (check the dialout group or udev rules).',
      'serial.error.hint.port_busy': 'Another program (or another workbench connection) owns the device; close it and retry.',
      'serial.error.hint.serial_open_failed': 'Opening the port failed; see the error detail.',
      'serial.error.hint.serial_disconnected': 'Reading failed; the device may have been unplugged or powered off. Reconnect it.',
      'serial.error.hint.already_open': 'A serial port is already open; disconnect it first.',
      'serial.error.hint.worker': 'The persistent Python worker is unavailable; the next action will try to restart it.',
      'serial.error.hint.generic': 'See the error detail and the connection settings.',
      'serial.notice.noAutoConnect': 'No device is ever opened automatically; only the Connect button opens the selected port.',
      'serial.notice.readOnly': 'The workbench only reads the serial port and never sends commands.',
      'serial.notice.locked': 'Protocol, port and baudrate are locked while connected; disconnect first.',
      'serial.notice.capped': 'The UI keeps the latest {max} frames only, so long runs cannot grow memory without bound.',
      'serial.notice.dropped': 'Live channel congested; dropped {count} frames (serial reading was not blocked).',
      'serial.error.noPort': 'Select a serial device or enter a port path first.',
    }

    const STATUS_META = {
      ok: { key: 'status.ok', tone: 'success' },
      validation_error: { key: 'status.validation_error', tone: 'warn' },
      crc_error: { key: 'status.crc_error', tone: 'error' },
      incomplete: { key: 'status.incomplete', tone: 'warn' },
      no_frame: { key: 'status.no_frame', tone: 'error' },
      format_error: { key: 'status.format_error', tone: 'error' },
      unknown_message: { key: 'status.unknown_message', tone: 'warn' },
      unknown_protocol: { key: 'status.unknown_protocol', tone: 'error' },
      unsupported: { key: 'status.unsupported', tone: 'error' },
      repo_unavailable: { key: 'status.repo_unavailable', tone: 'error' },
      bad_request: { key: 'status.bad_request', tone: 'error' },
      bridge_error: { key: 'status.bridge_error', tone: 'error' },
      idle: { key: 'result.idle', tone: 'idle' },
    }

    const CHECK_CATEGORY_KEY = {
      frame: 'cat.frame',
      enum: 'cat.enum',
      crc: 'cat.crc',
      range: 'cat.range',
      numeric: 'cat.numeric',
      semantic: 'cat.semantic',
      other: 'cat.other',
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    function pickText(value, localeId) {
      if (value == null) return ''
      if (typeof value === 'string') return value
      const preferZh = String(localeId || '').toLowerCase().indexOf('zh') === 0
      const first = preferZh ? value.zh : value.en
      return first || value.zh || value.en || ''
    }

    function analyzeHex(text) {
      const trimmed = String(text == null ? '' : text).trim()
      if (trimmed === '') return { reason: 'empty' }
      const tokens = trimmed.split(/[\s,]+/).filter((token) => token !== '')
      let digits = ''
      let searchFrom = 0
      for (const token of tokens) {
        const start = trimmed.indexOf(token, searchFrom)
        searchFrom = start + token.length
        let body = token
        let offset = 0
        if (body.slice(0, 2).toLowerCase() === '0x') {
          body = body.slice(2)
          offset = 2
        }
        if (body === '') {
          return { reason: 'illegal_char', char: 'x', position: start + 1 }
        }
        for (let index = 0; index < body.length; index += 1) {
          const char = body[index]
          if (!/[0-9a-fA-F]/.test(char)) {
            return { reason: 'illegal_char', char, position: start + offset + index + 1 }
          }
        }
        digits += body
      }
      if (digits === '') return { reason: 'empty' }
      if (digits.length % 2 !== 0) return { reason: 'odd_length', digits: digits.length }
      const bytes = []
      for (let index = 0; index < digits.length; index += 2) {
        bytes.push(digits.slice(index, index + 2).toUpperCase())
      }
      return { normalized: bytes.join(' '), bytes, digits }
    }

    function localHexError(analysis, t) {
      if (!analysis || analysis.reason === undefined) return null
      if (analysis.reason === 'empty') return t('hex.error.empty')
      if (analysis.reason === 'odd_length') return t('hex.error.odd', { digits: analysis.digits })
      if (analysis.reason === 'illegal_char') {
        return t('hex.error.illegal', { position: analysis.position, char: analysis.char })
      }
      return t('hex.error.empty')
    }

    function defaultMessage(protocol) {
      if (!protocol || !Array.isArray(protocol.messages)) return ''
      const framed = protocol.messages.filter((message) => message.frameLength != null)
      const rx = framed.find((message) => message.direction === 'rx')
      return rx ? rx.name : framed.length > 0 ? framed[0].name : ''
    }

    function defaultCanId(protocol, sample) {
      if (sample && sample.canId) return sample.canId
      if (!protocol || protocol.transport !== 'socketcan') return ''
      const messages = Array.isArray(protocol.messages) ? protocol.messages : []
      const rx = messages.find((message) => message.direction === 'rx' && message.id)
      const any = rx || messages.find((message) => message.id)
      return any && any.id ? any.id : ''
    }

    function selectionForProtocol(protocol) {
      const sample = protocol && Array.isArray(protocol.samples) ? protocol.samples[0] : null
      return {
        protocolId: protocol ? protocol.id : '',
        messageName: defaultMessage(protocol),
        canId: protocol && protocol.transport === 'socketcan' ? defaultCanId(protocol, sample) : '',
        hex: sample ? sample.hex : '',
        sampleId: sample ? sample.id : '',
      }
    }

    function hintKey(status, requestError) {
      if (requestError) return requestError.kind === 'unauthenticated' ? 'error.hint.bridge' : 'error.hint.bridge'
      if (status === 'format_error') return 'error.hint.format'
      if (status === 'incomplete') return 'error.hint.incomplete'
      if (status === 'no_frame') return 'error.hint.no_frame'
      if (status === 'crc_error') return 'error.hint.crc'
      if (status === 'unknown_message') return 'error.hint.unknown'
      if (status === 'repo_unavailable' || status === 'unknown_protocol') return 'error.hint.repo'
      return 'error.hint.generic'
    }

    async function postJson(url, payload, signal) {
      const response = await fetch(url, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal,
      })
      let data = null
      try {
        data = await response.json()
      } catch {
        data = null
      }
      if (!response.ok) {
        const error = (data && data.error) || {}
        const failure = new Error(error.message || 'HTTP ' + response.status)
        failure.kind = error.kind || 'http_' + response.status
        failure.detail = error.detail
        failure.status = response.status
        throw failure
      }
      return data
    }

    function requestJson(payload, signal) {
      return postJson(API, payload, signal)
    }

    function formatClockTime(ts) {
      const date = new Date(ts)
      if (Number.isNaN(date.getTime())) return '—'
      const pad = (value, width) => String(value).padStart(width, '0')
      return pad(date.getHours(), 2) + ':' + pad(date.getMinutes(), 2) + ':' + pad(date.getSeconds(), 2) + '.' + pad(date.getMilliseconds(), 3)
    }

    const SERIAL_ERROR_HINT_KEYS = {
      port_not_found: 'serial.error.hint.port_not_found',
      permission_denied: 'serial.error.hint.permission_denied',
      port_busy: 'serial.error.hint.port_busy',
      serial_open_failed: 'serial.error.hint.serial_open_failed',
      serial_disconnected: 'serial.error.hint.serial_disconnected',
      already_open: 'serial.error.hint.already_open',
      worker_exited: 'serial.error.hint.worker',
      worker_start_failed: 'serial.error.hint.worker',
      worker_start_timeout: 'serial.error.hint.worker',
      spawn_failed: 'serial.error.hint.worker',
      timeout: 'serial.error.hint.worker',
      repo_unavailable: 'error.hint.repo',
    }

    function serialHintKey(kind) {
      return SERIAL_ERROR_HINT_KEYS[kind] || 'serial.error.hint.generic'
    }

    function toneClass(tone) {
      if (tone === 'success') return 'rmcv-tone-success'
      if (tone === 'warn') return 'rmcv-tone-warn'
      if (tone === 'error') return 'rmcv-tone-error'
      return 'rmcv-tone-idle'
    }

    function hexRows(hex) {
      const bytes = String(hex || '').trim() === '' ? [] : String(hex).trim().split(/\s+/)
      const rows = []
      for (let index = 0; index < bytes.length; index += 16) {
        rows.push({ offset: index, bytes: bytes.slice(index, index + 16) })
      }
      return rows
    }

    function formatOffset(offset) {
      return '0x' + Number(offset).toString(16).toUpperCase().padStart(2, '0')
    }

    // ------------------------------------------------------------------
    // Styles
    // ------------------------------------------------------------------

    const CSS = `
.rmcv-page { box-sizing: border-box; flex: 1 1 auto; min-height: 0; height: 100%; overflow-y: auto; overflow-x: hidden; overscroll-behavior: contain; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); }
.rmcv-shell { box-sizing: border-box; width: 100%; max-width: 1180px; margin: 0 auto; padding: 20px 28px 64px; }

/* Header: title owns the left line, runtime metadata and the reload action sit right. */
.rmcv-header { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 10px 24px; padding-bottom: 14px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
.rmcv-header-main { flex: 1 1 420px; min-width: 0; }
.rmcv-title { margin: 0; font-size: 18px; line-height: 26px; font-weight: 600; letter-spacing: -0.01em; }
.rmcv-subtitle { margin: 4px 0 0; max-width: 720px; color: var(--dsw-alias-label-secondary); font-size: 12.5px; line-height: 19px; }
.rmcv-meta { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 6px; }
.rmcv-chip { display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px; border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-module-platform); color: var(--dsw-alias-label-secondary); font-size: 11.5px; line-height: 16px; white-space: nowrap; }
.rmcv-chip code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: var(--dsw-alias-label-primary); }

/* Mode switch: a segmented track, so the three views read as one control. */
.rmcv-tabs { display: inline-flex; flex-wrap: wrap; gap: 2px; margin: 16px 0 18px; padding: 3px; border-radius: var(--dsw-radius-md); background: var(--dsw-alias-interactive-bg-hover); }
.rmcv-tab { appearance: none; border: 0; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-secondary); padding: 5px 14px; font: inherit; font-size: 12.5px; line-height: 18px; cursor: pointer; }
.rmcv-tab:hover:not(:disabled):not(.rmcv-tab-active) { color: var(--dsw-alias-label-primary); }
.rmcv-tab-active { background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-weight: 600; box-shadow: var(--dsw-elevation-soft); }
.rmcv-tab:disabled { opacity: 0.45; cursor: not-allowed; }

/* Two columns: this task's controls on the left, its output on the right. */
.rmcv-layout { display: grid; grid-template-columns: minmax(0, 336px) minmax(0, 1fr); gap: 16px; align-items: start; }
.rmcv-panel { min-width: 0; padding: 16px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-bg-layer-1); }
.rmcv-panel + .rmcv-panel { margin-top: 0; }
.rmcv-panel-title { display: flex; align-items: baseline; gap: 8px; margin: 0 0 12px; font-size: 14px; line-height: 20px; font-weight: 600; }

/* Form rows share one rhythm: label, control, then a quiet hint. */
.rmcv-field { display: block; margin: 0 0 12px; }
.rmcv-label { display: block; margin: 0 0 5px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 17px; font-weight: 500; }
.rmcv-row { display: flex; gap: 8px; }
.rmcv-row > * { flex: 1 1 0; min-width: 0; }
.rmcv-input, .rmcv-select, .rmcv-textarea { box-sizing: border-box; width: 100%; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; line-height: 20px; padding: 5px 9px; outline: none; }
.rmcv-input, .rmcv-select { height: 32px; padding-top: 0; padding-bottom: 0; }
.rmcv-input:focus, .rmcv-select:focus, .rmcv-textarea:focus { border-color: var(--dsw-alias-state-business-primary); }
.rmcv-textarea { min-height: 118px; resize: vertical; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; line-height: 20px; letter-spacing: 0.3px; }
.rmcv-hint { margin: 5px 0 0; color: var(--dsw-alias-label-secondary); font-size: 11.5px; line-height: 17px; word-break: break-word; }
.rmcv-error-text { margin: 5px 0 0; color: var(--dsw-alias-state-error-primary); font-size: 11.5px; line-height: 17px; }

/* Actions: one filled primary per panel, everything else outlined. */
.rmcv-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 14px 0 0; }
.rmcv-actiongroup { display: flex; flex-direction: column; gap: 8px; margin: 0 0 14px; }
.rmcv-actiongroup .rmcv-actions { margin: 0; }
.rmcv-btn { box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; height: 32px; padding: 0 14px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 12.5px; line-height: 18px; white-space: nowrap; text-decoration: none; cursor: pointer; }
.rmcv-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.rmcv-btn:disabled { cursor: not-allowed; opacity: 0.4; }
.rmcv-btn-primary { border-color: transparent; background: var(--dsw-alias-button-primary-fill); color: var(--dsw-alias-label-primary-foreground); font-weight: 600; }
.rmcv-btn-primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover); }
.rmcv-btn-sm { height: 26px; padding: 0 10px; border-radius: var(--dsw-radius-sm); font-size: 12px; }
.rmcv-spacer { flex: 1 1 auto; }

/* Status reads as a quiet strip; only the dot and label carry the tone color. */
.rmcv-status { display: flex; align-items: center; gap: 8px; min-height: 34px; padding: 6px 10px; border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-module-platform); font-size: 12.5px; line-height: 18px; font-weight: 600; }
.rmcv-status-dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--dsw-alias-state-idle-primary); }
.rmcv-tone-success { color: var(--dsw-alias-state-success-primary); }
.rmcv-tone-success .rmcv-status-dot { background: var(--dsw-alias-state-success-primary); }
.rmcv-tone-warn { color: var(--dsw-alias-state-warn-primary); }
.rmcv-tone-warn .rmcv-status-dot { background: var(--dsw-alias-state-warn-primary); }
.rmcv-tone-error { color: var(--dsw-alias-state-error-primary); }
.rmcv-tone-error .rmcv-status-dot { background: var(--dsw-alias-state-error-primary); }
.rmcv-tone-idle { color: var(--dsw-alias-label-secondary); }

/* Section rhythm: a quiet semibold kicker above each block of detail. */
.rmcv-section { margin: 18px 0 0; }
.rmcv-section-title { display: flex; align-items: baseline; gap: 8px; margin: 0 0 8px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 17px; font-weight: 600; letter-spacing: 0.02em; }
.rmcv-section-sub { margin-left: 0; color: var(--dsw-alias-label-tertiary); font-size: 11.5px; font-weight: 400; }
.rmcv-subsection { margin: 16px 0 0; padding-top: 14px; border-top: 1px dashed var(--dsw-alias-border-l2); }

/* Result summary: one line for the verdict, measured values pushed to the right. */
.rmcv-summary { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 9px 11px; border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-module-platform); }
.rmcv-summary-status { display: flex; align-items: center; gap: 7px; font-size: 13px; line-height: 18px; font-weight: 600; }
.rmcv-summary-metrics { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-left: auto; }
.rmcv-stat { display: inline-flex; align-items: baseline; gap: 4px; color: var(--dsw-alias-label-tertiary); font-size: 11.5px; line-height: 16px; white-space: nowrap; }
.rmcv-stat b { color: var(--dsw-alias-label-primary); font-weight: 600; font-variant-numeric: tabular-nums; }

/* Errors stay outlined so they cannot be mistaken for ordinary detail. */
.rmcv-error-box { margin: 12px 0 0; padding: 10px 12px; border: 1px solid var(--dsw-alias-state-error-primary); border-radius: var(--dsw-radius-md); }
.rmcv-error-box .rmcv-section-title { color: var(--dsw-alias-state-error-primary); }
.rmcv-error-msg { margin: 0; font-size: 12.5px; line-height: 19px; }
.rmcv-error-hint { margin: 6px 0 0; color: var(--dsw-alias-label-tertiary); font-size: 11.5px; line-height: 17px; }
.rmcv-pre { margin: 8px 0 0; padding: 9px 11px; border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-module-platform); color: var(--dsw-alias-label-secondary); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11.5px; line-height: 17px; white-space: pre-wrap; word-break: break-word; overflow: auto; }

/* Hex and byte tables use the mono face and tabular figures throughout. */
.rmcv-hex { margin: 0; padding: 9px 11px; border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-module-platform); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; line-height: 21px; white-space: pre; overflow-x: auto; }
.rmcv-hex-offset { color: var(--dsw-alias-label-tertiary); }
.rmcv-table-wrap { overflow-x: auto; border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-md); }
.rmcv-table { width: 100%; border-collapse: collapse; font-size: 12px; line-height: 17px; }
.rmcv-table th, .rmcv-table td { padding: 7px 10px; text-align: left; vertical-align: top; border-bottom: 1px solid var(--dsw-alias-border-l1); }
.rmcv-table tr:last-child td { border-bottom: 0; }
.rmcv-table th { background: var(--dsw-alias-bg-module-platform); color: var(--dsw-alias-label-secondary); font-weight: 600; white-space: nowrap; }
.rmcv-table td.rmcv-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-variant-numeric: tabular-nums; white-space: nowrap; }
.rmcv-badge { display: inline-block; padding: 1px 7px; border: 1px solid currentColor; border-radius: 999px; font-size: 11px; line-height: 16px; font-weight: 600; }
.rmcv-pass { color: var(--dsw-alias-state-success-primary); }
.rmcv-fail { color: var(--dsw-alias-state-error-primary); }
.rmcv-kv { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 5px 14px; margin: 0; font-size: 12px; line-height: 18px; }
.rmcv-kv dt { color: var(--dsw-alias-label-tertiary); }
.rmcv-kv dd { margin: 0; word-break: break-word; }
.rmcv-kv code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.rmcv-placeholder { margin: 0; padding: 34px 12px; text-align: center; color: var(--dsw-alias-label-tertiary); font-size: 12.5px; line-height: 19px; }
.rmcv-notice { margin: 6px 0 0; color: var(--dsw-alias-state-warn-primary); font-size: 11.5px; line-height: 17px; }
.rmcv-note { margin: 12px 0 0; padding-top: 10px; border-top: 1px solid var(--dsw-alias-border-l1); color: var(--dsw-alias-label-tertiary); font-size: 11.5px; line-height: 17px; }
.rmcv-note-tight { margin-top: 4px; padding-top: 0; border-top: none; }

/* Long protocol metadata folds away; the parsed frame stays on screen. */
.rmcv-details { margin: 18px 0 0; padding-top: 12px; border-top: 1px solid var(--dsw-alias-border-l1); }
.rmcv-details > summary { display: flex; align-items: center; gap: 6px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 17px; font-weight: 600; letter-spacing: 0.02em; cursor: pointer; list-style: none; }
.rmcv-details > summary::-webkit-details-marker { display: none; }
.rmcv-details > summary::before { content: "▸"; color: var(--dsw-alias-label-tertiary); font-size: 10px; }
.rmcv-details[open] > summary::before { content: "▾"; }
.rmcv-details > summary:hover { color: var(--dsw-alias-label-primary); }
.rmcv-details-body { margin-top: 10px; }

/* The serial panel */
.rmcv-inline { display: flex; align-items: center; gap: 8px; }
.rmcv-inline > .rmcv-select { flex: 1 1 auto; min-width: 0; }
.rmcv-inline > .rmcv-btn { flex: none; }
.rmcv-checkbox { display: flex; align-items: center; gap: 6px; margin: 0 0 6px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.rmcv-checkbox input { accent-color: var(--dsw-alias-state-business-primary); }
.rmcv-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 0 0 10px; }
.rmcv-toolbar .rmcv-hint { margin: 0; }
.rmcv-serial-layout { grid-template-columns: minmax(0, 336px) minmax(0, 1fr); }
.rmcv-serial-results { min-width: 0; }
.rmcv-serial-meta { margin-top: 12px; }
.rmcv-serial-detail { margin-top: 16px; padding-top: 14px; border-top: 1px dashed var(--dsw-alias-border-l2); }
.rmcv-frame-wrap { max-height: min(46vh, 420px); overflow: auto; border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-md); }
.rmcv-frame-table { width: 100%; border-collapse: collapse; font-size: 12px; line-height: 17px; }
.rmcv-frame-table th, .rmcv-frame-table td { padding: 6px 10px; text-align: left; vertical-align: top; border-bottom: 1px solid var(--dsw-alias-border-l1); }
.rmcv-frame-table th { position: sticky; top: 0; z-index: 1; background: var(--dsw-alias-bg-module-platform); color: var(--dsw-alias-label-secondary); font-weight: 600; white-space: nowrap; }
.rmcv-frame-table tr:last-child td { border-bottom: 0; }
.rmcv-frame-table tbody tr { cursor: pointer; }
.rmcv-frame-table tbody tr:hover td { background: var(--dsw-alias-interactive-bg-hover); }
.rmcv-frame-table tr.rmcv-row-selected td { background: var(--dsw-alias-interactive-bg-hover); box-shadow: inset 2px 0 0 var(--dsw-alias-state-business-primary); }
.rmcv-hexcell { max-width: 340px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rmcv-warn { color: var(--dsw-alias-state-warn-primary); }
.rmcv-record-box { margin: 16px 0 0; padding-top: 14px; border-top: 1px dashed var(--dsw-alias-border-l2); }
.rmcv-record-actions { margin: 0 0 8px; }
.rmcv-record-meta { margin-top: 6px; }

/* The replay panel */
.rmcv-replay-layout { grid-template-columns: minmax(0, 336px) minmax(0, 1fr); }
.rmcv-replay-results { min-width: 0; }
.rmcv-log-info { padding: 10px 12px; border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-module-platform); }
.rmcv-log-info .rmcv-label { margin-bottom: 8px; }
.rmcv-replay-stats { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.rmcv-hidden { display: none; }

/* Size to the DSH panel, including when the host sidebar is expanded. */
.rmcv-page {
  container: workbench / inline-size;
  --signal: var(--dsw-alias-state-business-primary);
  --signal: hsl(from var(--dsw-alias-label-primary) 169 70% clamp(24,calc(l * .67),63));
  --trace: color-mix(in srgb,var(--signal) 10%,transparent);
  --line: var(--dsw-alias-border-l2);
  --muted: var(--dsw-alias-label-secondary);
  --screen: var(--dsw-alias-bg-base);
  --mono: "JetBrains Mono", "DejaVu Sans Mono", Consolas, monospace;
  --dsw-radius-sm: 5px; --dsw-radius-md: 7px; --dsw-radius-lg: 11px;
  --dsw-alias-state-business-primary: var(--signal);
  font-size: 13px; line-height: 1.5;
}
.rmcv-page * {box-sizing:border-box}
.rmcv-shell {max-width:1440px;padding:24px clamp(16px,2.6cqw,40px) 36px}
.rmcv-header {align-items:center;border:0;padding:0}
.rmcv-header-main {flex:1 1 auto}
.rmcv-title,.rmcv-tab,.rmcv-panel-title,.rmcv-btn {display:flex;align-items:center;gap:8px}
.rmcv-title {font-size:19px;gap:12px}
.rmcv-title svg {color:var(--signal);background:var(--trace);padding:6px;border-radius:8px}
.rmcv-meta {gap:14px;justify-content:start}
.rmcv-meta .rmcv-chip {padding:0;background:none}
.rmcv-tabs {display:flex;background:none;gap:26px;padding:0;margin:16px 0 20px;border-radius:0;border-bottom:1px solid var(--line)}
.rmcv-tab {border-radius:0;padding:11px 2px;font-size:13px;border-bottom:2px solid transparent}
.rmcv-tab-active {color:var(--signal);background:none;box-shadow:none;border-color:currentColor}
.rmcv-layout {grid-template-columns:clamp(318px,32cqw,398px) minmax(0,1fr);gap:18px}
.rmcv-panel {padding:18px;overflow-wrap:anywhere}
.rmcv-panel-title {flex-wrap:wrap;padding-bottom:14px;margin-bottom:16px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.rmcv-panel-title svg {color:var(--muted)}
.rmcv-panel-title .rmcv-section-sub {margin-left:auto}
.rmcv-field {margin-bottom:15px}
.rmcv-label {display:flex;justify-content:space-between;align-items:center;margin-bottom:6px}
.rmcv-label .rmcv-hint,.rmcv-actions .rmcv-hint {margin:0}
.rmcv-select,.rmcv-input,.rmcv-btn {height:35px}
.rmcv-select {text-overflow:ellipsis}
.rmcv-textarea {display:block;min-height:106px;padding:11px;font:14px/1.75 var(--mono);letter-spacing:.03em;word-spacing:2px;caret-color:var(--signal)}
.rmcv-transport {color:var(--muted);font-size:12px;margin:6px 0 0}
.rmcv-btn {display:inline-flex;padding:0 12px}
.rmcv-btn-sm {height:29px}
.rmcv-btn-primary {background:var(--signal);color:var(--screen)}
.rmcv-btn-primary:hover:not(:disabled) {background:color-mix(in srgb,var(--signal) 88%,var(--dsw-alias-label-primary))}
.rmcv-btn-primary:disabled {background:var(--dsw-alias-bg-module-platform);color:var(--muted);opacity:.65}
.rmcv-page :is(button,summary):focus-visible {outline:2px solid var(--signal);outline-offset:2px}
.rmcv-actions kbd {font:11px var(--mono);opacity:.78}
.rmcv-run {flex:1;gap:10px}
.rmcv-more {color:var(--muted);font-size:12px;margin-top:8px}
.rmcv-more summary {cursor:pointer}
.rmcv-more summary:hover {color:var(--signal)}
.rmcv-facts {display:flex;flex-wrap:wrap;gap:14px 8%;font-size:12px;color:var(--muted);padding:3px 0 22px}
.rmcv-facts strong {display:block;margin-top:5px;font:500 18px var(--mono);color:var(--dsw-alias-label-primary)}
.rmcv-facts strong.rmcv-tone-warn {color:var(--dsw-alias-state-warn-primary)}
.rmcv-preview {container-type:inline-size}
.rmcv-ruler {display:grid;grid-template-columns:repeat(8,1fr);gap:5px;margin:12px 0}
.rmcv-ruler button {font:500 17px var(--mono);background:var(--screen);color:inherit;border:1px solid var(--line);border-radius:6px;padding:10px 0;cursor:pointer}
.rmcv-ruler small {display:block;color:var(--muted);font-size:11px;margin-bottom:8px}
.rmcv-ruler button:hover,.rmcv-ruler button[aria-pressed=true] {border-color:var(--signal);background:var(--trace);color:var(--signal)}
.rmcv-bitline,.rmcv-bits {display:flex;align-items:center;gap:4px}
.rmcv-bitline {justify-content:space-between;flex-wrap:wrap;padding:15px 0;color:var(--muted);font:12px var(--mono);gap:10px}
.rmcv-bitline b {font-size:15px;color:var(--signal)}
.rmcv-bits span {background:var(--screen);border-radius:4px;text-align:center;font:13px/28px var(--mono);width:clamp(20px,5cqw,36px)}
.rmcv-bits span:nth-child(4) {margin-right:6px}
.rmcv-bits [data-on="1"] {background:var(--trace);color:var(--signal)}
.rmcv-placeholder {display:grid;justify-items:center;align-content:center;gap:16px;min-height:230px;color:var(--muted)}
.rmcv-placeholder svg {color:var(--signal);opacity:.85}
.rmcv-summary,.rmcv-status {background:var(--screen)}
.rmcv-table tbody tr:hover {background:var(--trace)}
.rmcv-section-sub,.rmcv-note,.rmcv-hint {line-height:1.6}
.rmcv-section-sub {overflow-wrap:anywhere}
.rmcv-serial-detail {border-top-style:solid}
.rmcv-actiongroup + .rmcv-field {margin-top:14px}
@container (max-width: 380px) {
  .rmcv-ruler {grid-template-columns:repeat(4,1fr)}
  .rmcv-bits {order:3;width:100%;justify-content:center}
}
@container workbench (max-width: 810px) {
  .rmcv-layout {grid-template-columns:minmax(0,1fr)}
  .rmcv-shell {padding:16px 12px 32px}
  .rmcv-panel {padding:14px}
  .rmcv-tabs {gap:12px;margin:10px 0 14px}
  .rmcv-meta {gap:8px}
}
@container workbench (max-width: 480px) {
  .rmcv-tab {font-size:12px;justify-content:center;flex:1;padding-inline:0}
  .rmcv-tab svg,.rmcv-meta .rmcv-chip {display:none}
  .rmcv-title {font-size:16px;gap:6px}
  .rmcv-header {gap:8px}
  .rmcv-inline {flex-wrap:wrap}
  .rmcv-inline > .rmcv-select {flex-basis:140px}
}
.rmcv-field:has(+ .rmcv-source) {margin-bottom:5px}
.rmcv-source {margin:0 0 15px}
.rmcv-actions + .rmcv-field {margin-top:16px}
.rmcv-table {color:var(--dsw-alias-label-primary);font-size:12.5px}
.rmcv-table td {vertical-align:middle}
.rmcv-badge {white-space:nowrap;border:0;border-radius:4px;padding:3px 7px;background:color-mix(in srgb,currentColor 10%,transparent)}
.rmcv-hex {background:var(--screen);font:13px/1.7 var(--mono)}
.rmcv-actiongroup {flex-flow:row wrap;align-items:center;justify-content:space-between}
.rmcv-actiongroup .rmcv-status {padding:0;background:none}
.rmcv-serial-layout .rmcv-note {display:inline-block;border:0;padding:0;margin:8px 0 0}
.rmcv-serial-layout .rmcv-field {margin-bottom:12px}
.rmcv-serial-layout .rmcv-record-box {margin-top:10px;padding-top:12px}
.rmcv-replay-layout .rmcv-actions {gap:6px}
.rmcv-replay-layout .rmcv-actions .rmcv-btn {padding-inline:10px}

`

    // ------------------------------------------------------------------
    // Components
    // ------------------------------------------------------------------

    function icon(name, size = 16) {
      const paths = {
        pulse: 'M1 13h5V5h5v14h5V9h4v4h3',
        manual: 'M7 6l-6 6 6 6M17 6l6 6-6 6M14 3l-4 18',
        serial: 'M7 3v5m10-5v5M4 8h16v3a8 8 0 0 1-16 0zM12 19v3',
        replay: 'M3 11a9 9 0 1 1 2 7M3 5v6h6M11 8l5 4-5 4z',
        reload: 'M3 11a9 9 0 0 1 16-5l2 3m0-6v6h-6M21 13a9 9 0 0 1-16 5l-2-3m0 6v-6h6',
        play: 'M6 3l14 9-14 9z',
        input: 'M3 6h18v12H3zM7 10l2 2-2 2m5 0h4',
        list: 'M3 5h2m4 0h12M3 12h2m4 0h12M3 19h2m4 0h12',
      }
      return h('svg', { width:size, height:size, viewBox:'0 0 24 24', fill:'none', stroke:'currentColor', strokeWidth:1.8, strokeLinecap:'round', strokeLinejoin:'round', 'aria-hidden':true }, h('path',{d:paths[name]}))
    }

    function BytePreview({analysis, protocol, message, t}) {
      const bytes = analysis.bytes || []
      const [offset, choose] = React.useState(0)
      const shown = bytes.slice(0, 64)
      const i = offset < shown.length ? offset : 0
      const value = parseInt(bytes[i], 16)
      const header = protocol?.transportConfig?.headerHex
      const prefix = header ? analyzeHex(header).bytes || [] : []
      const length = message?.frameLength ?? message?.dlc ?? (protocol?.transport === 'serial' ? protocol.frameLength : null)
      const fact = (key, data, warn) => h('div', null, t(key), h('strong', {className:warn ? 'rmcv-tone-warn' : ''},data))
      return h('div', {className:'rmcv-preview'},
        h('div',{className:'rmcv-facts'},
          fact('preview.length', bytes.length ? bytes.length+' B' : '—', length && bytes.length && bytes.length !== length),
          length != null && fact('preview.target', length+' B'),
          header && fact('preview.header', header, bytes.length && prefix.some((b,j)=>bytes[j]!==b)),
          message?.fieldCount != null && fact('section.fields', message.fieldCount)),
        !shown.length ? h('p',{className:'rmcv-placeholder'},icon('manual',30),t(analysis.reason==='empty'?'result.idle':'preview.invalid')) :
        h(React.Fragment,null,
          h('h3',{className:'rmcv-section-title'},'HEX',h('span',{className:'rmcv-section-sub'},bytes.length>64?t('preview.limit'):t('preview.offset'))),
          h('div',{className:'rmcv-ruler'},shown.map((b,j)=>h('button',{
            type:'button',key:j,'aria-pressed':i===j,onClick:()=>choose(j),
            title:'0x'+j.toString(16).padStart(2,'0')+' · '+parseInt(b,16).toString(2).padStart(8,'0')
          },h('small',null,j.toString(16).toUpperCase().padStart(2,'0')),b))),
          h('div',{className:'rmcv-bitline'},
            h('b',null,'0x'+bytes[i]),
            h('div',{className:'rmcv-bits'},value.toString(2).padStart(8,'0').split('').map((bit,k)=>h('span',{key:k,'data-on':bit},bit))),
            h('span',null,'DEC ',value)),
          h('p',{className:'rmcv-hint'},t('preview.tip'))))
    }

    function PanelIcon(props) {
      const active = props && props.active
      return h(
        'svg',
        {
          viewBox: '0 0 24 24',
          width: (props && props.size) || 18,
          height: (props && props.size) || 18,
          'aria-hidden': true,
          style: { display: 'block' },
        },
        h('path', {
          d: 'M4 7h7M4 12h10M4 17h6',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.8,
          strokeLinecap: 'round',
          opacity: active ? 1 : 0.8,
        }),
        h('path', {
          d: 'M17 5l3 3-3 3M17 13l3 3-3 3',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.8,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      )
    }

    function FieldTable(props) {
      const t = props.t
      return h(
        'div',
        { className: 'rmcv-table-wrap' },
        h(
          'table',
          { className: 'rmcv-table' },
          h(
            'thead',
            null,
            h(
              'tr',
              null,
              h('th', null, t('fields.name')),
              h('th', null, t('fields.offset')),
              h('th', null, t('fields.type')),
              h('th', null, t('fields.rawBytes')),
              h('th', null, t('fields.value')),
              h('th', null, t('fields.enum')),
            ),
          ),
          h(
            'tbody',
            null,
            props.fields.map((field) =>
              h(
                'tr',
                { key: field.name },
                h('td', { className: 'rmcv-mono' }, field.name),
                h('td', { className: 'rmcv-mono' }, formatOffset(field.offset)),
                h('td', { className: 'rmcv-mono' }, field.type),
                h('td', { className: 'rmcv-mono' }, field.rawHex),
                h('td', { className: 'rmcv-mono' }, String(field.display)),
                h('td', null, field.enumLabel == null ? t('nothing') : String(field.enumLabel)),
              ),
            ),
          ),
        ),
      )
    }

    function CheckTable(props) {
      const t = props.t
      if (!props.checks || props.checks.length === 0) {
        return h('p', { className: 'rmcv-hint' }, t('checks.empty'))
      }
      return h(
        'div',
        { className: 'rmcv-table-wrap' },
        h(
          'table',
          { className: 'rmcv-table' },
          h(
            'thead',
            null,
            h(
              'tr',
              null,
              h('th', null, t('checks.name')),
              h('th', null, t('checks.result')),
              h('th', null, t('checks.category')),
              h('th', null, t('checks.message')),
            ),
          ),
          h(
            'tbody',
            null,
            props.checks.map((check, index) =>
              h(
                'tr',
                { key: check.check + ':' + index },
                h('td', { className: 'rmcv-mono' }, check.check),
                h(
                  'td',
                  null,
                  h(
                    'span',
                    { className: 'rmcv-badge ' + (check.passed ? 'rmcv-pass' : 'rmcv-fail') },
                    check.passed ? t('checks.pass') : t('checks.fail'),
                  ),
                ),
                h(
                  'td',
                  null,
                  h('span', { className: 'rmcv-chip' }, t(CHECK_CATEGORY_KEY[check.category] || 'cat.other')),
                ),
                h('td', null, check.message),
              ),
            ),
          ),
        ),
      )
    }

    function HexDump(props) {
      const rows = hexRows(props.hex)
      if (rows.length === 0) return h('p', { className: 'rmcv-hint' }, props.t('nothing'))
      return h(
        'pre',
        { className: 'rmcv-hex' },
        rows.map((row) =>
          h(
            'div',
            { key: row.offset },
            h('span', { className: 'rmcv-hex-offset' }, row.offset.toString(16).toUpperCase().padStart(4, '0') + '  '),
            row.bytes.join(' '),
          ),
        ),
      )
    }


    function frameToneClass(status) {
      if (status === 'ok') return 'rmcv-pass'
      if (status === 'crc_error' || status === 'unsupported') return 'rmcv-fail'
      if (status === 'validation_error' || status === 'incomplete' || status === 'no_frame') return 'rmcv-warn'
      return 'rmcv-fail'
    }


    function formatByteSize(bytes) {
      if (bytes == null || Number.isNaN(Number(bytes))) return '—'
      const value = Number(bytes)
      if (value < 1024) return value + ' B'
      if (value < 1024 * 1024) return (value / 1024).toFixed(1) + ' KB'
      return (value / (1024 * 1024)).toFixed(1) + ' MB'
    }


    function LogPanel(props) {
      const t = props.t
      const catalog = props.catalog
      const localeId = props.localeId
      const serialProtocols = (catalog && Array.isArray(catalog.protocols) ? catalog.protocols : []).filter(
        (item) => item.transport === 'serial',
      )

      const [logs, setLogs] = React.useState([])
      const [logsState, setLogsState] = React.useState('loading')
      const [logsError, setLogsError] = React.useState(null)
      const [logDir, setLogDir] = React.useState('')
      const [selectedName, setSelectedName] = React.useState('')
      const [protocolId, setProtocolId] = React.useState(serialProtocols.length > 0 ? serialProtocols[0].id : '')
      const [logInfo, setLogInfo] = React.useState(null)
      const [frames, setFrames] = React.useState([])
      const [selectedSeq, setSelectedSeq] = React.useState(null)
      const [stats, setStats] = React.useState(null)
      const [playing, setPlaying] = React.useState(false)
      const [speed, setSpeed] = React.useState(1)
      const [loadingPage, setLoadingPage] = React.useState(false)
      const [building, setBuilding] = React.useState(false)
      const [error, setError] = React.useState(null)
      const [bufferCount, setBufferCount] = React.useState(0)
      const [done, setDone] = React.useState(false)
      const [cursorInfo, setCursorInfo] = React.useState({ offset: 0, chunks: 0 })

      const mountedRef = React.useRef(true)
      const bufferRef = React.useRef([])
      const cursorRef = React.useRef({ offset: 0, state: null })
      const doneRef = React.useRef(false)
      const playingRef = React.useRef(false)
      const timerRef = React.useRef(null)
      const speedRef = React.useRef(1)
      const loadingRef = React.useRef(false)
      const selectedNameRef = React.useRef('')
      const protocolIdRef = React.useRef(serialProtocols.length > 0 ? serialProtocols[0].id : '')

      selectedNameRef.current = selectedName
      protocolIdRef.current = protocolId
      speedRef.current = speed

      const selectedLog = logs.find((entry) => entry.name === selectedName) || null
      const session = (logInfo && logInfo.session) || (selectedLog && selectedLog.session) || null
      const logEnd = (logInfo && logInfo.end) || (selectedLog && selectedLog.end) || null
      const selectedFrame = frames.find((record) => record.seq === selectedSeq) || null
      const failedCount = selectedFrame ? (selectedFrame.checks || []).filter((check) => !check.passed).length : 0

      const protocolOptions = serialProtocols.slice()
      if (session && session.protocolId && !protocolOptions.some((item) => item.id === session.protocolId)) {
        protocolOptions.push({ id: session.protocolId, name: session.protocolId })
      }

      function loadLogs() {
        setLogsState('loading')
        setLogsError(null)
        postJson(LOG_API, { action: 'list' })
          .then((data) => {
            if (!mountedRef.current) return
            if (!data || !data.ok) {
              setLogsError((data && data.error) || { kind: 'log_list_failed', message: 'Could not list logs.' })
              setLogsState('error')
              return
            }
            setLogs(Array.isArray(data.logs) ? data.logs : [])
            setLogDir(data.logDir || '')
            setLogsState('ready')
          })
          .catch((err) => {
            if (!mountedRef.current) return
            setLogsError({ kind: err.kind || 'log_list_failed', message: err.message, detail: err.detail })
            setLogsState('error')
          })
      }

      React.useEffect(() => {
        mountedRef.current = true
        loadLogs()
        return () => {
          mountedRef.current = false
          playingRef.current = false
          if (timerRef.current != null) clearTimeout(timerRef.current)
        }
      }, [])

      function clearTimer() {
        if (timerRef.current != null) {
          clearTimeout(timerRef.current)
          timerRef.current = null
        }
      }

      function pausePlayback() {
        playingRef.current = false
        setPlaying(false)
        clearTimer()
      }

      function resetPlayback() {
        pausePlayback()
        bufferRef.current = []
        cursorRef.current = { offset: 0, state: null }
        doneRef.current = false
        setFrames([])
        setSelectedSeq(null)
        setStats(null)
        setDone(false)
        setBufferCount(0)
        setError(null)
        setCursorInfo({ offset: 0, chunks: 0 })
      }

      async function loadPage() {
        if (loadingRef.current || doneRef.current) return false
        const file = selectedNameRef.current
        if (!file) {
          setError({ kind: 'need_file', message: t('replay.needFile') })
          return false
        }
        loadingRef.current = true
        setLoadingPage(true)
        try {
          const request = {
            action: 'replay',
            file,
            protocolId: protocolIdRef.current,
            maxChunks: 80,
            offset: cursorRef.current.offset,
          }
          if (cursorRef.current.state) request.state = cursorRef.current.state
          const data = await postJson(LOG_API, request)
          if (!mountedRef.current) return false
          if (!data || !data.ok) {
            setError((data && data.error) || { kind: 'replay_failed', message: 'Replay failed.' })
            pausePlayback()
            return false
          }
          cursorRef.current = { offset: data.nextOffset, state: data.state }
          doneRef.current = !!data.done
          setDone(!!data.done)
          setStats(data.stats || null)
          if (data.log) setLogInfo(data.log)
          if (Array.isArray(data.frames) && data.frames.length > 0) {
            bufferRef.current.push(...data.frames)
            if (bufferRef.current.length > MAX_REPLAY_BUFFER) {
              bufferRef.current = bufferRef.current.slice(0, MAX_REPLAY_BUFFER)
            }
            setBufferCount(bufferRef.current.length)
          }
          setCursorInfo({ offset: data.nextOffset, chunks: data.stats ? data.stats.rxChunks : 0 })
          return true
        } catch (err) {
          if (mountedRef.current) {
            setError({ kind: err.kind || 'replay_failed', message: err.message, detail: err.detail })
            pausePlayback()
          }
          return false
        } finally {
          loadingRef.current = false
          if (mountedRef.current) setLoadingPage(false)
        }
      }

      async function nextFrame() {
        if (bufferRef.current.length === 0 && !doneRef.current) await loadPage()
        if (bufferRef.current.length === 0) {
          if (doneRef.current) pausePlayback()
          return false
        }
        const record = bufferRef.current.shift()
        setBufferCount(bufferRef.current.length)
        setFrames((previous) => {
          const next = previous.concat([record])
          return next.length > MAX_REPLAY_FRAMES ? next.slice(next.length - MAX_REPLAY_FRAMES) : next
        })
        setSelectedSeq(record.seq)
        return true
      }

      function schedulePlayback() {
        if (!playingRef.current) return
        if (bufferRef.current.length === 0 && !doneRef.current) {
          loadPage().finally(() => {
            if (playingRef.current) timerRef.current = setTimeout(schedulePlayback, 30)
          })
          return
        }
        nextFrame().then((shown) => {
          if (!playingRef.current) return
          if (!shown) {
            pausePlayback()
            return
          }
          timerRef.current = setTimeout(schedulePlayback, Math.max(40, Math.round(160 / speedRef.current)))
        })
      }

      async function play() {
        if (!selectedNameRef.current) {
          setError({ kind: 'need_file', message: t('replay.needFile') })
          return
        }
        if (doneRef.current && bufferRef.current.length === 0) {
          resetPlayback()
          await loadPage()
        }
        if (!mountedRef.current) return
        playingRef.current = true
        setPlaying(true)
        setError(null)
        schedulePlayback()
      }

      async function step() {
        pausePlayback()
        if (!selectedNameRef.current) {
          setError({ kind: 'need_file', message: t('replay.needFile') })
          return
        }
        await nextFrame()
      }

      async function reparse() {
        if (!selectedNameRef.current) {
          setError({ kind: 'need_file', message: t('replay.needFile') })
          return
        }
        pausePlayback()
        setBuilding(true)
        resetPlayback()
        try {
          await loadPage()
        } finally {
          if (mountedRef.current) setBuilding(false)
        }
      }

      async function reset() {
        pausePlayback()
        resetPlayback()
        await loadPage()
      }

      function selectLog(name) {
        setSelectedName(name)
        selectedNameRef.current = name
        pausePlayback()
        resetPlayback()
        const entry = logs.find((item) => item.name === name) || null
        setLogInfo(entry ? { name: entry.name, size: entry.size, session: entry.session, end: entry.end, complete: entry.complete } : null)
        if (entry && entry.session && entry.session.protocolId) {
          setProtocolId(entry.session.protocolId)
          protocolIdRef.current = entry.session.protocolId
        } else if (serialProtocols.length > 0) {
          setProtocolId(serialProtocols[0].id)
          protocolIdRef.current = serialProtocols[0].id
        }
      }

      function changeProtocol(nextId) {
        pausePlayback()
        setProtocolId(nextId)
        protocolIdRef.current = nextId
        resetPlayback()
      }

      function onRowClick(record) {
        pausePlayback()
        setSelectedSeq(record.seq)
      }

      const frameTable =
        frames.length === 0
          ? h('p', { className: 'rmcv-placeholder' }, icon('replay',32), logsState === 'loading' ? t('replay.loading') : logsState === 'error' ? t('replay.readError') : selectedName ? t('preview.play') : logs.length ? t('replay.select') : t('replay.empty'))
          : h(
              'div',
              { className: 'rmcv-frame-wrap' },
              h(
                'table',
                { className: 'rmcv-frame-table' },
                h(
                  'thead',
                  null,
                  h(
                    'tr',
                    null,
                    h('th', null, t('serial.col.time')),
                    h('th', null, t('serial.col.message')),
                    h('th', null, t('serial.col.status')),
                    h('th', null, t('serial.col.failed')),
                    h('th', null, t('serial.col.hex')),
                  ),
                ),
                h(
                  'tbody',
                  null,
                  frames.map((record) => {
                    const meta = STATUS_META[record.status] || STATUS_META.bad_request
                    const recordFailed = (record.checks || []).filter((check) => !check.passed).length
                    return h(
                      'tr',
                      {
                        key: record.seq,
                        className: record.seq === selectedSeq ? 'rmcv-row-selected' : '',
                        onClick: () => onRowClick(record),
                      },
                      h('td', { className: 'rmcv-mono' }, formatClockTime(record.ts)),
                      h('td', null, record.protocol && record.protocol.messageName ? record.protocol.messageName : t('nothing')),
                      h('td', null, h('span', { className: 'rmcv-badge ' + frameToneClass(record.status) }, t(meta.key))),
                      h('td', { className: 'rmcv-mono' }, recordFailed === 0 ? t('nothing') : String(recordFailed)),
                      h(
                        'td',
                        { className: 'rmcv-mono rmcv-hexcell', title: record.frame ? record.frame.hex : '' },
                        record.frame ? record.frame.hex : t('nothing'),
                      ),
                    )
                  }),
                ),
              ),
            )

      const detail = selectedFrame
        ? h(
            'div',
            { className: 'rmcv-serial-detail' },
            h(
              'h3',
              { className: 'rmcv-section-title' },
              t('replay.detail') + ' #' + selectedFrame.seq,
              h('span', { className: 'rmcv-section-sub' }, formatClockTime(selectedFrame.ts) + ' · ' + t('serial.col.failed') + ': ' + failedCount),
            ),
            h(
              'h3',
              { className: 'rmcv-section-title' },
              t('section.raw'),
              h('span', { className: 'rmcv-section-sub' }, t('raw.length') + ': ' + selectedFrame.frame.byteLength + ' B'),
            ),
            h(HexDump, { hex: selectedFrame.frame.hex, t }),
            h('h3', { className: 'rmcv-section-title' }, t('section.fields')),
            h(FieldTable, { fields: selectedFrame.fields || [], t }),
            h('h3', { className: 'rmcv-section-title' }, t('section.checks')),
            h(CheckTable, { checks: selectedFrame.checks || [], t }),
            h(
              'details',
              { className: 'rmcv-details' },
              h('summary', null, t('section.protocol')),
              h(
                'div',
                { className: 'rmcv-details-body' },
                h(
                  'dl',
                  { className: 'rmcv-kv' },
                  h('dt', null, t('proto.file')),
              h('dd', null, h('code', null, selectedFrame.protocol.file || '—')),
              h('dt', null, t('proto.message')),
              h('dd', null, selectedFrame.protocol.messageName || t('nothing')),
              h('dt', null, t('replay.recordedAt')),
              h('dd', null, formatClockTime(selectedFrame.ts)),
              h('dt', null, t('proto.expectedLength')),
              h('dd', null, selectedFrame.protocol.expectedLength != null ? selectedFrame.protocol.expectedLength + ' B' : '—'),
              h('dt', null, t('proto.header')),
              h('dd', null, h('code', null, selectedFrame.protocol.headerHex || '—')),
              h('dt', null, t('replay.logDir')),
              h('dd', null, h('code', null, selectedFrame.protocol.logFile || '—')),
                ),
              ),
            ),
          )
        : h('p', { className: 'rmcv-hint rmcv-serial-detail' }, t('replay.detailEmpty'))

      const statsChips = stats
        ? [
            [t('replay.stats.bytes'), stats.rxBytes],
            [t('replay.stats.chunks'), stats.rxChunks],
            [t('replay.stats.frames'), stats.frames],
            [t('replay.stats.passed'), stats.passed],
            [t('replay.stats.failed'), stats.failed],
            [t('replay.stats.residual'), stats.residualBufferBytes],
          ].map(([label, value], index) =>
            h('span', { className: 'rmcv-chip', key: 'stat-' + index }, label + ': ' + (value == null ? '—' : value)),
          )
        : []

      const logError = error
        ? h(
            'div',
            { className: 'rmcv-error-box' },
            h('p', { className: 'rmcv-section-title' }, t('replay.error') + ' · ' + (error.kind || 'log')),
            h('p', { className: 'rmcv-error-msg' }, error.message),
            error.detail && Object.keys(error.detail).length > 0
              ? h('pre', { className: 'rmcv-pre' }, JSON.stringify(error.detail, null, 2))
              : null,
          )
        : null

      return h(
        'div',
        { className: 'rmcv-layout rmcv-replay-layout' },
        h(
          'section',
          { className: 'rmcv-panel' },
          h('h2', { className: 'rmcv-panel-title' }, icon('replay'), t('replay.title')),
          h(
            'div',
            { className: 'rmcv-field' },
            h('span', { className: 'rmcv-label' }, t('replay.files')),
            h(
              'div',
              { className: 'rmcv-inline' },
              h(
                'select',
                {
                  className: 'rmcv-select',
                  value: selectedName,
                  onChange: (event) => selectLog(event.target.value),
                },
                h('option', { value: '' }, t('replay.select')),
                logs.map((entry) =>
                  h(
                    'option',
                    { key: entry.name, value: entry.name },
                    entry.name +
                      ' · ' +
                      formatByteSize(entry.size) +
                      (entry.complete ? '' : ' · ' + t('replay.incomplete')),
                  ),
                ),
              ),
              h(
                'button',
                { type: 'button', className: 'rmcv-btn', disabled: logsState === 'loading', onClick: loadLogs },
                logsState === 'loading' ? t('replay.loading') : t('replay.refresh'),
              ),
            ),
            logDir ? h('p', { className: 'rmcv-hint' }, t('replay.logDir') + ': ' + logDir) : null,
          ),
          logsState === 'error'
            ? h(
                'div',
                { className: 'rmcv-error-box' },
                h('p', { className: 'rmcv-section-title' }, t('replay.readError') + ' · ' + (logsError && logsError.kind ? logsError.kind : 'list')),
                h('p', { className: 'rmcv-error-msg' }, (logsError && logsError.message) || t('replay.readError')),
              )
            : null,

          selectedLog
            ? h(
                'div',
                { className: 'rmcv-field rmcv-log-info' },
                h('span', { className: 'rmcv-label' }, t('replay.fileInfo')),
                h(
                  'dl',
                  { className: 'rmcv-kv' },
                  h('dt', null, t('replay.size')),
                  h('dd', null, formatByteSize(selectedLog.size)),
                  h('dt', null, t('replay.recordedAt')),
                  h('dd', null, session && session.startedAt ? session.startedAt : t('nothing')),
                  h('dt', null, t('replay.device')),
                  h('dd', null, h('code', null, (session && session.port) || '—')),
                  h('dt', null, t('replay.recordedProtocol')),
                  h('dd', null, (session && session.protocolId) || '—'),
                  h('dt', null, t('replay.complete')),
                  h(
                    'dd',
                    null,
                    h(
                      'span',
                      { className: 'rmcv-badge ' + (selectedLog.complete ? 'rmcv-pass' : 'rmcv-warn') },
                      selectedLog.complete ? t('replay.complete') : t('replay.incomplete'),
                    ),
                  ),
                  logEnd && logEnd.reason ? h('dt', null, 'End') : null,
                  logEnd && logEnd.reason ? h('dd', null, String(logEnd.reason)) : null,
                ),
                h(
                  'a',
                  {
                    className: 'rmcv-btn',
                    href: LOG_DOWNLOAD + '?name=' + encodeURIComponent(selectedLog.name),
                    download: selectedLog.name,
                  },
                  t('replay.download'),
                ),
              )
            : null,
          h(
            'label',
            { className: 'rmcv-field' },
            h('span', { className: 'rmcv-label' }, t('replay.protocol')),
            h(
              'select',
              { className: 'rmcv-select', value: protocolId, onChange: (event) => changeProtocol(event.target.value) },
              protocolOptions.map((item) => h('option', { key: item.id, value: item.id, title:item.id }, item.name)),
            ),
            h('p', { className: 'rmcv-hint' }, t('replay.selectProtocolHint')),
          ),
          h(
            'div',
            { className: 'rmcv-actions' },
            h(
              'button',
              { type: 'button', className: 'rmcv-btn rmcv-btn-primary', disabled: !selectedName || building, onClick: reparse },
              building ? t('replay.loading') : t('replay.reparse'),
            ),
            h('button', { type: 'button', className: 'rmcv-btn', disabled: !selectedName, onClick: step }, t('replay.step')),
            h('button', { type: 'button', className: 'rmcv-btn', disabled: !selectedName, onClick: reset }, t('replay.reset')),
          ),
          h(
            'label',
            { className: 'rmcv-field' },
            h('span', { className: 'rmcv-label' }, t('replay.speed')),
            h(
              'select',
              { className: 'rmcv-select', value: String(speed), onChange: (event) => setSpeed(Number(event.target.value)) },
              [0.5, 1, 2, 4].map((value) =>
                h('option', { key: value, value: String(value) }, t('replay.speedX', { speed: value })),
              ),
            ),
          ),
          statsChips.length > 0 ? h('div', { className: 'rmcv-replay-stats' }, statsChips) : null,
          logError,
        ),
        h(
          'section',
          { className: 'rmcv-panel rmcv-replay-results' },
          h(
            'h2',
            { className: 'rmcv-panel-title' },
            icon('list'), t('replay.frames'),
            h(
              'span',
              { className: 'rmcv-section-sub' },
              t('replay.progress', { shown: frames.length, chunks: stats ? stats.rxChunks : 0 }) +
                (done ? ' · ' + t('replay.done') : ''),
            ),
          ),
          h(
            'div',
            { className: 'rmcv-toolbar' },
            h(
              'button',
              {
                type: 'button',
                className: 'rmcv-btn rmcv-btn-primary',
                disabled: !selectedName,
                onClick: playing ? pausePlayback : play,
              },
              playing ? t('replay.pause') : t('replay.play'),
            ),
            loadingPage ? h('span', { className: 'rmcv-chip' }, t('replay.loading')) : null,
            bufferCount > 0 ? h('span', { className: 'rmcv-chip' }, t('replay.buffering') + ' ' + bufferCount) : null,
            done ? h('span', { className: 'rmcv-chip' }, t('replay.done')) : null,
            h('span', { className: 'rmcv-spacer' }),
            h('span', { className: 'rmcv-hint' }, t('replay.bufferLimit', { max: MAX_REPLAY_FRAMES })),
          ),
          frameTable,
          frames.length > 0 ? detail : null,
        ),
      )
    }

    function SerialPanel(props) {
      const t = props.t
      const catalog = props.catalog
      const localeId = props.localeId
      const serialProtocols = (catalog && Array.isArray(catalog.protocols) ? catalog.protocols : []).filter(
        (item) => item.transport === 'serial',
      )
      const [protocolId, setProtocolId] = React.useState(serialProtocols.length > 0 ? serialProtocols[0].id : '')
      const protocol = serialProtocols.find((item) => item.id === protocolId) || null
      const protocolBaud = protocol && protocol.transportConfig ? protocol.transportConfig.baudrate : null
      const [baud, setBaud] = React.useState(protocolBaud == null ? '' : String(protocolBaud))
      const [ports, setPorts] = React.useState([])
      const [portsState, setPortsState] = React.useState('loading')
      const [portsError, setPortsError] = React.useState(null)
      const [selectedPort, setSelectedPort] = React.useState('')
      const [useManual, setUseManual] = React.useState(false)
      const [manualPath, setManualPath] = React.useState('')
      const [status, setStatus] = React.useState(null)
      const [busy, setBusy] = React.useState(null)
      const [error, setError] = React.useState(null)
      const [frames, setFrames] = React.useState([])
      const [selectedSeq, setSelectedSeq] = React.useState(null)
      const [received, setReceived] = React.useState(0)
      const [streamState, setStreamState] = React.useState('connecting')
      const [notice, setNotice] = React.useState(null)
      const [recordingBusy, setRecordingBusy] = React.useState(null)
      const mountedRef = React.useRef(true)
      const esRef = React.useRef(null)
      const pendingFramesRef = React.useRef([])
      const flushTimerRef = React.useRef(null)

      const connected = !!(status && status.connected)
      const recording = status && status.recording ? status.recording : null
      const recordingActive = !!(recording && recording.active)
      const workerInfo = status && status.worker ? status.worker : null
      const portInfo = ports.find((item) => item.device === selectedPort) || null
      const streamKey =
        streamState === 'open' ? 'serial.stream.open' : streamState === 'lost' ? 'serial.stream.lost' : 'serial.stream.connecting'
      const baudNumber = Number(baud)
      const baudValid = baud.trim() !== '' && Number.isInteger(baudNumber) && baudNumber >= 1 && baudNumber <= 4000000
      const effectivePort = useManual ? manualPath.trim() : selectedPort
      const canConnect = !busy && !connected && protocol != null && effectivePort !== '' && baudValid
      const connectionState = connected
        ? 'connected'
        : busy === 'connect'
          ? 'connecting'
          : error || (status && status.lastError)
            ? 'error'
            : 'disconnected'
      const connectionTone = connectionState === 'connected' ? 'success' : connectionState === 'error' ? 'error' : 'idle'
      const connectionText =
        t('serial.state.' + connectionState) +
        (connected && status && status.port ? ' · ' + status.port : '') +
        (connected && status && status.baudrate ? ' · ' + status.baudrate + ' baud' : '')
      const selectedFrame = frames.find((record) => record.seq === selectedSeq) || null
      const failedCount = selectedFrame ? (selectedFrame.checks || []).filter((check) => !check.passed).length : 0

      function applyStatus(next) {
        if (!next || typeof next !== 'object') return
        setStatus((previous) => {
          const merged = Object.assign({}, previous || {}, next)
          if (next.worker) merged.worker = next.worker
          return merged
        })
        if (next.lastError) setError(next.lastError)
        else if (next.connected) setError(null)
      }

      function queueFrame(record) {
        pendingFramesRef.current.push(record)
        if (flushTimerRef.current != null) return
        flushTimerRef.current = setTimeout(() => {
          flushTimerRef.current = null
          const pending = pendingFramesRef.current
          pendingFramesRef.current = []
          if (!mountedRef.current || pending.length === 0) return
          const newestFirst = pending.slice().reverse()
          setFrames((previous) => {
            const merged = newestFirst.concat(previous)
            return merged.length > MAX_SERIAL_FRAMES ? merged.slice(0, MAX_SERIAL_FRAMES) : merged
          })
          setReceived((count) => count + pending.length)
        }, 80)
      }

      async function refreshPorts() {
        setPortsState('loading')
        setPortsError(null)
        try {
          const data = await postJson(SERIAL_API, { action: 'list_ports' })
          if (!mountedRef.current) return
          if (!data.ok) {
            setPortsError(data.error || { kind: 'port_enumeration_failed', message: 'Port enumeration failed.' })
            setPortsState('error')
            return
          }
          const list = data.data && Array.isArray(data.data.ports) ? data.data.ports : []
          setPorts(list)
          setPortsState('ready')
          if (selectedPort !== '' && !list.some((item) => item.device === selectedPort)) setSelectedPort('')
        } catch (err) {
          if (!mountedRef.current) return
          setPortsError({ kind: err.kind || 'bridge_error', message: err.message, detail: err.detail })
          setPortsState('error')
        }
      }

      async function requestStatus() {
        try {
          const data = await postJson(SERIAL_API, { action: 'status' })
          if (!mountedRef.current) return
          if (data.ok) applyStatus(data.data)
        } catch {
          /* the SSE error path reports it */
        }
      }

      React.useEffect(() => {
        mountedRef.current = true
        refreshPorts()
        requestStatus()
        let stream
        try {
          stream = new EventSource(SERIAL_STREAM)
        } catch {
          setStreamState('lost')
          return () => {}
        }
        esRef.current = stream
        stream.onopen = () => {
          if (!mountedRef.current) return
          setStreamState('open')
          requestStatus()
        }
        stream.onerror = () => {
          if (mountedRef.current) setStreamState('lost')
        }
        stream.addEventListener('status', (event) => {
          if (!mountedRef.current) return
          try {
            applyStatus(JSON.parse(event.data))
          } catch {
            /* ignore malformed frame */
          }
        })
        stream.addEventListener('frame', (event) => {
          if (!mountedRef.current) return
          try {
            queueFrame(JSON.parse(event.data))
          } catch {
            /* ignore malformed frame */
          }
        })
        stream.addEventListener('error', (event) => {
          if (!mountedRef.current) return
          if (!event || typeof event.data !== 'string') {
            setStreamState('lost')
            return
          }
          try {
            setError(JSON.parse(event.data))
          } catch {
            /* ignore malformed event */
          }
        })
        stream.addEventListener('notice', (event) => {
          if (!mountedRef.current) return
          try {
            const payload = JSON.parse(event.data)
            if (payload && payload.kind === 'frames_dropped') setNotice({ count: payload.count })
          } catch {
            /* ignore malformed notice */
          }
        })
        return () => {
          mountedRef.current = false
          if (flushTimerRef.current != null) {
            clearTimeout(flushTimerRef.current)
            flushTimerRef.current = null
          }
          try {
            stream.close()
          } catch {
            /* already closed */
          }
          esRef.current = null
          pendingFramesRef.current = []
        }
      }, [])

      React.useEffect(() => {
        if (selectedSeq != null && !frames.some((record) => record.seq === selectedSeq)) setSelectedSeq(null)
      }, [frames])

      function changeProtocol(nextId) {
        const next = serialProtocols.find((item) => item.id === nextId) || null
        setProtocolId(nextId)
        const nextBaud = next && next.transportConfig ? next.transportConfig.baudrate : null
        setBaud(nextBaud == null ? '' : String(nextBaud))
        setError(null)
      }

      async function connect() {
        if (!canConnect) return
        setBusy('connect')
        setError(null)
        setNotice(null)
        try {
          const payload = {
            action: 'open',
            protocolId,
            port: effectivePort,
            baudrate: baudNumber,
          }
          const messageName = defaultMessage(protocol)
          if (messageName) payload.messageName = messageName
          const data = await postJson(SERIAL_API, payload)
          if (!mountedRef.current) return
          if (!data.ok) {
            setError(data.error || { kind: 'serial_open_failed', message: 'Open failed.' })
            setStatus((previous) => Object.assign({}, previous || {}, { connected: false, port: effectivePort, lastError: data.error }))
            return
          }
          applyStatus(data.data)
          setFrames([])
          setReceived(0)
          setSelectedSeq(null)
        } catch (err) {
          if (!mountedRef.current) return
          setError({ kind: err.kind || 'bridge_error', message: err.message, detail: err.detail })
        } finally {
          if (mountedRef.current) setBusy(null)
        }
      }

      async function disconnect() {
        if (busy) return
        setBusy('disconnect')
        try {
          const data = await postJson(SERIAL_API, { action: 'close' })
          if (!mountedRef.current) return
          if (data.ok) applyStatus(data.data)
          else setError(data.error || { kind: 'bridge_error', message: 'Close failed.' })
        } catch (err) {
          if (!mountedRef.current) return
          setError({ kind: err.kind || 'bridge_error', message: err.message, detail: err.detail })
        } finally {
          if (mountedRef.current) setBusy(null)
        }
      }

      function clearFrames() {
        setFrames([])
        setSelectedSeq(null)
        setReceived(0)
      }

      async function startRecording() {
        if (!connected || recordingBusy) return
        setRecordingBusy('start')
        setError(null)
        try {
          const data = await postJson(SERIAL_API, { action: 'record_start' })
          if (!mountedRef.current) return
          if (data.ok) applyStatus(data.data)
          else setError(data.error || { kind: 'record_start_failed', message: 'Recording could not start.' })
        } catch (err) {
          if (mountedRef.current) setError({ kind: err.kind || 'bridge_error', message: err.message, detail: err.detail })
        } finally {
          if (mountedRef.current) setRecordingBusy(null)
        }
      }

      async function stopRecording() {
        if (recordingBusy) return
        setRecordingBusy('stop')
        try {
          const data = await postJson(SERIAL_API, { action: 'record_stop' })
          if (!mountedRef.current) return
          if (data.ok) applyStatus(data.data)
          else setError(data.error || { kind: 'record_stop_failed', message: 'Recording could not stop.' })
        } catch (err) {
          if (mountedRef.current) setError({ kind: err.kind || 'bridge_error', message: err.message, detail: err.detail })
        } finally {
          if (mountedRef.current) setRecordingBusy(null)
        }
      }

      const locked = connected || busy != null
      const protocolField = h(
        'label',
        { className: 'rmcv-field' },
        h('span', { className: 'rmcv-label' }, t('serial.protocol')),
        h(
          'select',
          {
            className: 'rmcv-select',
            value: protocolId,
            disabled: locked,
            onChange: (event) => changeProtocol(event.target.value),
          },
          serialProtocols.map((item) => h('option', { key: item.id, value: item.id, title:item.id }, item.name)),
        ),
        protocol && protocol.transportConfig && protocol.transportConfig.headerHex
          ? h('p', { className: 'rmcv-hint' }, t('input.transport.serial') + ' · header ' + protocol.transportConfig.headerHex)
          : null,
      )

      const baudField = h(
        'label',
        { className: 'rmcv-field' },
        h('span', { className: 'rmcv-label' }, t('serial.baud')),
        h('input', {
          className: 'rmcv-input',
          type: 'number',
          min: 1,
          max: 4000000,
          value: baud,
          disabled: locked,
          onChange: (event) => setBaud(event.target.value),
        }),
        protocolBaud != null
          ? h('p', { className: 'rmcv-hint' }, t('serial.baud.default', { baud: protocolBaud }))
          : h('p', { className: 'rmcv-hint' }, t('serial.baud.manual')),
        baud.trim() !== '' && !baudValid ? h('p', { className: 'rmcv-error-text' }, t('serial.baud.invalid')) : null,
      )

      const deviceField = h(
        'div',
        { className: 'rmcv-field' },
        h('span', { className: 'rmcv-label' }, t('serial.device')),
        h(
          'div',
          { className: 'rmcv-inline' },
          h(
            'select',
            {
              className: 'rmcv-select',
              value: selectedPort,
              disabled: locked || useManual,
              onChange: (event) => setSelectedPort(event.target.value),
            },
            h('option', { value: '' }, t('serial.device.placeholder')),
            ports.map((item) =>
              h(
                'option',
                { key: item.device, value: item.device },
                item.device + (item.description && item.description !== 'n/a' ? ' — ' + item.description : ''),
              ),
            ),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'rmcv-btn',
              disabled: locked || portsState === 'loading',
              onClick: refreshPorts,
            },
            portsState === 'loading' ? t('serial.refreshing') : t('serial.refresh'),
          ),
        ),
        portInfo
          ? h(
              'p',
              { className: 'rmcv-hint' },
              t('serial.device.detail', { description: portInfo.description || '—' }) +
                (portInfo.hwid ? ' · ' + t('serial.device.hwid', { hwid: portInfo.hwid }) : ''),
            )
          : null,
        portsState === 'ready' && ports.length === 0 && !useManual
          ? h('p', { className: 'rmcv-hint' }, t('serial.device.none'))
          : null,
        portsError
          ? h(
              'div',
              { className: 'rmcv-error-box' },
              h('p', { className: 'rmcv-section-title' }, t('serial.error.title') + ' · ' + (portsError.kind || 'ports')),
              h('p', { className: 'rmcv-error-msg' }, portsError.message),
              h('p', { className: 'rmcv-error-hint' }, t(serialHintKey(portsError.kind))),
            )
          : null,
      )

      const manualField = h(
        'div',
        { className: 'rmcv-field' },
        h(
          'label',
          { className: 'rmcv-checkbox' },
          h('input', {
            type: 'checkbox',
            checked: useManual,
            disabled: locked,
            onChange: (event) => setUseManual(event.target.checked),
          }),
          t('serial.manual'),
        ),
        useManual
          ? h('input', {
              className: 'rmcv-input',
              value: manualPath,
              placeholder: t('serial.manual.placeholder'),
              spellCheck: false,
              disabled: locked,
              onChange: (event) => setManualPath(event.target.value),
            })
          : null,
        useManual ? h('p', { className: 'rmcv-hint' }, t('serial.manual.hint')) : null,
      )

      const connectActions = h(
        'div',
        { className: 'rmcv-actions' },
        h(
          'button',
          { type: 'button', className: 'rmcv-btn rmcv-btn-primary', disabled: !canConnect, onClick: connect },
          busy === 'connect' ? t('serial.connecting') : t('serial.connect'),
        ),
        connected
          ? h(
              'button',
              { type: 'button', className: 'rmcv-btn', disabled: busy != null, onClick: disconnect },
              busy === 'disconnect' ? t('serial.disconnecting') : t('serial.disconnect'),
            )
          : null,
      )

      const connectionMeta = connected
        ? h(
            'dl',
            { className: 'rmcv-kv rmcv-serial-meta' },
            h('dt', null, t('serial.state.label')),
            h('dd', null, (status.protocolName || '') + (status.messageName ? ' · ' + status.messageName : '')),
            h('dt', null, 'Port'),
            h('dd', null, h('code', null, status.port || '—')),
            h('dt', null, t('serial.baud')),
            h('dd', null, status.baudrate != null ? status.baudrate + ' baud' : '—'),
            h('dt', null, t('serial.stats')),
            h(
              'dd',
              null,
              t('serial.stats.frames') + ' ' + (status.framesReceived == null ? 0 : status.framesReceived) +
                ' · ' + t('serial.stats.bytes') + ' ' + (status.bytesReceived == null ? 0 : status.bytesReceived) +
                ' · ' + t('serial.stats.errors') + ' ' + (status.errorCount == null ? 0 : status.errorCount),
            ),
            workerInfo
              ? h('dt', null, t('serial.worker'))
              : null,
            workerInfo
              ? h(
                  'dd',
                  null,
                  t('serial.worker.python') + ' ' + (workerInfo.python || '?') +
                    ' · ' + t('serial.worker.pyserial') + ' ' + (workerInfo.pyserial || '?') +
                    (workerInfo.git && workerInfo.git.commitShort ? ' · ' + t('serial.worker.commit') + ' ' + workerInfo.git.commitShort : ''),
                )
              : null,
          )
        : null

      const recordingState = recordingActive
        ? 'active'
        : recording && recording.error
          ? 'error'
          : recording && recording.stoppedAt
            ? 'stopped'
            : 'idle'
      const recordingStateTone = recordingState === 'active' ? 'success' : recordingState === 'error' ? 'error' : 'idle'
      const recordingFiles = recording && Array.isArray(recording.files) ? recording.files : []
      const currentRecordingFile =
        recording && (recording.file || (recordingFiles.length > 0 ? recordingFiles[recordingFiles.length - 1].name : null))
      const recordBox = h(
        'div',
        { className: 'rmcv-record-box' },
        h(
          'h3',
          { className: 'rmcv-section-title' },
          t('record.title'),

        ),
        h(
          'div',
          { className: 'rmcv-actions rmcv-record-actions' },
          h(
            'button',
            {
              type: 'button',
              className: 'rmcv-btn rmcv-btn-primary',
              disabled: !connected || recordingBusy != null || recordingActive,
              onClick: startRecording,
            },
            recordingBusy === 'start' ? t('record.starting') : t('record.start'),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'rmcv-btn',
              disabled: !recordingActive || recordingBusy != null,
              onClick: stopRecording,
            },
            recordingBusy === 'stop' ? t('record.stopping') : t('record.stop'),
          ),
          h(
            'span',
            { className: 'rmcv-chip ' + toneClass(recordingStateTone) },
            t('record.state.' + recordingState) +
              (recordingActive && recording ? ' · ' + t('record.bytesShort', { bytes: recording.bytes || 0 }) : ''),
          ),
        ),
        recording && (recording.bytes > 0 || recordingFiles.length > 0 || recordingActive)
          ? h(
              'dl',
              { className: 'rmcv-kv rmcv-record-meta' },
              h('dt', null, t('record.bytesLabel')),
              h('dd', null, t('record.bytes', { bytes: recording.bytes || 0, chunks: recording.chunks || 0 })),
              currentRecordingFile ? h('dt', null, t('record.file')) : null,
              currentRecordingFile ? h('dd', null, h('code', null, currentRecordingFile)) : null,
              recording.part > 1 ? h('dt', null, t('record.part', { part: recording.part })) : null,
              recording.part > 1 ? h('dd', null, String(recording.part)) : null,
              h('dt', null, t('record.dir')),
              h('dd', null, h('code', null, recording.logDir || '—')),
            )
          : null,
        !connected && !recordingActive
          ? h('p', { className: 'rmcv-hint' }, t('record.requiresConnection'))
          : null,
        recording && recording.error
          ? h(
              'div',
              { className: 'rmcv-error-box' },
              h('p', { className: 'rmcv-section-title' }, t('record.state.error') + ' · ' + (recording.error.kind || 'log')),
              h('p', { className: 'rmcv-error-msg' }, recording.error.message),
              h('p', { className: 'rmcv-error-hint' }, t('record.errorHint')),
              recording.error.detail && Object.keys(recording.error.detail).length > 0
                ? h('pre', { className: 'rmcv-pre' }, JSON.stringify(recording.error.detail, null, 2))
                : null,
            )
          : null,
        h('p', { className: 'rmcv-hint' }, t('record.note')),
      )

      const connectionError = error
        ? h(
            'div',
            { className: 'rmcv-error-box' },
            h('p', { className: 'rmcv-section-title' }, t('serial.error.title') + ' · ' + (error.kind || 'error')),
            h('p', { className: 'rmcv-error-msg' }, error.message),
            h('p', { className: 'rmcv-error-hint' }, t(serialHintKey(error.kind))),
            error.detail && Object.keys(error.detail).length > 0
              ? h('pre', { className: 'rmcv-pre' }, JSON.stringify(error.detail, null, 2))
              : null,
          )
        : null

      const frameTable =
        frames.length === 0
          ? h('p', { className: 'rmcv-placeholder' }, icon('serial',32), t('serial.frames.empty'))
          : h(
              'div',
              { className: 'rmcv-frame-wrap' },
              h(
                'table',
                { className: 'rmcv-frame-table' },
                h(
                  'thead',
                  null,
                  h(
                    'tr',
                    null,
                    h('th', null, t('serial.col.time')),
                    h('th', null, t('serial.col.message')),
                    h('th', null, t('serial.col.status')),
                    h('th', null, t('serial.col.length')),
                    h('th', null, t('serial.col.failed')),
                    h('th', null, t('serial.col.hex')),
                  ),
                ),
                h(
                  'tbody',
                  null,
                  frames.map((record) => {
                    const meta = STATUS_META[record.status] || STATUS_META.bad_request
                    const recordFailed = (record.checks || []).filter((check) => !check.passed).length
                    return h(
                      'tr',
                      {
                        key: record.seq,
                        className: record.seq === selectedSeq ? 'rmcv-row-selected' : '',
                        onClick: () => setSelectedSeq(record.seq),
                      },
                      h('td', { className: 'rmcv-mono' }, formatClockTime(record.ts)),
                      h('td', null, record.protocol && record.protocol.messageName ? record.protocol.messageName : t('nothing')),
                      h('td', null, h('span', { className: 'rmcv-badge ' + frameToneClass(record.status) }, t(meta.key))),
                      h('td', { className: 'rmcv-mono' }, record.frame ? String(record.frame.byteLength) : t('nothing')),
                      h('td', { className: 'rmcv-mono' }, recordFailed === 0 ? t('nothing') : String(recordFailed)),
                      h(
                        'td',
                        { className: 'rmcv-mono rmcv-hexcell', title: record.frame ? record.frame.hex : '' },
                        record.frame ? record.frame.hex : t('nothing'),
                      ),
                    )
                  }),
                ),
              ),
            )

      const detail = selectedFrame
        ? h(
            'div',
            { className: 'rmcv-serial-detail' },
            h(
              'h3',
              { className: 'rmcv-section-title' },
              t('serial.detail.title') + ' #' + selectedFrame.seq,
              h('span', { className: 'rmcv-section-sub' }, formatClockTime(selectedFrame.ts) + ' · ' + t('serial.col.failed') + ': ' + failedCount),
            ),
            selectedFrame.error
              ? h(
                  'div',
                  { className: 'rmcv-error-box' },
                  h('p', { className: 'rmcv-section-title' }, t('serial.error.title') + ' · ' + (selectedFrame.error.kind || 'error')),
                  h('p', { className: 'rmcv-error-msg' }, selectedFrame.error.message),
                )
              : null,
            h(
              'h3',
              { className: 'rmcv-section-title' },
              t('section.raw'),
              h('span', { className: 'rmcv-section-sub' }, t('raw.length') + ': ' + selectedFrame.frame.byteLength + ' B'),
            ),
            h(HexDump, { hex: selectedFrame.frame.hex, t }),
            h('h3', { className: 'rmcv-section-title' }, t('section.fields')),
            h(FieldTable, { fields: selectedFrame.fields || [], t }),
            h('h3', { className: 'rmcv-section-title' }, t('section.checks')),
            h(CheckTable, { checks: selectedFrame.checks || [], t }),
            h(
              'details',
              { className: 'rmcv-details' },
              h('summary', null, t('section.protocol')),
              h(
                'div',
                { className: 'rmcv-details-body' },
                h(
                  'dl',
                  { className: 'rmcv-kv' },
                  h('dt', null, t('proto.file')),
              h('dd', null, h('code', null, selectedFrame.protocol.file || '—')),
              h('dt', null, t('proto.message')),
              h('dd', null, selectedFrame.protocol.messageName || t('nothing')),
              h('dt', null, 'Port'),
              h('dd', null, h('code', null, selectedFrame.protocol.port || '—')),
              h('dt', null, t('proto.baudrate')),
              h('dd', null, selectedFrame.protocol.baudrate != null ? String(selectedFrame.protocol.baudrate) : '—'),
              h('dt', null, t('proto.expectedLength')),
              h('dd', null, selectedFrame.protocol.expectedLength != null ? selectedFrame.protocol.expectedLength + ' B' : '—'),
              h('dt', null, t('proto.header')),
              h('dd', null, h('code', null, selectedFrame.protocol.headerHex || '—')),
                ),
              ),
            ),
          )
        : h('p', { className: 'rmcv-hint rmcv-serial-detail' }, t('serial.detail.empty'))

      return h(
        'div',
        { className: 'rmcv-layout rmcv-serial-layout' },
        h(
          'section',
          { className: 'rmcv-panel' },
          h('h2', { className: 'rmcv-panel-title' }, icon('serial'), t('serial.connection')),
          protocolField,
          baudField,
          deviceField,
          manualField,
          h(
            'div',
            { className: 'rmcv-actiongroup' },
            h('div', { className: 'rmcv-status ' + toneClass(connectionTone) }, h('span', { className: 'rmcv-status-dot' }), connectionText),
            connectActions,
          ),
          connectionMeta,
          recordBox,
          connectionError,
          h('p', { className: 'rmcv-note' }, t('serial.notice.noAutoConnect')),
          h('p', { className: 'rmcv-note rmcv-note-tight' }, t('serial.notice.readOnly')),
          locked ? h('p', { className: 'rmcv-hint' }, t('serial.notice.locked')) : null,
        ),
        h(
          'section',
          { className: 'rmcv-panel rmcv-serial-results' },
          h(
            'h2',
            { className: 'rmcv-panel-title' },
            icon('list'), t('serial.frames.title'),
            h('span', { className: 'rmcv-section-sub' }, t('serial.frames.count', { count: frames.length, max: MAX_SERIAL_FRAMES })),
          ),
          h(
            'div',
            { className: 'rmcv-toolbar' },
            h('span', { className: 'rmcv-chip' }, t('serial.frames.total', { total: received })),
            h('span', { className: 'rmcv-chip' }, t(streamKey)),
            h('span', { className: 'rmcv-spacer' }),
            h(
              'button',
              { type: 'button', className: 'rmcv-btn', disabled: frames.length === 0, onClick: clearFrames },
              t('serial.frames.clear'),
            ),
          ),

          notice
            ? h('p', { className: 'rmcv-notice' }, t('serial.notice.dropped', { count: notice.count }) + ' ')
            : null,
          frameTable,
          frames.length > 0 ? detail : null,
        ),
      )
    }

    function WorkbenchView(props) {
      const t = props.t
      const localeService = props.localeService
      const [localeId, setLocaleId] = React.useState(localeService ? localeService.getLocale().active : 'en')
      const [catalogStatus, setCatalogStatus] = React.useState('loading')
      const [catalog, setCatalog] = React.useState(null)
      const [catalogError, setCatalogError] = React.useState(null)
      const [protocolId, setProtocolId] = React.useState('')
      const [canId, setCanId] = React.useState('')
      const [messageName, setMessageName] = React.useState('')
      const [hex, setHex] = React.useState('')
      const [sampleId, setSampleId] = React.useState('')
      const [result, setResult] = React.useState(null)
      const [requestError, setRequestError] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [mode, setMode] = React.useState('manual')
      const abortRef = React.useRef(null)
      const catalogAbortRef = React.useRef(null)

      React.useEffect(() => {
        if (!localeService) return undefined
        const off = localeService.subscribe(() => setLocaleId(localeService.getLocale().active))
        return off
      }, [])

      function loadCatalog() {
        if (catalogAbortRef.current) catalogAbortRef.current.abort()
        const controller = new AbortController()
        catalogAbortRef.current = controller
        setCatalogStatus('loading')
        setCatalogError(null)
        requestJson({ action: 'catalog' }, controller.signal)
          .then((data) => {
            if (controller.signal.aborted) return
            if (!data || data.ok !== true) {
              setCatalogError((data && data.error) || { kind: 'catalog_error', message: 'Catalog unavailable.' })
              setCatalogStatus('error')
              return
            }
            setCatalog(data)
            setCatalogStatus('ready')
            const protocols = Array.isArray(data.protocols) ? data.protocols : []
            const existing = protocols.find((item) => item.id === protocolId)
            const preferred =
              existing ||
              protocols.find((item) => item.id === 'dart_openmv_v1') ||
              protocols[0] ||
              null
            if (preferred) {
              const selection = selectionForProtocol(preferred)
              setProtocolId(selection.protocolId)
              setCanId(selection.canId)
              setMessageName(selection.messageName)
              setHex(selection.hex)
              setSampleId(selection.sampleId)
            }
          })
          .catch((error) => {
            if (controller.signal.aborted) return
            setCatalogError({ kind: error.kind || 'catalog_error', message: error.message, detail: error.detail })
            setCatalogStatus('error')
          })
      }

      React.useEffect(() => {
        loadCatalog()
        return () => {
          if (catalogAbortRef.current) catalogAbortRef.current.abort()
          if (abortRef.current) abortRef.current.abort()
        }
      }, [])

      const protocols = catalog && Array.isArray(catalog.protocols) ? catalog.protocols : []
      const protocol = protocols.find((item) => item.id === protocolId) || null
      const messages = protocol && Array.isArray(protocol.messages) ? protocol.messages : []
      const serialMessages = messages.filter((message) => message.frameLength != null)
      const canMessages = messages.filter((message) => message.id)
      const samples = protocol && Array.isArray(protocol.samples) ? protocol.samples : []
      const isCan = protocol && protocol.transport === 'socketcan'
      const analysis = analyzeHex(hex)
      const localError = hex.trim() === '' ? null : localHexError(analysis, t)
      const canIdError =
        isCan && canId.trim() !== '' && !/^(0x)?[0-9a-fA-F]{1,8}$/.test(canId.trim()) ? t('input.canId.error') : null
      const canParse = !busy && hex.trim() !== '' && !localError && !canIdError && protocol != null
      const activeStatus = result && result.status ? result.status : null
      const statusMeta = activeStatus && STATUS_META[activeStatus] ? STATUS_META[activeStatus] : STATUS_META.idle
      const selectedSample = samples.find((sample) => sample.id === sampleId) || null
      const engine = (result && result.engine) || (catalog && catalog.adapter) || null
      const git = engine && engine.git ? engine.git : null
      const hasSerialProtocols = protocols.some((item) => item.transport === 'serial')

      function setProtocol(nextId) {
        const next = protocols.find((item) => item.id === nextId) || null
        const selection = selectionForProtocol(next)
        setProtocolId(selection.protocolId)
        setCanId(selection.canId)
        setMessageName(selection.messageName)
        setHex(selection.hex)
        setSampleId(selection.sampleId)
        setResult(null)
        setRequestError(null)
      }

      function chooseSample(nextId) {
        setSampleId(nextId)
        const sample = samples.find((item) => item.id === nextId) || null
        if (sample == null) return
        setHex(sample.hex)
        setCanId(defaultCanId(protocol, sample))
        setMessageName(sample.messageName || defaultMessage(protocol))
        setResult(null)
        setRequestError(null)
      }

      function parse() {
        if (!canParse) return
        if (abortRef.current) abortRef.current.abort()
        const controller = new AbortController()
        abortRef.current = controller
        setBusy(true)
        setRequestError(null)
        const payload = { action: 'parse', protocolId, hex }
        if (isCan) payload.canId = canId.trim()
        else if (messageName) payload.messageName = messageName
        requestJson(payload, controller.signal)
          .then((data) => {
            if (controller.signal.aborted) return
            setResult(data || null)
            setBusy(false)
          })
          .catch((error) => {
            if (controller.signal.aborted) return
            setResult(null)
            setRequestError({ kind: error.kind || 'bridge_error', message: error.message, detail: error.detail })
            setBusy(false)
          })
      }

      function clearAll() {
        setHex('')
        setSampleId('')
        setResult(null)
        setRequestError(null)
      }

      function onHexChange(event) {
        setHex(event.target.value)
        setSampleId('')
        setResult(null)
        setRequestError(null)
      }

      function onKeyDown(event) {
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
          event.preventDefault()
          parse()
        }
      }

      function retryCatalog() {
        loadCatalog()
      }

      const headerMeta = []
      if (engine) {
        if (engine.git && engine.git.commitShort) {
          headerMeta.push(
            h(
              'span',
              { className: 'rmcv-chip', key: 'commit' },
              t('header.repo') + ': ',
              h('code', null, engine.git.commitShort),
              engine.git.clean === true ? ' · ' + t('header.clean') : engine.git.clean === false ? ' · ' + t('header.dirty') : '',
            ),
          )
        }
        if (engine.python) headerMeta.push(h('span', { className: 'rmcv-chip', key: 'py' }, 'Python ' + engine.python))
      }

      const body = []
      if (catalogStatus === 'loading') {
        body.push(h('div', { className: 'rmcv-panel', key: 'loading' }, h('p', { className: 'rmcv-placeholder' }, t('catalog.loading'))))
      } else if (catalogStatus === 'error') {
        body.push(
          h(
            'div',
            { className: 'rmcv-panel', key: 'catalog-error' },
            h('p', { className: 'rmcv-section-title' }, t('catalog.error')),
            h('p', { className: 'rmcv-error-msg' }, (catalogError && catalogError.message) || t('status.bridge_error')),
            h('p', { className: 'rmcv-error-hint' }, t('error.hint.repo')),
            catalogError && catalogError.detail
              ? h('pre', { className: 'rmcv-pre' }, JSON.stringify(catalogError.detail, null, 2))
              : null,
            h(
              'div',
              { className: 'rmcv-actions' },
              h('button', { type: 'button', className: 'rmcv-btn rmcv-btn-primary', onClick: retryCatalog }, t('catalog.retry')),
            ),
          ),
        )
      } else {
        const inputPanel = h(
          'section',
          { className: 'rmcv-panel', key: 'input' },
          h('h2', { className: 'rmcv-panel-title' }, icon('input'), t('input.title')),
          h(
            'label',
            { className: 'rmcv-field' },
            h('span', { className: 'rmcv-label' }, t('input.protocol')),
            h(
              'select',
              { className: 'rmcv-select', value: protocolId, onChange: (event) => setProtocol(event.target.value) },
              protocols.map((item) =>
                h('option', { key: item.id, value: item.id, title:item.id }, item.name),
              ),
            ),
            protocol && h('p',{className:'rmcv-transport'},isCan ? t('input.transport.socketcan') : t('input.transport.serial'), ' · ',h('code',null,protocol.id)),
          ),
          isCan
            ? h(
                'label',
                { className: 'rmcv-field' },
                h('span', { className: 'rmcv-label' }, t('input.canId')),
                h('input', {
                  className: 'rmcv-input',
                  value: canId,
                  placeholder: t('input.canId.placeholder'),
                  spellCheck: false,
                  onChange: (event) => {
                    setCanId(event.target.value)
                    setSampleId('')
                    setResult(null)
                  },
                }),
                h(
                  'p',
                  { className: 'rmcv-hint' },
                  t('input.canId.known') + ': ' + canMessages.map((message) => message.id + ' ' + message.name).join(' · '),
                ),
                canIdError ? h('p', { className: 'rmcv-error-text' }, canIdError) : null,
              )
            : null,
          !isCan && serialMessages.length > 1
            ? h(
                'label',
                { className: 'rmcv-field' },
                h('span', { className: 'rmcv-label' }, t('input.message')),
                h(
                  'select',
                  { className: 'rmcv-select', value: messageName, onChange: (event) => { setMessageName(event.target.value); setSampleId(''); setResult(null) } },
                  serialMessages.map((message) =>
                    h(
                      'option',
                      { key: message.name, value: message.name },
                      message.name + ' (' + message.frameLength + ' B, ' + message.direction + ')',
                    ),
                  ),
                ),
              )
            : null,
          samples.length > 0
            ? h(
                'label',
                { className: 'rmcv-field' },
                h('span', { className: 'rmcv-label' }, t('input.sample')),
                h(
                  'select',
                  { className: 'rmcv-select', value: sampleId, onChange: (event) => chooseSample(event.target.value) },
                  h('option', { value: '' }, t('input.sample.placeholder')),
                  samples.map((sample) =>
                    h('option', { key: sample.id, value: sample.id }, pickText(sample.label, localeId)),
                  ),
                ),
          ) : null,
          selectedSample && h('details',{className:'rmcv-more rmcv-source',key:sampleId},
            h('summary',null,t('preview.source')),
            h('p',{className:'rmcv-hint'},t('input.sample.expected',{status:t((STATUS_META[selectedSample.expectedStatus] || {}).key || 'status.bad_request')})),
            h('p',{className:'rmcv-hint'},t('input.sample.source',{source:selectedSample.source})),
            h('p',{className:'rmcv-hint'},pickText(selectedSample.note,localeId))),
          h(
            'label',
            { className: 'rmcv-field' },
            h(
              'span',
              { className: 'rmcv-label' },
              t('input.hex'),
              ' ',
              h('span', { className: 'rmcv-hint' }, analysis.reason === undefined ? t('input.bytes', { count: analysis.bytes.length }) : ''),
            ),
            h('textarea', {
              className: 'rmcv-textarea',
              value: hex,
              placeholder: t('input.hex.placeholder'),
              spellCheck: false,
              onChange: onHexChange,
              onKeyDown: onKeyDown,
            }),
            localError ? h('p', { className: 'rmcv-error-text' }, localError) : null,
          ),
          h(
            'div',
            { className: 'rmcv-actions' },
            h(
              'button',
              { type: 'button', className: 'rmcv-btn rmcv-btn-primary rmcv-run', disabled: !canParse, onClick: parse },
              icon('play',14), busy ? t('input.parsing') : t('input.parse'), h('kbd',{title:t('input.keyHint')}, /Mac/.test(navigator.platform)?'⌘ ↵':'Ctrl ↵'),
            ),
            h('button', { type: 'button', className: 'rmcv-btn', onClick: clearAll }, t('input.clear')),
          ),
          h('details',{className:'rmcv-more'},h('summary',null,t('preview.info')),h('p',{className:'rmcv-hint'},t('input.engineNote'))),
        )

        const resultMetrics = []
        if (result) {
          if (result.frame && result.frame.byteLength != null) {
            resultMetrics.push(
              h('span', { className: 'rmcv-stat', key: 'len' }, t('raw.length'), h('b', null, result.frame.byteLength + ' B')),
            )
          }
          if (Array.isArray(result.fields)) {
            resultMetrics.push(
              h('span', { className: 'rmcv-stat', key: 'fields' }, t('section.fields'), h('b', null, String(result.fields.length))),
            )
          }
          if (Array.isArray(result.checks)) {
            const failedChecks = result.checks.filter((check) => !check.passed).length
            resultMetrics.push(
              h(
                'span',
                { className: 'rmcv-stat', key: 'checks' },
                t('checks.fail'),
                h('b', null, failedChecks + ' / ' + result.checks.length),
              ),
            )
          }
        }

        const resultPanel = h(
          'section',
          { className: 'rmcv-panel', key: 'result' },
          h('h2', { className: 'rmcv-panel-title' }, icon('list'), !busy && !result && !requestError ? t('preview.bytes') : t('result.title')),
          !busy && !result && !requestError
            ? h(BytePreview,{analysis,protocol,t,message:messages.find(m=>isCan ? parseInt(m.id,16)===parseInt(canId,16) : m.name===messageName)})
            : busy
            ? h(
                'div',
                { className: 'rmcv-summary' },
                h(
                  'div',
                  { className: 'rmcv-summary-status rmcv-tone-idle' },
                  h('span', { className: 'rmcv-status-dot' }),
                  t('result.busy'),
                ),
              )
            : h(
                'div',
                { className: 'rmcv-summary' },
                h(
                  'div',
                  { className: 'rmcv-summary-status ' + toneClass(statusMeta.tone) },
                  h('span', { className: 'rmcv-status-dot' }),
                  result ? t(statusMeta.key) : t('status.bridge_error'),
                ),
                resultMetrics.length > 0 ? h('div', { className: 'rmcv-summary-metrics' }, resultMetrics) : null,
              ),
          requestError
            ? h(
                'div',
                { className: 'rmcv-error-box' },
                h('p', { className: 'rmcv-section-title' }, t('error.title') + ' · ' + (requestError.kind || 'bridge')),
                h('p', { className: 'rmcv-error-msg' }, requestError.message),
                h('p', { className: 'rmcv-error-hint' }, t(hintKey(null, requestError))),
                requestError.detail ? h('pre', { className: 'rmcv-pre' }, JSON.stringify(requestError.detail, null, 2)) : null,
              )
            : null,
          result && result.error
            ? h(
                'div',
                { className: 'rmcv-error-box' },
                h('p', { className: 'rmcv-section-title' }, t('error.title') + ' · ' + (result.error.kind || 'error')),
                h('p', { className: 'rmcv-error-msg' }, result.error.message),
                h('p', { className: 'rmcv-error-hint' }, t(hintKey(result.status, null))),
                result.error.detail && Object.keys(result.error.detail).length > 0
                  ? h('pre', { className: 'rmcv-pre' }, JSON.stringify(result.error.detail, null, 2))
                  : null,
              )
            : null,
          result && result.frame
            ? h(
                'div',
                { className: 'rmcv-section' },
                h(
                  'h3',
                  { className: 'rmcv-section-title' },
                  t('section.raw'),
                  h('span', { className: 'rmcv-section-sub' }, t('raw.length') + ': ' + result.frame.byteLength + ' B'),
                ),
                h(HexDump, { hex: result.frame.hex, t }),
                result.frame.leadingBytes > 0
                  ? h('p', { className: 'rmcv-notice' }, t('raw.leading', { count: result.frame.leadingBytes }))
                  : null,
                result.frame.frameCount > 1
                  ? h('p', { className: 'rmcv-notice' }, t('raw.multi', { count: result.frame.frameCount }))
                  : null,
                result.frame.trailingBytes > 0
                  ? h('p', { className: 'rmcv-notice' }, t('raw.trailing', { count: result.frame.trailingBytes }))
                  : null,
                result.frame.extraFrames && result.frame.extraFrames.length > 0
                  ? h(
                      'div',
                      null,
                      result.frame.extraFrames.map((extra, index) =>
                        h(HexDump, { key: 'extra-' + index, hex: extra, t }),
                      ),
                    )
                  : null,
              )
            : null,
          result && result.fields && result.fields.length > 0
            ? h(
                'div',
                { className: 'rmcv-section' },
                h('h3', { className: 'rmcv-section-title' }, t('section.fields')),
                h(FieldTable, { fields: result.fields, t }),
              )
            : null,
          result
            ? h(
                'div',
                { className: 'rmcv-section' },
                h('h3', { className: 'rmcv-section-title' }, t('section.checks')),
                h(CheckTable, { checks: result.checks || [], t }),
              )
            : null,
          result && result.protocol
            ? h(
                'details',
                { className: 'rmcv-details' },
                h('summary', null, t('section.protocol')),
                h(
                  'div',
                  { className: 'rmcv-details-body' },
                h(
                  'dl',
                  { className: 'rmcv-kv' },
                  h('dt', null, t('proto.file')),
                  h('dd', null, h('code', null, result.protocol.file)),
                  h('dt', null, t('proto.message')),
                  h('dd', null, (result.protocol.messageName || t('nothing')) + (result.protocol.canId ? ' · ' + result.protocol.canId : '')),
                  result.protocol.description ? h('dt', null, t('proto.description')) : null,
                  result.protocol.description ? h('dd', null, result.protocol.description) : null,
                  result.protocol.expectedLength != null ? h('dt', null, t('proto.expectedLength')) : null,
                  result.protocol.expectedLength != null ? h('dd', null, result.protocol.expectedLength + ' B') : null,
                  result.protocol.expectedDlc != null ? h('dt', null, t('proto.expectedDlc')) : null,
                  result.protocol.expectedDlc != null ? h('dd', null, String(result.protocol.expectedDlc)) : null,
                  result.protocol.headerHex ? h('dt', null, t('proto.header')) : null,
                  result.protocol.headerHex ? h('dd', null, h('code', null, result.protocol.headerHex)) : null,
                  result.protocol.baudrate != null ? h('dt', null, t('proto.baudrate')) : null,
                  result.protocol.baudrate != null ? h('dd', null, String(result.protocol.baudrate)) : null,
                  engine && engine.repoPath ? h('dt', null, t('proto.repoPath')) : null,
                  engine && engine.repoPath ? h('dd', null, h('code', null, engine.repoPath)) : null,
                  engine && engine.reusedFiles ? h('dt', null, t('proto.reused')) : null,
                  engine && engine.reusedFiles ? h('dd', null, h('code', null, engine.reusedFiles.join(' → '))) : null,
                  git && git.commit ? h('dt', null, t('proto.commit')) : null,
                  git && git.commit
                    ? h('dd', null, h('code', null, git.commitShort || git.commit), git.subject ? ' · ' + git.subject : '')
                    : null,
                  engine && engine.python ? h('dt', null, t('proto.python')) : null,
                  engine && engine.python ? h('dd', null, engine.python) : null,
                  engine && engine.adapterVersion ? h('dt', null, t('proto.adapter')) : null,
                  engine && engine.adapterVersion ? h('dd', null, engine.adapterVersion) : null,
                ),
                ),
              )
            : null,
        )

        if (mode === 'manual') {
          body.push(h('div', { className: 'rmcv-layout', key: 'layout' }, inputPanel, resultPanel))
        } else if (mode === 'serial') {
          body.push(h(SerialPanel, { key: 'serial-panel', t, catalog, localeId }))
        } else {
          body.push(h(LogPanel, { key: 'replay-panel', t, catalog, localeId }))
        }
      }

      return h(
        'div',
        { className: 'rmcv-page' },
        h('style', null, CSS),
        h(
          'div',
          { className: 'rmcv-shell' },
        h(
          'header',
          { className: 'rmcv-header' },
          h(
            'div',
            { className: 'rmcv-header-main' },
            h('h1', { className: 'rmcv-title', title:t('subtitle') }, icon('pulse',34), t('title')),
          ),
          h(
            'div',
            { className: 'rmcv-meta' },
            headerMeta,
            catalogStatus === 'ready'
              ? h(
                  'button',
                  { type: 'button', className: 'rmcv-btn rmcv-btn-sm', onClick: retryCatalog },
                  icon('reload',14), t('header.reload'),
                )
              : null,
          ),
        ),
        catalogStatus === 'ready'
          ? h(
              'div',
              { className: 'rmcv-tabs', role: 'tablist' },
              h(
                'button',
                {
                  type: 'button',
                  role: 'tab',
                  'aria-selected': mode === 'manual',
                  className: 'rmcv-tab' + (mode === 'manual' ? ' rmcv-tab-active' : ''),
                  onClick: () => setMode('manual'),
                },
                icon('manual'), t('tabs.manual'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  role: 'tab',
                  'aria-selected': mode === 'serial',
                  className: 'rmcv-tab' + (mode === 'serial' ? ' rmcv-tab-active' : ''),
                  disabled: !hasSerialProtocols,
                  onClick: () => setMode('serial'),
                },
                icon('serial'), t('tabs.serial') + (hasSerialProtocols ? '' : ' (' + t('tabs.serial.unavailable') + ')'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  role: 'tab',
                  'aria-selected': mode === 'replay',
                  className: 'rmcv-tab' + (mode === 'replay' ? ' rmcv-tab-active' : ''),
                  disabled: !hasSerialProtocols,
                  onClick: () => setMode('replay'),
                },
                icon('replay'), t('tabs.replay'),
              ),
            )
          : null,
        body,
        ),
      )
    }

    // ------------------------------------------------------------------
    // Plugin
    // ------------------------------------------------------------------

    function apply(ctx) {
      const locale = ctx.locale
      ctx.effect(
        () =>
          locale.register(NS, {
            zh,
            en,
          }),
        'rm-comm-validator: dictionaries',
      )

      function Workbench(props) {
        const t = props && props.t ? props.t : locale.bind(NS)
        return h(WorkbenchView, { t, localeService: locale })
      }

      ctx.slots.inject('main', () =>
        ctx.slots.register(
          {
            name: 'main',
            key: PANEL_ID,
            locale: NS,
          },
          Workbench,
        ),
      )

      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register(
          {
            name: 'sidebar.panellist',
            id: PANEL_ID,
            order: 20,
            label: () => locale.bind(NS)('nav.label'),
            locale: NS,
          },
          PanelIcon,
        ),
      )
    }

    return { inject: ['slots', 'locale'], apply }
  },
})
