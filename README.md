# Antigravity Usage Monitor for Windows

[![Download for Windows](https://img.shields.io/github/v/release/JiaYang-BUAA/Antigravity-Desktop-Usage-Monitor-Windows?label=Windows%20download)](https://github.com/JiaYang-BUAA/Antigravity-Desktop-Usage-Monitor-Windows/releases/latest)
[![Windows CI](https://github.com/JiaYang-BUAA/Antigravity-Desktop-Usage-Monitor-Windows/actions/workflows/ci.yml/badge.svg)](https://github.com/JiaYang-BUAA/Antigravity-Desktop-Usage-Monitor-Windows/actions/workflows/ci.yml)

在 Google Antigravity 桌面版的模型选择器右侧，直接看当前模型还剩多少订阅额度、这次对话用了多少 Token。点开监视栏可以查看额度重置、会话详情和历史图，并勾选常看的数字。

Windows-only, unofficial quota and token monitor for the Google Antigravity desktop app.

![Antigravity 模型选择器和右侧的折叠监视栏](docs/images/monitor-collapsed.png)

<details>
<summary>查看展开面板实拍</summary>

<img src="docs/images/monitor-expanded.png" alt="展开面板显示本会话、本机用量和三组账户额度" width="550">

</details>

## 下载和安装

需要 Windows、Antigravity 桌面版、PowerShell 7.4+ 和 Node.js 22.13+。已在 Antigravity 2.33.0 和 2.34.0 验证读数。

1. 从 [最新 Release](https://github.com/JiaYang-BUAA/Antigravity-Desktop-Usage-Monitor-Windows/releases/latest) 下载 `antigravity-usage-monitor-windows-<版本>.zip` 并解压。
2. 在解压目录打开 PowerShell 7，运行 `pwsh -NoProfile -File .\install.ps1`。安装器会在桌面创建 **Antigravity Usage Monitor** 快捷方式。
3. 首次使用前，从系统托盘右键正常退出正在运行的 Antigravity。之后用新快捷方式一起启动应用和监视栏。

安装目录为 `%LOCALAPPDATA%\Programs\AntigravityUsageMonitor\<版本>`。升级时运行新版安装器即可，勾选项和用量历史保存在独立目录。

### Antigravity 更新后自动恢复

用监视栏快捷方式启动后，启动器会在 Antigravity 退出时等候最多 90 秒。新版若保留连接参数，监视栏直接重新连接。若应用版本已变且官方更新器以 `--updated` 启动，启动器会核对新进程和任务状态。确认空闲后弹出 8 秒倒计时，点击「取消重开」、按 Esc 或关闭提示都可取消。倒计时结束时再次确认应用和任务状态，满足条件才通过托盘的 Quit 正常退出并带监视栏重开一次。关闭后台运行的用户会通过正常关窗退出。

手动退出不会触发自动重开。有任务运行、无法确认空闲、窗口归属不明确或正常退出失败时，启动器不会强制结束进程。遇到这种情况，请等任务结束后正常退出，再用监视栏快捷方式启动。恢复结果记录在 `%LOCALAPPDATA%\AntigravityUsageMonitor\recovery.log`。

已安装的监视栏会在启动后检查 GitHub 正式版，成功后每小时再查一次。普通检查失败后，首次在 1 分钟后重试，连续失败时间隔加倍，最长 1 小时。若 GitHub API 限流，监视栏会通过仓库的最新发布页核对当前版本。无法确认时，设置页会显示按 GitHub 限流信息安排的重试时间。

下载更新需要 GitHub API 提供的正式版文件信息。新版本通过 SHA-256 校验后存入独立版本目录，下次用监视栏快捷方式启动时生效。可在「设置 → 自动更新」关闭后续检查和更新，已启用的版本会保留。

## 指标

| 栏位 | 数据与口径 |
| --- | --- |
| 订阅额度 | 读取桌面版自己的额度接口。显示接口返回的每组额度及重置时间，包括 Gemini、Claude/GPT 和 Gemini 4 Argon 独立额度。遇到未识别的模型仍可从展开栏查看各组。 |
| 方案和 AI 点数 | 显示当前 Google AI 方案。收到明确的 AI 点数余额时才显示该读数。 |
| 账号动态 | 显示 Varun Mohan（`@_mohansolo`）最新公开帖文、时间和 X 原帖链接。超过 8 行可展开、收起，简体中文界面可切换译文和原文。 |
| 本会话 | 当前会话的累计 Token、上次完成回答的 Token、总缓存命中率和上次回答缓存命中率。输入 Token 包含未缓存输入和缓存读取。回合以用户输入和最终完成的回复为界。 |
| 输出速度 | 本轮最近完成的模型步骤，按非思考响应 Token 除以从首次可见到生成结束的秒数估算。旧格式缺少拆分时按整步输出和耗时估算。短于 1 秒或读数无法核对时显示 `--`。 |
| 综合速度 | 整轮已记录的输出 Token（含思考）除以本轮已用时间，包含工具执行和等待。运行时按秒更新，输出计数随日志写入。 |
| 首字延迟 | 从用户输入到首个模型步骤首次可见的估算时间，可能早于最终正文。缺少可靠时间时显示 `--`。 |
| 执行与压缩 | 执行总耗时累加有起止记录的回合，只有日志时间戳时显示约数。压缩次数只计明确记录的上下文压缩事件。 |
| 本机用量 | 今日、近 7 天和已记录累计 Token。按本机时区统计有正用量的连续使用天数和历史最长天数。今天尚无记录时从昨天回溯，缺失日期会中断连续记录。 |
| 统计 | 近 7 天小时活跃度、每日 Token、Token 构成、缓存命中率和近 365 天活动热图。趋势支持今日、近 7、30、90、180、365 天、全部和自定义日期。长区间按周或月汇总，保留逐日明细。额度历史仍按账号保留约 31 天，缺少的读数留空。 |
| 显示设置 | 可勾选折叠指标并按勾选顺序排列，调整监视栏文字深浅，并切换极简模式、中英文、倒计时和 30/60 秒刷新频率。 |

在「统计 → 额度剩余趋势」悬停、点击，或用方向键选择采样点，可查看时间、余量、与前一次采样的变化及观察到的额度回升。图旁显示最近一小时每小时消耗的百分点，仅在同一周期有足够的连续记录时计算。打开统计页时才传输历史额度，后续刷新只补充新采样。

额度读取失败时，可在「用量 → 账户额度」查看原因并立即重试。如果超过预定刷新时间 45 秒仍未收到新数据，面板会标记读数已过期。最近一次有效读数按账号保存在本机。无法确认当前账号时，旧值单独列在「上次使用的账号」下。「设置」还可开启低额度提醒，当前模型的额度从 10% 以上降到 10% 或以下时在监视栏提示一次。

额度趋势默认跟随当前模型，手动选择其他额度窗口后会保留该选择，切换账号时恢复默认。统计页只重绘有变化的图表。日志重写时若短暂出现空文件或残缺记录，监视器会保留上一轮统计，等下次扫描再确认。

订阅额度取自 Antigravity，会话 Token 按本机日志汇总。当前的会话读数来自 Antigravity 写入本地的摘要和日志，部分历史或回合可能延后写入。

## 后台运行与存储

从 v0.2.3 起，使用快捷方式正常启动后，PowerShell 启动器会退出，监视栏只保留一个 Node.js 后台进程。Antigravity 退出时会临时启动更新检测。多次打开快捷方式会复用同一实例。

任务运行时约每 3.5 秒检查一次会话日志，空闲时约每 10 秒检查一次，所有窗口都隐藏且空闲时约每 25 秒检查一次。切回窗口或提交消息会唤醒刷新。额度仍按设置中的频率读取。日志增长时先校验旧内容，确认未改写后只解析新增和上次未写完的行。

额度采样按账号保存在 `quota-history-v1.json`，每个账号保留最近 31 天内至多 10,000 条。`monitor.json` 保留设置和每个账号最近 32 条采样，回退到旧版时只能看到这些近期采样。备份时请一起保留两个文件。Token 小时归档独立保存。

默认目录中的新安装会记录文件校验值。新版成功挂载后，保留当前版本和可回退的上一版，仅将可确认未修改、未占用的更早版本移至数据目录下的 `backups\versions`，并尝试 NTFS 压缩。缺少校验记录或有本机改动的目录会留在原处。

## 数据与诊断

监视器连接本机 Antigravity 进程持有的回环端口。新版通过桌面窗口现有的额度服务读数，同一条已核验的窗口连接最多复用 5 分钟，每次刷新都会重新读取额度和账号信息。连接断开或语言服务退出后，下次读取会重新核验进程和端口。旧版通过随包证书验证的本机语言服务器读数。监视器将配置、额度快照历史和本机作用域内的账户哈希保存到 `%LOCALAPPDATA%\AntigravityUsageMonitor`。运行时无需单独设置 API Key。

账号动态每 5 分钟读取一次[公开 RSS](https://teapawt.org/_mohansolo/rss)。请求无需登录，也不携带本机用量或账户信息。最近一次读到的帖文及其已有中文译文会保存在本机。重启时先显示上次的动态，连接恢复后再更新。请求失败后从 15 秒开始重试，间隔逐步延长至 5 分钟。

动态翻译通过 MyMemory 完成。公开帖文按段落和每次最多 500 字节拆分，保留链接。翻译不可用时显示原文。

折叠栏和展开面板均可悬停查看指标口径。多个窗口各自刷新，共用本机日志扫描结果。近一年热图和历史用量来自本机记录，不能据此推算账号在其他设备上的用量。

启动时自动整理当前可读的历史日志，已结束的小时写入 `%LOCALAPPDATA%\AntigravityUsageMonitor\token-hours.json`。归档只保留小时和 Token 数量，无会话正文或账号标识。重复读取同一小时只计一次，日志清理后保留该小时较大的已知读数。这个策略也会保留历史上曾经高估的读数。归档损坏时保留原文件并在面板提示，读写失败时仍可查看本机日志。

专用快捷方式通过 Electron 的本机调试端口挂载界面，监听范围限定为本机回环地址。其他本机进程仍可访问该端口。退出 Antigravity 时端口关闭，下次可用官方图标以常规方式启动。

```powershell
node --test
pwsh -NoProfile -File .\scripts\build-release.ps1
node src/monitor.mjs --probe
pwsh -NoProfile -File .\scripts\launch.ps1 -Console
```

`--probe` 输出当前桌面版的额度和本机用量汇总。新版 Antigravity 需从专用快捷方式启动后再运行诊断。如果命令行启用了 Node.js 环境代理，将 `127.0.0.1` 加入该终端的 `NO_PROXY`。诊断和后台日志不包含会话正文、账号邮箱或认证令牌。

## 贡献者

- [JiaYang-BUAA](https://github.com/JiaYang-BUAA) · 项目维护
- Codex · AI 开发协助
- Gemini · AI 开发协助

同系列项目 [Codex Usage Monitor for Windows](https://github.com/JiaYang-BUAA/Codex-Desktop-Usage-Monitor-Windows)。本项目使用 [MIT 许可](LICENSE)。
