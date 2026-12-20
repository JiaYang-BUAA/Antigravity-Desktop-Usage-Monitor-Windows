# 历史统计性能回归

用合成日志和只含模拟元数据的 64 个 SQLite 库测试历史统计。脚本需要 Node.js 22.13 或更高版本，无需启动 Antigravity。Fast Anything 作为可选开发工具独立安装，正式包不依赖它。

在项目根目录运行以下命令。生成器要求新的空路径，避免覆盖现有数据。

```powershell
$sample = Join-Path $env:TEMP ('ag-synthetic-' + [guid]::NewGuid().ToString('N'))
node --no-warnings benchmarks/history.mjs make $sample
node --no-warnings benchmarks/history.mjs measure $sample
node --no-warnings benchmarks/history.mjs charts $sample
node --test
```

- `measure` 覆盖启动、扫描、两种模型在不同日期范围的交替查询，以及重复读取。输出包含样本数、速度和分组结果的 SHA-256。
- `charts` 循环切换六种日期范围，超过四项的统计缓存容量，验证应当重新汇总的场景。输出只包含汇总校验结果。
- 对比时使用同一台电脑、相同 Node.js 版本和时区、同一份合成数据。在同一份代码的不同版本上分别执行，核对输出完全一致。请勿使用真实会话目录。

Fast Anything 3.1 可分别运行以下命令。SQLite 连接和异步取消需要通过完整命令及测试校验，单次函数调用的回放无法覆盖这些行为。

```powershell
fast-anything scan -- node --no-warnings benchmarks/history.mjs measure $sample
fast-anything scan --whole -- node --no-warnings benchmarks/history.mjs measure $sample
fast-anything scan --whole -- node --no-warnings benchmarks/history.mjs charts $sample
```

用每次返回的会话 ID 查看报告，分别比较耗时、噪声范围和峰值内存。合成测试的时间包含 Node.js 启动、日志解析和输出校验，不代表客户端面板的渲染延迟。用完后可以删除刚生成的临时样本目录。
