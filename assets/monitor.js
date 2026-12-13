(() => {
  "use strict";

  const key = "__antigravityUsageMonitor";
  if (window[key]) return;
  const settingsKey = "antigravity-usage-monitor.settings.1";
  const textTones = ["lighter", "default", "darker"];
  const defaults = {language: "zh", minimal: false, countdown: false, refreshSeconds: 60, textTone: "default", autoUpdate: true, lowQuotaAlert: false, selected: ["weekRemaining", "totalTokens"]};

  const labels = {
    lastOutputSpeed: ["输出速度", "Output speed"],
    turnOutputSpeed: ["综合速度", "Turn average"],
    firstTokenLatency: ["首字延迟", "First response"],
    currentStreak: ["当前连续使用", "Current streak"],
    longestStreak: ["历史最长连续使用", "Longest streak"],
    archiveError: ["长期归档读写异常，部分历史可能缺失", "Local archive unavailable. History may be incomplete."],
    lowQuotaAlert: ["额度降至 10% 时提醒", "Notify when quota drops to 10%"],
    lowQuota: ["额度偏低", "Low quota"],
    retry: ["立即重试", "Retry now"], retrying: ["正在重试…", "Retrying…"],
    "not-ready": ["桌面客户端尚未就绪", "Desktop client is not ready"],
    "no-quota": ["本次未返回额度", "No quota returned"],
    "read-failed": ["本次额度读取失败", "Quota read failed"],
    "refresh-delayed": ["刷新延迟，显示上次读数", "Refresh delayed. Showing the last reading."],
    previousAccount: ["上次使用的账号 · 历史读数", "Previously used account · saved reading"],
    loadingStats: ["正在读取统计…", "Loading statistics…"],
    monitor: ["Antigravity 用量", "Antigravity Usage"], close: ["关闭", "Close"],
    overview: ["用量", "Usage"], history: ["统计", "Stats"], settings: ["设置", "Settings"],
    session: ["本会话", "This conversation"], quotas: ["账户额度", "Account limits"], local: ["本机用量", "Recorded on this PC"],
    accountActivity: ["账号动态", "Account activity"], originalPost: ["查看原帖", "View post"], viewProfile: ["查看主页", "View profile"],
    activityUnavailable: ["暂时无法读取动态", "Activity unavailable"], activityStale: ["显示上次动态", "Showing cached post"],
    machineTranslation: ["机器翻译", "Machine translation"],
    activityExpand: ["展开全文", "Read more"], activityCollapse: ["收起", "Show less"],
    activitySource: ["显示原文", "Original"], activityChinese: ["显示译文", "Translation"],
    totalTokens: ["会话累计 Token", "Session tokens"], lastTokens: ["上次回答 Token", "Last reply tokens"],
    cacheRate: ["总缓存命中率", "Session cache hit rate"], lastCacheRate: ["上次回答缓存命中率", "Last reply cache hit rate"],
    executionMs: ["执行总耗时", "Execution time"], compactions: ["上下文压缩", "Context compactions"],
    inputTokens: ["会话输入 Token", "Input tokens"], outputTokens: ["会话输出 Token", "Output tokens"],
    cacheReadTokens: ["缓存读取 Token", "Cache read tokens"], today: ["今日 Token", "Today’s tokens"],
    week: ["近 7 天 Token", "7-day tokens"], all: ["已记录累计 Token", "Recorded token total"],
    weekRemaining: ["周剩余", "Weekly left"], fiveRemaining: ["5 小时剩余", "5h left"],
    reset: ["重置时间", "Reset time"], resetEta: ["重置倒计时", "Time to reset"],
    syncing: ["等待同步", "Awaiting sync"], synced: ["已同步", "Synced"], stale: ["读数已过期", "Readings are stale"],
    unavailable: ["额度暂不可读", "Limits unavailable"], noSession: ["等待当前会话的本机日志", "Waiting for the active conversation log"],
    noMetrics: ["显示用量", "Show usage"], selected: ["勾选后按顺序显示在折叠栏", "Checked metrics appear in selection order"],
    minimal: ["极简模式", "Minimal mode"], countdown: ["刷新倒计时表盘", "Refresh countdown dial"],
    interval: ["额度刷新频率", "Quota refresh interval"], language: ["界面语言", "Language"],
    textTone: ["监视栏文字深浅", "Bar text contrast"],
    lighter: ["较浅", "Subtle"], default: ["默认", "Default"], darker: ["较深", "High contrast"],
    autoUpdate: ["自动更新", "Automatic updates"],
    updateChecking: ["正在检查 GitHub 更新…", "Checking GitHub for updates…"],
    updateChecked: ["已是最新版本", "Up to date"],
    updateReady: ["更新已下载，下次启动时生效", "Update downloaded. Applies on next launch"],
    updateRetryAt: ["暂时无法检查更新，将于 {time} 自动重试", "Could not check for updates. Retrying at {time}"],
    updateLimited: ["GitHub 请求次数已达上限，将于 {time} 自动重试", "GitHub rate limit reached. Retrying at {time}"],
    period: ["统计时段", "Date range"], dayRange: ["今日", "Today"], weekRange: ["近 7 天", "Last 7 days"], monthRange: ["近 30 天", "Last 30 days"],
    quarterRange: ["近 90 天", "90 days"], halfRange: ["近半年", "180 days"], yearRange: ["近一年", "365 days"],
    allRange: ["全部", "All"], customRange: ["自定义", "Custom"], applyRange: ["应用", "Apply"],
    fromDate: ["开始日期", "From"], toDate: ["结束日期", "To"],
    invalidDates: ["请选择有效的起止日期，结束日期不能晚于今天", "Choose valid dates in order, ending no later than today."],
    usageYear: ["近一年 Token 活动", "Token activity · 365 days"], recordedDays: [" 天有记录", " days recorded"],
    groupedWeeks: ["每 7 天汇总", "7-day groups"], groupedMonths: ["按月汇总", "Monthly"],
    historyLimit: ["额度仅保留近 31 天采样", "Quota samples are kept for 31 days"],
    tokens: ["Token 用量", "Token usage"], remaining: ["额度剩余趋势", "Remaining quota trend"],
    trendInspect: ["移动指针、点击或用方向键查看采样", "Hover, click, or use the arrow keys to inspect samples"],
    trendLeft: ["剩余", "Remaining"], trendFirst: ["首个采样", "First sample"],
    trendReset: ["进入新重置周期", "New reset window"], trendRise: ["额度回升", "Balance rose"],
    trendDrop: ["较前次减少", "Down from previous sample"], trendSteady: ["与前次持平", "No change"],
    trendGap: ["采样有间断", "Gap between samples"], trendPp: [" 个百分点", " pp"],
    trendRate: ["近一小时平均消耗", "Last-hour average usage"],
    trendRateUnit: [" 个百分点/小时", " pp/hour"],
    trendRateUnknown: ["连续采样不足", "Insufficient continuous samples"],
    weeklyStats: ["近 7 天用量统计", "Usage charts · 7 days"],
    hourlyActivity: ["小时活跃度", "Hourly activity"], dailyTokens: ["每日 Token", "Daily tokens"],
    tokenBreakdown: ["Token 构成", "Token breakdown"], dailyCache: ["缓存命中率", "Cache hit rate"],
    cachedInput: ["缓存输入", "Cached input"], uncachedInput: ["未缓存输入", "Uncached input"], statsOutput: ["输出", "Output"],
    noPoint: ["无记录", "No record"], futureHour: ["时段未到", "Hour has not started"],
    lowActivity: ["少", "Low"], highActivity: ["多", "High"],
    inspectHours: ["悬停或用方向键查看每小时记录", "Hover or use the arrow keys to inspect hourly records"],
    inspectDays: ["悬停或聚焦查看当天记录", "Hover or focus to inspect each day"],
    cacheFormula: ["缓存输入 ÷ 全部输入", "Cached input ÷ total input"],
    noHistory: ["这个时段还没有采集记录", "No samples in this date range"], data: ["查看数据", "View data"],
    quotaWindow: ["额度窗口", "Quota window"], time: ["时间", "Time"], value: ["用量", "Usage"], seconds: ["秒", "seconds"],
    gemini: ["Gemini 模型", "Gemini models"], thirdParty: ["Claude / GPT 模型", "Claude / GPT models"], argon: ["Gemini 4 Argon", "Gemini 4 Argon"],
    model: ["当前模型", "Current model"], updated: ["上次同步", "Last sync"], refreshedIn: ["距下次额度刷新", "Next quota refresh"],
    partial: ["日志记录有限", "Partial log coverage"], modelUnknown: ["等待识别当前模型", "Waiting for the active model"],
    reached: ["等待额度刷新", "Awaiting quota refresh"], maximum: ["折叠栏勾选上限", "Collapsed bar selection limit"],
    readOnly: ["额度读取自桌面客户端。本机用量按可见会话日志统计。", "Account limits come from the desktop app. Token totals cover recorded local conversations."],
    creditBalance: ["AI 点数余额", "AI credit balance"], plan: ["订阅方案", "Subscription"],
  };

  const shortLabels = {
    lastOutputSpeed: ["速度", "Speed"],
    turnOutputSpeed: ["均速", "Avg"], firstTokenLatency: ["首字", "First"],
    currentStreak: ["连续", "Streak"], longestStreak: ["最长", "Best"],
    totalTokens: ["会话", "Session"], lastTokens: ["上轮", "Last"],
    cacheRate: ["缓存命中", "Cache hit"], lastCacheRate: ["上轮命中", "Last hit"],
    executionMs: ["耗时", "Run time"], compactions: ["压缩", "Compacts"],
    inputTokens: ["输入", "Input"], outputTokens: ["输出", "Output"],
    cacheReadTokens: ["缓存读取", "Cached"],
    today: ["今日", "Today"], week: ["7 天", "7d"], all: ["本机累计", "Local total"],
    weekRemaining: ["周", "Week"], fiveRemaining: ["5h", "5h"],
    reset: ["重置", "Reset"], resetEta: ["倒计时", "Reset in"],
    creditBalance: ["AI 点数", "AI credits"], plan: ["方案", "Plan"],
    gemini: ["Gemini", "Gemini"], thirdParty: ["Claude/GPT", "Claude/GPT"], argon: ["Argon", "Argon"],
  };

  function element(tag, css, text) {
    const node = document.createElement(tag);
    if (css) node.className = css;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  const host = element("div");
  host.id = "antigravity-usage-monitor";
  const shadow = host.attachShadow({mode: "open"});
  const style = element("style", "", [
    ":host { display:flex; justify-content:flex-end; max-width:100%; min-width:0; margin:3px 0; }",
    ":host([data-inline]) { flex:0 10 auto; min-width:26px; align-items:center; margin:0; justify-content:flex-start; }",
    ":host([hidden]),[hidden] { display:none !important; }",
    "*,*::before,*::after { box-sizing:border-box; }",
    ".theme { --fallback-bg:#fff; --fallback-ink:#18181b; --fallback-gray:#3f3f46; color-scheme:light; }",
    ".theme[data-dark] { --fallback-bg:#202023; --fallback-ink:#f4f4f5; --fallback-gray:#d4d4d8; color-scheme:dark; }",
    ".theme { --usage-blue:#306fba; --quota-teal:#087857; --local-gold:#976710; --activity-coral:#ac5047; --amber:#a34f07; }",
    ".theme[data-dark] { --usage-blue:#8dbdf7; --quota-teal:#74cfad; --local-gold:#e8c173; --activity-coral:#eea79c; --amber:#ffc180; }",
    ".theme { --bg:var(--card,var(--fallback-bg)); --ink:var(--foreground,var(--fallback-ink)); --gray:var(--secondary-foreground,var(--fallback-gray)); --quiet:var(--muted-foreground,var(--gray)); --surface:var(--muted,color-mix(in srgb,var(--ink) 4%,transparent)); --hover:var(--secondary,color-mix(in srgb,var(--ink) 8%,transparent)); --edge:var(--card-border,var(--border,color-mix(in srgb,var(--ink) 12%,transparent))); }",
    ".theme { --regular:var(--font-weight-normal,400); --medium:var(--font-weight-medium,500); --semibold:var(--font-weight-semibold,600); --ok:color-mix(in srgb,var(--success,#58983f) 75%,var(--ink)); --caution:color-mix(in srgb,var(--warning,#ac830b) 75%,var(--ink)); }",
    ".theme { color:var(--ink); font-family:var(--font-sans,inherit); font-size:13px; font-weight:var(--regular); line-height:1.45; font-variant-numeric:tabular-nums; min-width:0; max-width:100%; }",
    "button,select,input { font:inherit; color:inherit; }",
    "button,select { background:var(--surface); border:1px solid var(--edge); border-radius:var(--radius-lg,8px); cursor:pointer; }",
    "button:hover,select:hover { background:var(--hover); }",
    "button:focus-visible,input:focus-visible,select:focus-visible,summary:focus-visible,a:focus-visible { outline:2px solid var(--gray); outline-offset:2px; }",
    ".trigger { --trigger-text:color-mix(in srgb,var(--quiet) 85%,var(--gray)); display:flex; align-items:center; justify-content:flex-start; min-height:28px; max-width:100%; gap:5px; padding:2px 7px; color:color-mix(in srgb,var(--trigger-text) 92%,var(--background,var(--bg))); font-size:12px; line-height:16px; text-align:start; border-radius:9999px; border-color:transparent; background:transparent; }",
    '.trigger[data-text-tone="lighter"] { color:color-mix(in srgb,var(--trigger-text) 72%,var(--background,var(--bg))); }',
    '.trigger[data-text-tone="darker"] { color:color-mix(in srgb,var(--trigger-text) 65%,var(--ink)); }',
    ".trigger[aria-expanded=true] { background:var(--hover); }",
    ".items { display:flex; flex-wrap:wrap; gap:2px 8px; justify-content:flex-end; min-width:0; }",
    ".item { display:inline-flex; align-items:baseline; gap:4px; white-space:nowrap; }",
    ".item+.item::before { content:'·'; margin-right:1px; }",
    ".item strong { font-weight:var(--regular); }",
    ":host([data-inline]) .trigger { height:28px; padding-inline:7px; overflow:hidden; }",
    ":host([data-inline]) .items { display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }",
    ":host([data-inline]) .item+.item { margin-inline-start:7px; }",
    ".warning { color:var(--caution); }",
    ".ring { flex:0 0 11px; height:11px; width:11px; border-radius:50%; position:relative; border:1px solid var(--gray); }",
    ".ring::before { content:''; position:absolute; left:4px; top:1px; height:4px; width:1px; background:var(--gray); transform:rotate(var(--angle,0deg)); transform-origin:center bottom; }",
    ".panel { position:fixed; inset:auto; margin:0; width:min(552px,calc(100vw - 16px)); height:var(--panel-height); max-height:calc(100vh - 16px); z-index:2147483647; padding:0; background:var(--bg); color:var(--ink); border:1px solid var(--edge); border-radius:var(--card-radius,12px); box-shadow:var(--shadow-lg,0 10px 28px rgb(0 0 0 / .15)); overflow:hidden; text-align:start; }",
    ".panel:not([hidden]) { display:grid; grid-template-rows:auto minmax(0,1fr) auto; }",
    ".panel { --wash:color-mix(in srgb,var(--usage-blue) 6%,var(--bg)); --tab-fill:color-mix(in srgb,var(--quota-teal) 16%,var(--bg)); }",
    "header { background:var(--bg); padding:9px 12px 7px; border-bottom:1px solid var(--edge); }",
    ".line,.tabs,.row,.section-head,.history-controls { display:flex; align-items:center; gap:7px; }",
    ".line,.row,.section-head { justify-content:space-between; }",
    ".title { font-size:14px; font-weight:var(--semibold); }",
    ".close { height:27px; min-width:27px; font-size:17px; line-height:1; padding:0 5px 2px; }",
    ".tabs { gap:4px; margin-top:5px; }",
    ".tab,.range { min-height:27px; padding:2px 8px; border-color:transparent; color:var(--gray); background:transparent; }",
    ".tab:hover,.range:hover { background:var(--wash); }",
    ".tab[aria-pressed=true],.range[aria-pressed=true] { color:var(--ink); background:var(--tab-fill); font-weight:var(--semibold); }",
    ".body { background:var(--wash); padding:10px 12px 11px; overflow:auto; overscroll-behavior:contain; scrollbar-gutter:stable; }",
    ".footer { display:flex; align-items:baseline; gap:10px; padding:3px 12px 7px; background:var(--bg); color:var(--quiet); font-size:11.5px; }",
    ".footer-note { min-width:0; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }",
    ".credit { margin-inline-start:auto; white-space:nowrap; font-size:10.5px; }",
    ".columns { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:9px; align-items:start; }",
    ".stack { display:grid; gap:9px; }",
    ".section { padding:8px 9px; border:1px solid var(--edge); border-radius:var(--radius-lg,8px); background:var(--bg); min-width:0; }",
    ".section.usage { --card-accent:var(--usage-blue); } .section.quota { --card-accent:var(--quota-teal); }",
    ".section.local { --card-accent:var(--local-gold); } .section.activity { --card-accent:var(--activity-coral); }",
    ".section:is(.usage,.quota,.local,.activity) { background:color-mix(in srgb,var(--card-accent) 10%,var(--bg)); border-color:color-mix(in srgb,var(--card-accent) 29%,var(--bg)); }",
    ".section-head { color:color-mix(in srgb,var(--card-accent,var(--ink)) 84%,var(--ink)); }",
    ".section-head { margin:0 0 4px; font-size:13px; font-weight:var(--semibold); }",
    ".subhead { color:var(--quiet); font-size:12px; margin:0 0 3px; overflow-wrap:anywhere; }",
    ".group { border-top:1px solid var(--edge); padding-top:6px; margin-top:6px; }",
    ".group.active .subhead { color:var(--gray); font-weight:var(--semibold); }",
    ".row { min-height:24px; font-size:12px; align-items:flex-start; padding:3px 0; }",
    ".row-text { min-width:0; overflow-wrap:anywhere; }",
    ".row-value { margin-inline-start:auto; text-align:end; white-space:nowrap; font-weight:var(--medium); }",
    ".option { display:inline-flex; gap:5px; align-items:center; cursor:pointer; min-width:0; }",
    "input[type=checkbox] { accent-color:var(--gray); }",
    ".option input { width:14px; height:14px; flex:0 0 14px; margin:0 2px 0 0; cursor:pointer; }",
    ".state,.muted,.caption { color:var(--quiet); font-size:11.5px; font-weight:var(--regular); }",
    ".state.synced { color:var(--ok); } .state.stale { color:var(--caution); }",
    ".activity-text { white-space:pre-wrap; overflow-wrap:anywhere; font-size:12px; margin:6px 0; }",
    ".activity-text:not(.full) { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:8; overflow:hidden; }",
    ".activity-actions { display:flex; flex-wrap:wrap; gap:12px; }",
    ".activity-actions button { background:transparent; border:0; padding:2px 0; font-size:11px; color:var(--activity-coral); }",
    ".activity-actions button:hover { text-decoration:underline; text-underline-offset:2px; }",
    ".activity-footer { flex-wrap:wrap; margin-top:4px; }",
    ".activity-footer a { color:color-mix(in srgb,var(--activity-coral) 84%,var(--ink)); text-underline-offset:2px; }",
    ".row:has(.time-values) .option { flex:none; }",
    ".time-values { display:flex; justify-content:flex-end; flex-wrap:wrap; align-items:baseline; gap:1px 5px; min-width:0; }",
    ".timestamp { color:var(--quiet); font-size:10.5px; font-weight:var(--regular); }",
    ".track { --bar:var(--quota-teal); width:100%; height:3px; border-radius:5px; background:color-mix(in srgb,var(--bar) 16%,var(--bg)); overflow:hidden; margin-bottom:4px; }",
    ".track.low { --bar:var(--amber); } .row:has(+ .track.low) .row-value { color:var(--amber); }",
    ".track span { display:block; height:100%; border-radius:inherit; background:var(--bar); }",
    ".caption { margin:8px 0 1px; }",
    ".config { display:grid; gap:6px; } .config .line { min-height:29px; }",
    "select { min-height:27px; padding:2px 4px; max-width:100%; }",
    ".history-controls { flex-wrap:wrap; margin-bottom:6px; }",
    ".period { gap:3px; margin:0; } .period .range { padding-inline:6px; font-size:12px; }",
    ".custom-dates { display:flex; flex-wrap:wrap; align-items:center; gap:6px; width:100%; margin-top:4px; }",
    ".custom-dates input,.custom-dates button { min-width:0; max-width:100%; background:var(--bg); border:1px solid var(--edge); padding:3px 6px; border-radius:6px; font-size:12px; }",
    ".custom-dates button:hover { background:var(--tab-fill); } .custom-dates [role=alert] { color:var(--amber); width:100%; }",
    ".year-scroll { overflow-x:auto; padding:3px 2px; container-type:inline-size; }",
    ".year-grid { display:grid; min-width:253px; grid-template-columns:15px repeat(53,minmax(0,1fr)); grid-template-rows:14px repeat(7,1fr); gap:2px; align-items:center; font-size:9px; line-height:1; }",
    ".year-grid .muted { font-size:inherit; text-align:center; } .year-grid .short-month { display:none; }",
    "@container (max-width:405px) { .year-grid { gap:1px; } .year-grid .short-month { display:inline; } .year-grid .long-month { display:none; } }",
    ".year-grid .stat-hour { height:auto; aspect-ratio:1; width:100%; border-radius:1.5px; } .year-grid span { white-space:nowrap; }",
    ".chart { contain:size; width:100%; aspect-ratio:520/146; min-height:90px; display:block; }",
    ".trend-plot { position:relative; } .trend-plot canvas { cursor:crosshair; border-radius:3px; }",
    ".trend-plot canvas:focus-visible { outline:2px solid var(--gray); outline-offset:1px; }",
    ".trend-marker { position:absolute; width:9px; height:9px; border:2px solid var(--quota-teal); border-radius:50%; background:var(--bg); transform:translate(-50%,-50%); pointer-events:none; }",
    ".section.stats-card { background:var(--bg); --stats-cache:var(--usage-blue); --stats-input:var(--quota-teal); --stats-output:var(--activity-coral); --missing-fill:#e8e6ee; --missing-line:#d1cedc; }",
    ".theme[data-dark] .stats-card { --missing-fill:#34323e; --missing-line:#504b5e; }",
    ".stats-controls { margin:2px 0 6px; border-bottom:1px solid var(--edge); padding-bottom:4px; gap:4px; }",
    ".stats-controls .range { border-radius:6px; padding-inline:6px; font-size:11.5px; }",
    ".stats-plot { min-height:180px; }",
    ".stats-heatmap { display:grid; grid-template-columns:35px repeat(24,minmax(0,1fr)); gap:2px; align-items:center; font-size:10px; margin-top:6px; }",
    ".stats-heatmap .muted { font-size:inherit; }",
    ".stat-hour,.heat-key i { background:color-mix(in srgb,var(--stats-cache) var(--strength,0%),var(--hover)); }",
    ".stat-hour { padding:0; min-width:0; height:12px; border:0; border-radius:2px; }",
    ".stat-hour:hover { outline:1px solid var(--gray); outline-offset:1px; }",
    ".stat-hour[data-empty],.heat-key .missing,.stat-bar[data-empty] { background:repeating-linear-gradient(135deg,var(--missing-line) 0 .9px,var(--missing-fill) .9px 4.5px); }",
    ".stat-hour[data-future] { background:transparent; border:1px dotted var(--edge); }",
    ".heat-key { display:flex; align-items:center; flex-wrap:wrap; gap:3px; margin-top:6px; color:var(--quiet); font-size:10px; }",
    ".heat-key i { width:9px; height:9px; border-radius:2px; }",
    ".heat-key .missing { margin-inline-start:6px; }",
    ".stat-days { display:grid; grid-template-columns:repeat(7,minmax(0,1fr)); gap:0; }",
    ".stat-day { appearance:none; border:0; background:transparent; min-width:0; padding:0 2px; color:var(--quiet); font-size:10px; border-radius:3px; text-align:center; }",
    ".stat-bar-track { display:flex; align-items:end; justify-content:center; height:100px; border-bottom:1px solid var(--edge); }",
    ".stat-bar { display:block; width:56%; max-width:32px; min-height:2px; border-radius:3px 3px 0 0; background:var(--stats-cache); }",
    ".stat-date { display:block; margin-top:3px; white-space:nowrap; }",
    ".stat-cache { position:relative; display:grid; grid-template-columns:minmax(0,1fr); min-height:112px; }",
    ".stat-cache canvas,.stat-cache .stat-days { grid-area:1/1; width:100%; }",
    ".stat-cache canvas { height:94px; pointer-events:none; }",
    ".stat-cache .stat-day { display:flex; flex-direction:column; justify-content:end; align-items:center; }",
    ".stat-cache .stat-day:hover { background:color-mix(in srgb,var(--ink) 5%,transparent); }",
    ".stat-composition { display:flex; min-height:11px; overflow:hidden; border-radius:4px; background:var(--hover); margin:10px 0 7px; }",
    ".stat-parts { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center; gap:5px 8px; margin:7px 0; font-size:11.5px; }",
    ".stat-parts dt { display:flex; align-items:center; gap:6px; } .stat-parts dd { margin:0; text-align:end; }",
    ".stat-parts i { width:8px; height:8px; border-radius:2px; }",
    ".stat-point-detail { min-height:17px; overflow-wrap:anywhere; margin-top:5px; }",
    "details { margin-top:5px; } summary { cursor:pointer; color:var(--gray); min-height:24px; padding-top:2px; }",
    ".data-scroll { max-height:180px; overflow:auto; }",
    "table { width:100%; font-size:11.5px; border-collapse:collapse; }",
    "td,th { padding:3px 2px; text-align:start; border-bottom:1px solid var(--edge); }",
    "td:last-child,th:last-child { text-align:end; }",
    "@media (max-width:410px) { .columns { grid-template-columns:1fr; } }",
  ].join("\n"));
  const theme = element("div", "theme");
  const trigger = element("button", "trigger");
  trigger.type = "button";
  trigger.setAttribute("aria-controls", "usage-panel");
  trigger.setAttribute("aria-expanded", "false");
  const ring = element("span", "ring");
  ring.hidden = true;
  ring.setAttribute("aria-hidden", "true");
  const summary = element("span", "items");
  trigger.append(ring, summary);
  const panel = element("section", "panel");
  panel.id = "usage-panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-labelledby", "usage-title");
  panel.hidden = true;
  const popover = typeof panel.showPopover === "function";
  if (popover) panel.setAttribute("popover", "manual");
  const header = element("header");
  const heading = element("div", "line");
  const title = element("div", "title");
  title.id = "usage-title";
  const close = element("button", "close", "×");
  close.type = "button";
  heading.append(title, close);
  const tabs = element("nav", "tabs");
  const tabButtons = ["overview", "history", "settings"].map(id => {
    const tab = element("button", "tab");
    tab.type = "button";
    tab.dataset.tab = id;
    tabs.append(tab);
    return tab;
  });
  header.append(heading, tabs);
  const body = element("div", "body");
  const footer = element("footer", "footer");
  const footerNote = element("span", "footer-note");
  footerNote.setAttribute("role", "status");
  const credit = element("span", "credit");
  footer.append(footerNote, credit);
  panel.append(header, body, footer);
  theme.append(trigger, panel);
  shadow.append(style, theme);

  let snapshot = {};
  let settings = loadSettings();
  let opened = false;
  let activeTab = "overview";
  let rangeDays = 7;
  let customOpen = false;
  let customDates = null;
  let chartBucket = null;
  let trendSelection = null;
  let usageChart = "hourlyActivity";
  let selectedHour = "0";
  let mountPosition = null;
  let lastSummary = null;
  let lastBody = null;
  let retryQueued = false;
  let statsRevision = 0;
  let quotaRevision = 0;
  let historyKeys = null;
  let historyHour = null;
  let alertEpoch = null;
  let alertSample = null;
  const alertBuckets = new Map();
  let lowNotice = null;

  function normalizeSettings(raw) {
    const value = raw || {};
    return {
      language: value.language === "en" ? "en" : "zh",
      minimal: value.minimal === true,
      countdown: value.countdown === true,
      lowQuotaAlert: value.lowQuotaAlert === true,
      refreshSeconds: value.refreshSeconds === 30 ? 30 : 60,
      textTone: textTones.includes(value.textTone) ? value.textTone : defaults.textTone,
      autoUpdate: value.autoUpdate !== false,
      selected: Array.isArray(value.selected)
        ? [...new Set(value.selected.filter(id => typeof id === "string" && id.length <= 180))].slice(0, 14)
        : [...defaults.selected],
    };
  }

  function loadSettings() {
    try {
      return normalizeSettings(JSON.parse(localStorage.getItem(settingsKey) || "{}"));
    } catch {
      return normalizeSettings();
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(settingsKey, JSON.stringify(settings));
    } catch {
      // Storage can be disabled, so retain the setting in this window.
    }
    render(true);
  }

  function wakeMonitor() {
    window.__antigravityMonitorViewChanged?.("");
  }

  function t(id, short = false) {
    const names = (short && shortLabels[id]) || labels[id];
    return names?.[settings.language === "en" ? 1 : 0] || id;
  }

  function locale() {
    return settings.language === "zh" ? "zh-CN" : "en-US";
  }

  function finite(value) {
    return typeof value === "number" && Number.isFinite(value);
  }

  function tokens(value) {
    if (!finite(value)) return "--";
    if (settings.language === "en") {
      if (value >= 1e9) return (value / 1e9).toFixed(2) + "B";
      if (value >= 1e6) return (value / 1e6).toFixed(2) + "M";
      if (value >= 1e3) return (value / 1e3).toFixed(1) + "K";
    } else {
      if (value >= 1e8) return (value / 1e8).toFixed(2) + " 亿";
      if (value >= 1e4) return Math.round(value / 1e4) + " 万";
    }
    return Math.round(value).toLocaleString(locale());
  }

  const numberFormats = new Map();
  function oneDecimal(value) {
    const language = locale();
    if (!numberFormats.has(language)) {
      numberFormats.set(language, new Intl.NumberFormat(language, {maximumFractionDigits:1}));
    }
    return numberFormats.get(language).format(value);
  }

  function percent(value) {
    return finite(value) ? oneDecimal(value) + "%" : "--";
  }

  function duration(value) {
    if (!finite(value)) return "--";
    const total = Math.max(0, Math.floor(value / 1000));
    const days = Math.floor(total / 86400);
    const time = [Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60]
      .map(n => String(n).padStart(2, "0")).join(":");
    return (days ? days + (settings.language === "zh" ? " 天 " : "d ") : "") + time;
  }

  const timeFormats = new Map();
  function time(value, withDate = true) {
    if (!finite(value) || value <= 0 || !finite(new Date(value).getTime())) return "--";
    const key = locale() + withDate;
    if (!timeFormats.has(key)) {
      timeFormats.set(key, new Intl.DateTimeFormat(locale(), {
        ...(withDate ? {month: "2-digit", day: "2-digit"} : {}),
        hour: "2-digit", minute: "2-digit", hourCycle: "h23",
      }));
    }
    return timeFormats.get(key).format(value);
  }

  function resetEta(value) {
    if (!finite(value) || value <= 0) return "--";
    return value <= Date.now() ? t("reached") : duration(value - Date.now());
  }


  function groups() {
    return Array.isArray(snapshot.quota?.groups) ? snapshot.quota.groups : [];
  }

  function activeGroup() {
    const all = groups();
    const preferred = snapshot.activePool || snapshot.quota?.activePool;
    return all.find(group => group.id === preferred || group.buckets.some(bucket => bucket.id === preferred)) || null;
  }

  function groupName(group, short = false) {
    const ids = group.buckets.map(bucket => bucket.id);
    if (ids.some(id => /argon/i.test(id))) return t("argon", short);
    if (ids.some(id => /^gemini-(weekly|5h)$/i.test(id))) return t("gemini", short);
    if (ids.some(id => /^3p-(weekly|5h)$/i.test(id))) return t("thirdParty", short);
    return group.name || group.id;
  }

  function bucketName(bucket, short = false) {
    if (bucket.windowHours === 5) return t("fiveRemaining", short);
    if (bucket.windowHours === 168) return t("weekRemaining", short);
    return bucket.name || bucket.id;
  }

  const metricHints = {
    totalTokens:["本会话已记录的输入和输出之和，输入包含缓存读取。","Recorded input (including cached reads) plus output in this chat."],
    lastTokens:["上一次已完成回答的输入和输出总量。包含中间模型调用。","Input and output across all model calls in the last completed reply."],
    lastOutputSpeed:["最近完成的模型步骤中，非思考输出 Token ÷ 首次可见至生成结束的秒数。短于 1 秒不估算。","Latest completed model step. Response tokens excluding thinking, divided by seconds from first visible output to generation end. Requires at least 1 s."],
    legacySpeed:["旧日志缺少分项，按最近一次模型步骤的总输出和完整耗时估算。","Older log. Estimated from total output and full model step duration."],
    turnOutputSpeed:["本轮已记录输出（含思考）÷ 整轮耗时。工具执行和等待也计时。","Recorded turn output including thinking, divided by elapsed time including tools and waits."],
    firstTokenLatency:["从发送到首个模型步骤首次可见的估算时间，可能早于最终正文。缺少时间戳时留空。","Estimated time to the first visible model step after input. This can precede the final reply. Requires visibility timestamps."],
    cacheRate:["本会话缓存读取 ÷ 全部输入，分项不完整时不计算。","Cached reads divided by total input in this chat. Requires complete counts."],
    lastCacheRate:["上一次已完成回答的缓存读取 ÷ 该轮全部输入。","Cached reads divided by all input in the last completed reply."],
    executionMs:["累加已结束轮次的耗时，含工具等待。≈ 表示完成时间由日志估算。","Sum of completed turn durations including tool waits. ≈ indicates an estimated end time."],
    compactions:["本会话日志中识别到的上下文压缩次数。","Context compaction events found in the chat log."],
    inputTokens:["本会话未缓存输入与缓存读取之和。","Uncached input plus cached reads in this chat."],
    outputTokens:["本会话已记录的模型输出，含思考。","Recorded model output in this chat, including thinking."],
    cacheReadTokens:["已复用的输入 Token，已计入输入总量。","Reused input tokens, already included in total input."],
    today:["按本机时间从今天零点起汇总。","Local records since midnight today."],
    week:["本机最近 7 个自然日的已记录用量，含今天。","Recorded local usage for the last 7 calendar days, including today."],
    all:["本机日志与长期归档按小时合并，重叠时段只计算一次。","Local logs and archived hours combined. Overlapping hours count once."],
    currentStreak:["按本机日期统计有 Token 用量的连续天数。今天尚无记录时从昨天回溯。","Consecutive local dates with recorded token use, ending yesterday if today has no record."],
    longestStreak:["本机历史中连续有 Token 用量的最长天数。缺失日期会中断连续记录。","Longest streak of local dates with recorded token use. Gaps break a streak."],
    weekRemaining:["当前模型对应的 7 天额度剩余比例，来自桌面客户端。","Remaining 7-day allowance for this model, reported by the desktop app."],
    fiveRemaining:["当前模型对应的 5 小时额度剩余比例，来自桌面客户端。","Remaining 5-hour allowance for this model, reported by the desktop app."],
    bucket:["此模型组的额度剩余比例，由桌面客户端提供。","Remaining allowance for this model group as reported by the desktop app."],
    reset:["当前模型的本地重置时间，优先显示 5 小时窗口，其次为周窗口。","Local reset time for this model. The 5-hour window takes priority over the weekly window."],
    resetEta:["距客户端报告的额度重置时间还有多久。","Time until the reset reported by the desktop app."],
    plan:["客户端报告的当前账号订阅方案。","Current subscription reported by the desktop app."],
    creditBalance:["客户端返回的 Google AI 点数余额，与模型额度分开计算。","Remaining Google AI credits, separate from model quotas."],
  };
  function metricTitle(entry) {
    let id = entry.id;
    if (id.startsWith("bucket:")) id = "bucket";
    if (id.startsWith("reset:")) id = "resetEta";
    if (id === "lastOutputSpeed" && snapshot.session?.outputSpeedEstimated) id = "legacySpeed";
    const hint = metricHints[id]?.[settings.language === "en" ? 1 : 0];
    const value = finite(entry.fullValue) ? entry.fullValue.toLocaleString(locale()) : entry.value;
    return (entry.fullLabel || entry.label) + (entry.resetAt || entry.live ? "" : " · " + value) + (hint ? "\n" + hint : "");
  }

  function metric(id, value, fullValue) {
    return {id, label: t(id), shortLabel: t(id, true), value, fullValue};
  }

  function sessionMetrics() {
    const session = snapshot.session || {};
    const approximation = session.executionEstimated ? "≈ " : "";
    return [
      metric("totalTokens", tokens(session.totalTokens), session.totalTokens),
      metric("lastTokens", tokens(session.lastTokens), session.lastTokens),
      metric("lastOutputSpeed", finite(session.lastOutputSpeed) ? oneDecimal(session.lastOutputSpeed) + " tok/s" : "--"),
      {...metric("turnOutputSpeed", finite(session.turnOutputSpeed) ? oneDecimal(session.turnOutputSpeed) + " tok/s" : "--"), live:session.speedRunning},
      metric("firstTokenLatency", finite(session.firstTokenLatencyMs) ? (session.firstTokenLatencyMs < 1000
        ? Math.round(session.firstTokenLatencyMs) + " ms" : oneDecimal(session.firstTokenLatencyMs / 1000) + " s") : "--"),
      metric("cacheRate", percent(session.cacheRate)),
      metric("lastCacheRate", percent(session.lastCacheRate)),
      metric("executionMs", finite(session.executionMs) ? approximation + duration(session.executionMs) : "--"),
      metric("compactions", finite(session.compactions) ? String(session.compactions) : "--"),
      metric("inputTokens", tokens(session.inputTokens), session.inputTokens),
      metric("outputTokens", tokens(session.outputTokens), session.outputTokens),
      metric("cacheReadTokens", tokens(session.cacheReadTokens), session.cacheReadTokens),
    ];
  }

  function localMetrics() {
    const totals = snapshot.totals || {};
    const counts = ["today", "week", "all"].map(id => metric(id, tokens(totals[id]), totals[id]));
    for (const id of ["currentStreak","longestStreak"]) {
      const n = totals[id];
      counts.push(metric(id,finite(n) ? n + (settings.language === "zh" ? " 天" : n === 1 ? " day" : " days") : "--"));
    }
    return counts;
  }

  function quotaMetrics() {
    const group = activeGroup();
    const week = group?.buckets.find(bucket => bucket.windowHours === 168);
    const five = group?.buckets.find(bucket => bucket.windowHours === 5);
    const next = [five, week, ...(group?.buckets || [])].find(bucket => finite(bucket?.resetAt));
    return [
      metric("weekRemaining", percent(finite(week?.remaining) ? week.remaining * 100 : null)),
      metric("fiveRemaining", percent(finite(five?.remaining) ? five.remaining * 100 : null)),
      metric("reset", time(next?.resetAt)),
      {...metric("resetEta", resetEta(next?.resetAt)), resetAt: next?.resetAt},
    ];
  }

  function bucketMetric(group, bucket) {
    return {
      id: "bucket:" + bucket.id,
      label: bucketName(bucket),
      fullLabel: groupName(group) + " " + bucketName(bucket),
      shortLabel: groupName(group, true) + " " + bucketName(bucket, true),
      value: percent(finite(bucket.remaining) ? bucket.remaining * 100 : null),
    };
  }

  function bucketResetMetric(group, bucket) {
    return {
      id: "reset:" + bucket.id,
      label: t("resetEta"),
      fullLabel: groupName(group) + " " + bucketName(bucket) + " · " + t("resetEta"),
      shortLabel: groupName(group, true) + " " + bucketName(bucket, true) + " " + t("resetEta", true),
      value: resetEta(bucket.resetAt),
      resetAt: bucket.resetAt,
    };
  }

  function quotaExtras() {
    const extras = [];
    const current = snapshot.quota;
    if (typeof current?.plan === "string" && current.plan.trim()) extras.push(metric("plan", current.plan));
    if (finite(current?.creditBalance)) extras.push(metric("creditBalance", current.creditBalance.toLocaleString(locale())));
    return extras;
  }

  function catalog() {
    return [
      ...quotaMetrics(), ...sessionMetrics(), ...localMetrics(), ...quotaExtras(),
      ...groups().flatMap(group => group.buckets.flatMap(bucket => [bucketMetric(group, bucket), bucketResetMetric(group, bucket)])),
    ];
  }

  function row(entry, timestamp) {
    const node = element("div", "row");
    const label = element("label", "option");
    const input = element("input");
    input.type = "checkbox";
    input.checked = settings.selected.includes(entry.id);
    input.dataset.metric = entry.id;
    label.append(input, element("span", "row-text", entry.label));
    if (entry.fullLabel) input.setAttribute("aria-label", entry.fullLabel);
    const value = element("span", "row-value", entry.value);
    if (entry.resetAt) value.dataset.resetAt = String(entry.resetAt);
    node.title = metricTitle(entry);
    input.setAttribute("aria-description",node.title);
    if (entry.live) value.dataset.liveSpeed = "";
    node.append(label);
    if (timestamp) {
      const dates = element("span", "time-values");
      const scheduled = element("span", "timestamp", timestamp);
      scheduled.title = t("reset") + " · " + timestamp;
      dates.append(scheduled, value);
      node.append(dates);
    } else {
      node.append(value);
    }
    return node;
  }

  function section(label, status) {
    const card = element("section", "section");
    const head = element("h2", "section-head", label);
    if (status) head.append(status);
    card.append(head);
    return card;
  }

  function quotaNotice() {
    const quota = snapshot.quota;
    const epoch = quota?.accountEpoch;
    if (!settings.lowQuotaAlert || epoch == null || epoch !== alertEpoch) {
      alertBuckets.clear();
      alertSample = null;
      lowNotice = null;
      alertEpoch = epoch;
    }
    if (!settings.lowQuotaAlert || epoch == null || quota.stale || !finite(quota.readAt)) return null;
    const active = activeGroup();
    if (alertSample !== quota.readAt) {
      alertSample = quota.readAt;
      for (const group of groups()) for (const bucket of group.buckets) {
        if (!finite(bucket.remaining)) continue;
        const previous = alertBuckets.get(bucket.id);
        const newWindow = previous && finite(previous.resetAt) && quota.readAt >= previous.resetAt && bucket.resetAt !== previous.resetAt;
        let warned = Boolean(previous?.warned && !newWindow);
        if (!warned && !newWindow && group === active && previous?.remaining > .10 && bucket.remaining <= .10) {
          lowNotice = {group:group.id, bucket:bucket.id, until:Date.now() + 15000};
          warned = true;
        }
        if (previous && bucket.remaining > .10 && !finite(bucket.resetAt)) warned = false;
        alertBuckets.set(bucket.id, {remaining:bucket.remaining, resetAt:bucket.resetAt, warned});
      }
    }
    const bucket = lowNotice?.group === active?.id && active?.buckets.find(item => item.id === lowNotice?.bucket);
    if (!finite(bucket?.remaining) || bucket.remaining > .10 || Date.now() >= lowNotice.until) return null;
    return t("lowQuota") + " · " + bucketName(bucket, true) + " " + percent(bucket.remaining * 100);
  }

  function renderSummary() {
    const metrics = new Map(catalog().map(entry => [entry.id, entry]));
    const items = settings.selected.map(id => metrics.get(id)).filter(Boolean).slice(0, settings.minimal ? 14 : 8);
    const failed = snapshot.quota?.stale === true && settings.selected.some(id =>
      /Remaining$|^(bucket:|reset|plan$|creditBalance$)/.test(id));
    const warning = failed ? t(snapshot.quota.readAt ? "stale" : "unavailable") : null;
    const notice = quotaNotice();
    const signature = JSON.stringify([settings.language, settings.minimal, warning, notice, items, snapshot.session?.outputSpeedEstimated]);
    if (signature === lastSummary) return;
    lastSummary = signature;
    summary.replaceChildren(...items.map(item => {
      const cell = element("span", "item");
      if (!settings.minimal) cell.append(element("span", "", item.shortLabel || item.label));
      const value = element("strong", "", item.value);
      if (item.resetAt) value.dataset.resetAt = String(item.resetAt);
      cell.append(value);
      cell.title = metricTitle(item);
      if (item.live) value.dataset.liveSpeed = "";
      return cell;
    }));
    if (!items.length) summary.append(element("span", "", t("noMetrics")));
    if (notice) {
      const label = element("span", "item warning", notice);
      label.setAttribute("role", "status");
      summary.prepend(label);
    }
    if (warning) {
      const label = element("span", "warning", "!\u00a0");
      label.setAttribute("aria-label", warning);
      label.title = warning;
      summary.prepend(label); // Keep the warning before any inline ellipsis.
    }
    trigger.title = t("monitor") + (warning ? " · " + warning : "");
    trigger.setAttribute("aria-label", t("monitor") + (items.length ? " · " +
      items.map(item => (item.fullLabel || item.label) + " " + item.value).join(" · ") : "") +
      (warning ? " · " + warning : ""));
  }

  let activityView = {};
  const activityResize = new ResizeObserver(entries => {
    for (const {target} of entries) {
      if (!target.isConnected || !target.clientHeight) continue;
      const toggle = target.nextElementSibling.firstElementChild;
      toggle.hidden = !target.classList.contains("full") && target.scrollHeight <= target.clientHeight + 1;
    }
  });
  function renderActivity() {
    activityResize.disconnect();
    const activity = snapshot.activity;
    const status = activity?.status === "stale" ? "activityStale"
      : activity?.status === "unavailable" ? "activityUnavailable" : "syncing";
    const card = section(t("accountActivity"),
      activity?.status === "ready" ? null : element("span", "state", t(status)));
    card.classList.add("activity");
    card.append(element("p", "subhead", "Varun Mohan · @_mohansolo"));

    const post = /^\d{10,22}$/.test(activity?.post?.id) ? activity.post : null;
    const footer = element("div", "line muted activity-footer");
    const link = element("a", "", t(post ? "originalPost" : "viewProfile"));
    link.href = "https://x.com/_mohansolo" + (post ? "/status/" + post.id : "");
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.dataset.activityLink = "";
    if (post) {
      if (activityView.id !== post.id) activityView = {id:post.id, full:false, source:false};
      const translated = settings.language === "zh" && post.textZh;
      const copy = element("p", "activity-text");
      copy.id = "activity-copy";
      const actions = element("div", "activity-actions");
      const expand = element("button"), source = element("button");
      expand.type = source.type = "button";
      expand.hidden = !activityView.full;
      expand.dataset.activityLink = "expand";
      source.dataset.activityLink = "source";
      expand.setAttribute("aria-controls", copy.id);
      source.setAttribute("aria-controls", copy.id);
      actions.append(expand);
      if (translated) actions.append(source);
      card.append(copy, actions);
      const stamp = element("time", "", time(post.postedAt));
      stamp.dateTime = new Date(post.postedAt).toISOString();
      const meta = element("span");
      const showPost = () => {
        const chinese = translated && !activityView.source;
        copy.textContent = chinese ? post.textZh : post.text;
        copy.classList.toggle("full", activityView.full);
        expand.textContent = t(activityView.full ? "activityCollapse" : "activityExpand");
        expand.setAttribute("aria-expanded", String(activityView.full));
        source.textContent = t(activityView.source ? "activityChinese" : "activitySource");
        meta.replaceChildren(stamp);
        if (chinese) meta.append(" · " + t("machineTranslation"));
        // Also remeasure when switching between equally tall clamped versions.
        activityResize.unobserve(copy);
        activityResize.observe(copy);
      };
      expand.addEventListener("click", () => {
        activityView.full = !activityView.full;
        showPost();
      });
      source.addEventListener("click", () => {
        activityView.source = !activityView.source;
        showPost();
      });
      showPost();
      footer.append(meta);
    }
    footer.append(link);
    card.append(footer);
    return card;
  }

  function renderOverview() {
    const columns = element("div", "columns");
    const stack = element("div", "stack");
    const sessionCard = section(t("session"));
    sessionCard.classList.add("usage");
    if (!snapshot.session) sessionCard.append(element("p", "muted", t("noSession")));
    if (snapshot.session?.partial) sessionCard.append(element("p", "muted", t("partial")));
    sessionCard.append(...sessionMetrics().map(entry => row(entry)));
    const localCard = section(t("local"));
    localCard.classList.add("local");
    if (snapshot.totals?.archiveError) localCard.append(element("p", "muted", t("archiveError")));
    localCard.append(...localMetrics().map(entry => row(entry)));
    stack.append(sessionCard, localCard, renderActivity());

    const state = snapshot.quota?.readAt ? (snapshot.quota.stale ? "stale" : "synced") :
      (snapshot.quota?.stale || snapshot.quota?.error ? "unavailable" : "syncing");
    const status = element("span", "state " + state, t(state));
    status.setAttribute("role", "status");
    const quotaCard = section(t("quotas"), status);
    quotaCard.classList.add("quota");
    if (snapshot.quota?.stale || snapshot.quota?.error) {
      const retryLine = element("div", "line");
      retryLine.append(element("span", "caption", t(snapshot.quota.error || "read-failed")));
      const retry = element("button", "", t(retryQueued || snapshot.quota.refreshing ? "retrying" : "retry"));
      retry.type = "button";
      retry.dataset.retry = "";
      retry.disabled = retryQueued || Boolean(snapshot.quota.refreshing);
      retryLine.append(retry);
      quotaCard.append(retryLine);
    }
    const model = snapshot.model || snapshot.session?.model;
    const selectedGroup = activeGroup();
    quotaCard.append(element("p", "subhead", model ? t("model") + " · " + model : t("modelUnknown")));
    quotaCard.append(...[...quotaMetrics(), ...quotaExtras()].map(entry => row(entry)));

    for (const group of groups()) {
      const card = element("div", "group" + (group === selectedGroup ? " active" : ""));
      card.append(element("h3", "subhead", groupName(group)));
      for (const bucket of group.buckets) {
        card.append(row(bucketMetric(group, bucket)));
        if (finite(bucket.remaining)) {
          const track = element("div", "track");
          track.classList.toggle("low", bucket.remaining <= .10);
          track.setAttribute("aria-hidden", "true");
          const fill = element("span");
          fill.style.width = Math.max(0, Math.min(1, bucket.remaining)) * 100 + "%";
          track.append(fill);
          card.append(track);
        }
        if (bucket.resetAt) card.append(row(bucketResetMetric(group, bucket), time(bucket.resetAt)));
      }
      quotaCard.append(card);
    }
    if (snapshot.quota?.readAt) quotaCard.append(element("p", "caption", t("updated") + " · " + time(snapshot.quota.readAt)));
    const previous = snapshot.quota?.previousReading;
    if (previous?.groups?.length) {
      const details = element("details");
      details.dataset.detail = "previous-account";
      details.append(element("summary", "", t("previousAccount") + " · " + time(previous.readAt)));
      for (const group of previous.groups) {
        const values = group.buckets.filter(bucket => finite(bucket.remaining)).map(bucket =>
          bucketName(bucket) + " " + percent(bucket.remaining * 100));
        details.append(element("p", "caption", groupName(group) + " · " + values.join(" · ")));
      }
      quotaCard.append(details);
    }
    columns.append(stack, quotaCard);
    body.append(columns);
  }

  function configField(label, input) {
    const item = element("label", "line");
    item.append(element("span", "", label), input);
    return item;
  }

  function configSelect(id, values, current) {
    const select = element("select");
    select.dataset.setting = id;
    for (const [value, label] of values) {
      const option = element("option", "", label);
      option.value = value;
      option.selected = String(value) === String(current);
      select.append(option);
    }
    return select;
  }

  function configCheckbox(id) {
    const input = element("input");
    input.type = "checkbox";
    input.dataset.setting = id;
    input.checked = settings[id];
    return input;
  }

  function renderSettings() {
    const card = section(t("settings"));
    const controls = element("div", "config");
    controls.append(
      configField(t("language"), configSelect("language", [["zh", "简体中文"], ["en", "English"]], settings.language)),
      configField(t("interval"), configSelect("refreshSeconds", [[30, "30 " + t("seconds")], [60, "60 " + t("seconds")]], settings.refreshSeconds)),
      configField(t("textTone"), configSelect("textTone", textTones.map(tone => [tone, t(tone)]), settings.textTone)),
      configField(t("minimal"), configCheckbox("minimal")),
      configField(t("countdown"), configCheckbox("countdown")),
      configField(t("lowQuotaAlert"), configCheckbox("lowQuotaAlert")),
      configField(t("autoUpdate"), configCheckbox("autoUpdate")),
    );
    card.append(controls);
    const update = snapshot.appUpdate;
    if (settings.autoUpdate && update) {
      let message = t("updateChecking");
      if (update.status === "current") message = t("updateChecked") + " · v" + snapshot.version;
      if (update.status === "ready") message = t("updateReady") + " · v" + update.version;
      if (update.status === "unavailable") message = t("updateRetryAt").replace("{time}", time(update.nextCheckAt, false));
      if (update.status === "rate-limited") message = t("updateLimited").replace("{time}", time(update.nextCheckAt, false));
      card.append(element("p", "caption update-status", message));
    }
    body.append(card);
  }


  function localDay(at, offset = 0) {
    const date = new Date(at);
    return +new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
  }

  function dateKey(at) {
    const date = new Date(at);
    return [date.getFullYear(), ...[date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, "0"))].join("-");
  }

  function parseDates(from, to, now) {
    const start = Date.parse(from + "T00:00");
    const last = Date.parse(to + "T00:00");
    if (!finite(start) || !finite(last) || dateKey(start) !== from || dateKey(last) !== to ||
        start > last || last > now || start < 0) return null;
    return {start, last};
  }

  // The end is exclusive for completed days. Calendar arithmetic keeps both
  // short and long days intact across daylight-saving transitions.
  function historyPeriod(days, dates, records, now) {
    let start = localDay(now);
    let end = now;
    if (days === -1 && dates) {
      start = dates.start;
      end = Math.min(now, localDay(dates.last, 1) - 1);
    } else if (days === 0) {
      for (const record of records) {
        if (finite(record.time) && record.time >= 0 && record.time < start && finite(record.total)) start = localDay(record.time);
      }
    } else start = localDay(now, 1 - days);
    const span = Math.round((localDay(end) - start) / 86400000) + 1;
    return {start, end, span};
  }

  function historyTokens(records, {start, end, span}) {
    const summed = new Map();
    for (const record of records) {
      if (!finite(record.time) || record.time < start || record.time > end || !finite(record.total)) continue;
      const bucket = new Date(record.time);
      if (span === 1) bucket.setMinutes(0, 0, 0);
      else bucket.setHours(0, 0, 0, 0);
      summed.set(+bucket, (summed.get(+bucket) || 0) + record.total);
    }
    return [...summed].sort((a, b) => a[0] - b[0]);
  }

  function trendBars(points, {start, span}) {
    if (span <= 60) return points;
    const bars = new Map();
    for (const [at, value] of points) {
      const day = new Date(at);
      const key = span > 371 ? +new Date(day.getFullYear(), day.getMonth(), 1)
        : localDay(start, 7 * Math.floor(Math.round((at - start) / 86400000) / 7));
      const time = Math.max(start, key);
      bars.set(time, (bars.get(time) ?? 0) + value);
    }
    return [...bars];
  }

  const chartDrawers = new WeakMap();
  function paintChart(canvas, width, height, pixels) {
    const draw = chartDrawers.get(canvas);
    if (!draw || !canvas.isConnected || !width || !height) return;
    const pixelWidth = pixels?.inlineSize || Math.round(width * devicePixelRatio);
    const pixelHeight = pixels?.blockSize || Math.round(height * devicePixelRatio);
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
    context.clearRect(0, 0, width, height);
    context.save();
    try { draw(context, width, height); } finally { context.restore(); }
  }

  const chartResize = new ResizeObserver(entries => {
    for (const entry of entries) {
      const {width, height} = entry.contentRect;
      paintChart(entry.target, width, height, entry.devicePixelContentBoxSize?.[0]);
    }
  });

  function watchChart(canvas, draw) {
    chartDrawers.set(canvas, draw);
    chartResize.observe(canvas, {box:"device-pixel-content-box"});
  }

  const trendGapMs = 10 * 60_000;

  function quotaTrendPoints(history, bucket, end) {
    const points = [];
    let last = null;
    let missed = false;
    for (const sample of history) {
      const at = sample.time;
      if (!finite(at) || at > end || (last && at <= last.at)) continue;
      const value = sample.buckets?.[bucket];
      if (!finite(value)) { missed = true; continue; }
      const resetAt = sample.resets?.[bucket];
      const gap = Boolean(last && (missed || at - last.at > trendGapMs));
      // A rolling reset estimate can move while it is still in the future.
      const crossedReset = Boolean(last && finite(last.resetAt) && last.at < last.resetAt && last.resetAt <= at);
      const reset = Boolean(last && finite(last.resetAt) && last.resetAt <= at && finite(resetAt) && resetAt > at);
      const delta = last ? (value - last.value) * 100 : null;
      points.push([at, value, {delta, gap, reset, boundary: gap || crossedReset || reset || delta > 0}]);
      last = {at, value, resetAt};
      missed = false;
    }
    return points;
  }

  function hourlyQuotaRate(points, now) {
    const latest = points.at(-1);
    if (!latest || now - latest[0] > trendGapMs) return null;
    const hour = 3_600_000;
    const cutoff = now - hour;
    let i = points.length - 1;
    while (i > 0 && points[i - 1][0] >= cutoff) {
      if (points[i][2].boundary) return null;
      i--;
    }
    const first = points[i];
    const elapsed = latest[0] - first[0];
    if (first[0] - cutoff > trendGapMs || elapsed < hour - trendGapMs) return null;
    return (first[1] - latest[1]) * 100 * hour / elapsed;
  }

  function nearestSample(points, at) {
    let low = 0, high = points.length - 1;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (points[mid][0] < at) low = mid + 1;
      else high = mid;
    }
    return low > 0 && at - points[low - 1][0] < points[low][0] - at ? low - 1 : low;
  }

  function trendPointText([at, value, change]) {
    const parts = [time(at), t("trendLeft") + " " + percent(value * 100)];
    if (change.reset) parts.push(t("trendReset"));
    if (change.delta === null) parts.push(t("trendFirst"));
    else if (change.delta === 0) parts.push(t("trendSteady"));
    else {
      const number = Math.abs(change.delta).toLocaleString(locale(), {maximumFractionDigits:2});
      parts.push(t(change.delta > 0 ? "trendRise" : "trendDrop") + " " + number + t("trendPp"));
    }
    if (change.gap) parts.push(t("trendGap"));
    return parts.join(" · ");
  }

  function drawChart(context, W, H, points, {start, end, span}, trend) {
    const colors = getComputedStyle(theme);
    const high = trend ? 1 : Math.max(1, ...points.map(point => point[1]));
    context.font = `${colors.fontWeight} 12px ${colors.fontFamily}`;
    const labels = [0, .5, 1].map(fraction => trend ? percent(100 * fraction) : tokens(high * fraction));
    const xMin = Math.ceil(Math.max(...labels.map(label => context.measureText(label).width))) + 10;
    const xMax = W - 6, yMin = 12, yMax = H - 22;
    const axisEnd = trend ? end : localDay(end, 1);
    const getX = n => xMin + (xMax - xMin) * (n - start) / Math.max(1, axisEnd - start);
    const getY = n => yMax - (yMax - yMin) * n / high;
    const color = name => colors.getPropertyValue(name).trim();
    context.lineWidth = 1;
    for (const [index, label] of labels.entries()) {
      const y = getY(high * index / 2);
      context.strokeStyle = color("--edge");
      context.beginPath();
      context.moveTo(xMin, y);
      context.lineTo(xMax, y);
      context.stroke();
      context.fillStyle = color("--quiet");
      context.textAlign = "right";
      context.fillText(label, xMin - 6, y + 4);
    }
    context.fillStyle = color("--quiet");
    context.textAlign = "left";
    context.fillText(span > 60 ? dateKey(start) : time(start, span !== 1), xMin, H - 4);
    context.textAlign = "right";
    context.fillText(span > 60 ? dateKey(end) : time(end, span !== 1), xMax, H - 4);
    if (trend) {
      context.strokeStyle = color("--quota-teal");
      context.lineWidth = 2;
      context.lineJoin = "round";
      context.lineCap = "round";
      context.beginPath();
      for (const [i, [at, value]] of points.entries()) {
        const x = getX(at), y = getY(value);
        if (i === 0 || points[i][2].boundary) {
          context.moveTo(x, y);
          // Round caps make a dot for isolated samples.
          if (i + 1 === points.length || points[i + 1][2].boundary) context.lineTo(x + .01, y);
        } else {
          context.lineTo(x, y);
        }
      }
      context.stroke();
      context.fillStyle = color("--quota-teal");
      for (const [at, value, change] of points) {
        if (!change.reset && !(change.delta > 0)) continue;
        const x = getX(at), y = getY(value);
        if (change.reset) context.fillRect(x - 2, y - 2, 4, 4);
        else {
          context.beginPath();
          context.arc(x, y, 2, 0, 2 * Math.PI);
          context.fill();
        }
      }
      return {xMin, xMax, getX, getY, end};
    }
    context.fillStyle = color("--usage-blue");
    for (const point of points) {
      const date = new Date(point[0]);
      const next = span === 1 ? point[0] + 3600000 : span > 371 ? +new Date(date.getFullYear(), date.getMonth() + 1, 1)
        : localDay(point[0], span > 60 ? 7 : 1);
      const slot = getX(Math.min(next, axisEnd)) - getX(point[0]);
      const width = Math.max(1, Math.min(22, slot * .75));
      const x = Math.min(xMax - width, getX(point[0]) + Math.max(0, (slot - width) / 2));
      const y = getY(point[1]);
      context.fillRect(x, y, width, yMax - y);
    }
  }

  function chart(card, points, period, bucket, expanded) {
    const {start, span} = period;
    if (!points.length) {
      card.append(element("p", "muted", t("noHistory")));
      return;
    }
    const trend = bucket != null;
    const canvas = element("canvas", "chart");
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", t(trend ? "remaining" : "tokens"));
    if (trend) {
      const plot = element("div", "trend-plot");
      const marker = element("i", "trend-marker");
      marker.hidden = true;
      const readout = element("div", "muted stat-point-detail");
      plot.append(canvas, marker);
      card.append(plot, readout);
      canvas.dataset.statPoint = "quota-trend";
      canvas.tabIndex = 0;
      canvas.setAttribute("role", "slider");
      canvas.setAttribute("aria-valuemin", "1");
      canvas.setAttribute("aria-valuemax", String(points.length));
      canvas.title = t("trendInspect");
      const last = points.length - 1;
      let index = last;
      if (trendSelection?.bucket === bucket && trendSelection.range === rangeDays) {
        const found = nearestSample(points, trendSelection.time);
        if (points[found][0] === trendSelection.time) index = found;
      }
      let axes;
      function updatePoint() {
        const point = points[index];
        const description = trendPointText(point);
        readout.textContent = description;
        canvas.setAttribute("aria-valuenow", String(index + 1));
        canvas.setAttribute("aria-valuetext", description);
        if (!axes) return;
        marker.style.left = axes.getX(point[0]) + "px";
        marker.style.top = axes.getY(point[1]) + "px";
        marker.hidden = false;
      }
      function select(indexToShow) {
        index = indexToShow;
        trendSelection = {bucket, range:rangeDays, time:points[index][0]};
        updatePoint();
      }
      function inspect(event) {
        if (!axes || axes.xMax <= axes.xMin) return;
        const x = event.clientX - canvas.getBoundingClientRect().left;
        const at = start + (x - axes.xMin) * (axes.end - start) / (axes.xMax - axes.xMin);
        const next = nearestSample(points, at);
        if (next !== index) select(next);
      }
      canvas.addEventListener("pointermove", inspect);
      canvas.addEventListener("click", inspect);
      canvas.addEventListener("keydown", event => {
        const choices = {ArrowLeft:index - 1, ArrowDown:index - 1, ArrowRight:index + 1, ArrowUp:index + 1, Home:0, End:last};
        if (!Object.hasOwn(choices, event.key)) return;
        event.preventDefault();
        select(Math.max(0, Math.min(last, choices[event.key])));
      });
      watchChart(canvas, (ctx, width, height) => {
        axes = drawChart(ctx, width, height, points, period, true);
        updatePoint();
      });
    } else {
      card.append(canvas);
      const bars = trendBars(points, period);
      watchChart(canvas, (ctx, width, height) => drawChart(ctx, width, height, bars, period, false));
    }

    const detail = element("details");
    detail.dataset.detail = trend ? "quota" : "token";
    const wrap = element("div", "data-scroll");
    const table = element("table");
    const head = element("thead");
    const names = element("tr");
    names.append(element("th", "", t("time")), element("th", "", t("value")));
    head.append(names);
    const rows = element("tbody");
    function fillRows() {
      if (!detail.open || rows.childElementCount) return;
      const first = trend ? Math.max(0, points.length - 120) : 0;
      for (let i = points.length - 1; i >= first; i--) {
        const [at, value] = points[i];
        const row = element("tr");
        row.append(element("td", "", !trend && span > 1 ? dateKey(at) : time(at)), element("td", "", trend ? percent(100 * value) : value.toLocaleString(locale())));
        rows.append(row);
      }
    }
    detail.open = expanded;
    if (expanded) fillRows();
    else detail.addEventListener("toggle", fillRows);
    table.append(head, rows);
    wrap.append(table);
    detail.append(element("summary", "", t("data")), wrap);
    card.append(detail);
  }

  function weeklyRows(now) {
    const rows = Array.from({length:7}, (_, index) => {
      const day = new Date(now);
      day.setHours(0, 0, 0, 0);
      day.setDate(day.getDate() + index - 6);
      return {day, hours:Array(24).fill(null), records:[]};
    });
    const byDay = new Map(rows.map(row => [+row.day, row]));
    for (const record of snapshot.stats ?? []) {
      if (!finite(record.time) || record.time > now) continue;
      const day = new Date(record.time);
      const hour = day.getHours();
      day.setHours(0, 0, 0, 0);
      const row = byDay.get(+day);
      if (!row) continue;
      row.records.push(record);
      if (finite(record.total)) row.hours[hour] = (row.hours[hour] ?? 0) + record.total;
    }
    return rows;
  }

  function sumStatField(records, field) {
    if (!records.length || records.some(record => !finite(record[field]))) return null;
    return records.reduce((sum, record) => sum + record[field], 0);
  }

  function statPoint(css, label, index) {
    const point = element("button", css);
    point.type = "button";
    point.dataset.statPoint = String(index);
    point.title = label;
    point.setAttribute("aria-label", label);
    return point;
  }

  function renderHeatmap(card, rows, formatDay, now) {
    const grid = element("div", "stats-heatmap");
    grid.append(element("span"));
    for (let hour = 0; hour < 24; hour++) {
      grid.append(element("span", "muted", hour % 6 === 0 || hour === 23 ? String(hour) : ""));
    }
    const highest = Math.max(1, ...rows.flatMap(row => row.hours.map(value => value ?? 0)));
    for (const [index, row] of rows.entries()) {
      const day = formatDay(row.day);
      grid.append(element("span", "muted", day));
      for (const [hour, value] of row.hours.entries()) {
        const at = new Date(row.day);
        at.setHours(hour);
        const future = +at > now;
        const label = day + " " + String(hour).padStart(2, "0") + ":00 · " +
          (finite(value) ? tokens(value) + " Token" : t(future ? "futureHour" : "noPoint"));
        const point = statPoint("stat-hour", label, index * 24 + hour);
        point.tabIndex = point.dataset.statPoint === selectedHour ? 0 : -1;
        if (finite(value)) point.style.setProperty("--strength", (value ? 25 + 75 * Math.sqrt(value / highest) : 8) + "%");
        else point.setAttribute(future ? "data-future" : "data-empty", "");
        grid.append(point);
      }
    }
    card.append(grid, heatLegend());
  }

  function heatLegend() {
    const key = element("div", "heat-key", t("lowActivity"));
    key.setAttribute("aria-hidden", "true");
    for (const strength of [8, 34, 55, 77, 100]) {
      const shade = element("i");
      shade.style.setProperty("--strength", strength + "%");
      key.append(shade);
    }
    key.append(t("highActivity"), element("i", "missing"), t("noPoint"));
    return key;
  }

  function renderDailyTokens(card, rows, formatDay) {
    const totals = rows.map(row => sumStatField(row.records.filter(record => finite(record.total)), "total"));
    const high = Math.max(1, ...totals.map(total => total ?? 0));
    const columns = element("div", "stat-days");
    for (const [index, row] of rows.entries()) {
      const date = formatDay(row.day);
      const value = totals[index];
      const point = statPoint("stat-day", date + " · " + (finite(value) ? tokens(value) + " Token" : t("noPoint")), index);
      const track = element("span", "stat-bar-track");
      track.setAttribute("aria-hidden", "true");
      const bar = element("span", "stat-bar");
      bar.style.height = (finite(value) ? value / high * 100 : 0) + "%";
      bar.toggleAttribute("data-empty", !finite(value));
      track.append(bar);
      point.append(track, element("span", "stat-date", date));
      columns.append(point);
    }
    card.append(columns);
  }

  function renderTokenBreakdown(card, rows) {
    const records = rows.flatMap(row => row.records);
    const parts = [
      ["cachedInput", sumStatField(records, "cache"), "--stats-cache"],
      ["uncachedInput", sumStatField(records, "input"), "--stats-input"],
      ["statsOutput", sumStatField(records, "output"), "--stats-output"],
    ];
    const total = parts.every(([, value]) => finite(value)) ? parts.reduce((sum, [, value]) => sum + value, 0) : null;
    const bar = element("div", "stat-composition");
    bar.setAttribute("aria-hidden", "true");
    const legend = element("dl", "stat-parts");
    for (const [name, value, color] of parts) {
      const share = total > 0 ? value / total * 100 : null;
      const label = element("dt");
      const marker = element("i");
      marker.setAttribute("aria-hidden", "true");
      marker.style.background = "var(" + color + ")";
      label.append(marker, t(name));
      legend.append(label, element("dd", "", tokens(value) + (share !== null ? " · " + percent(share) : "")));
      if (share !== null) {
        const segment = element("span");
        segment.style.width = share + "%";
        segment.style.background = marker.style.background;
        bar.append(segment);
      }
    }
    if (total > 0) card.append(bar);
    card.append(legend);
  }

  function renderDailyCache(card, rows, formatDay) {
    const shares = rows.map(({records}) => {
      const input = sumStatField(records, "input");
      const cache = sumStatField(records, "cache");
      return finite(input) && finite(cache) && input + cache > 0 ? cache / (input + cache) : null;
    });
    const plot = element("div", "stat-cache");
    const canvas = element("canvas");
    canvas.setAttribute("aria-hidden", "true");
    const days = element("div", "stat-days");
    for (const [index, row] of rows.entries()) {
      const date = formatDay(row.day);
      const share = shares[index];
      const point = statPoint("stat-day", date + " · " + (share === null ? t("noPoint") : percent(share * 100)), index);
      point.append(element("span", "stat-date", date));
      days.append(point);
    }
    plot.append(canvas, days);
    card.append(plot);
    watchChart(canvas, (ctx, width, height) => {
      const colors = getComputedStyle(card);
      const xAt = index => width * (index + .5) / rows.length;
      const yAt = share => height - 5 - share * (height - 10);
      ctx.strokeStyle = colors.getPropertyValue("--edge").trim();
      ctx.beginPath();
      for (const guide of [0, .5, 1]) {
        ctx.moveTo(0, yAt(guide));
        ctx.lineTo(width, yAt(guide));
      }
      ctx.stroke();
      ctx.fillStyle = ctx.strokeStyle = colors.getPropertyValue("--stats-input").trim();
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (const [i, share] of shares.entries()) {
        if (share === null) continue;
        if (i > 0 && shares[i - 1] !== null) ctx.lineTo(xAt(i), yAt(share));
        else ctx.moveTo(xAt(i), yAt(share));
      }
      ctx.stroke();
      for (const [i, share] of shares.entries()) {
        if (share === null) continue;
        ctx.beginPath();
        ctx.arc(xAt(i), yAt(share), 3, 0, 2 * Math.PI);
        ctx.fill();
      }
    });
  }

  function renderUsageStats() {
    const card = section(t("weeklyStats"));
    card.classList.add("stats-card", "local");
    const selector = element("div", "history-controls stats-controls");
    selector.setAttribute("role", "group");
    selector.setAttribute("aria-label", t("weeklyStats"));
    for (const id of ["hourlyActivity", "dailyTokens", "tokenBreakdown", "dailyCache"]) {
      const button = element("button", "range", t(id));
      button.type = "button";
      button.dataset.usageChart = id;
      button.setAttribute("aria-pressed", String(id === usageChart));
      selector.append(button);
    }
    card.append(selector);
    const plot = element("div", "stats-plot");
    card.append(plot);
    const now = Date.now();
    const rows = weeklyRows(now);
    const formatDay = new Intl.DateTimeFormat(locale(), {month:"numeric", day:"numeric"}).format;
    if (usageChart === "hourlyActivity") renderHeatmap(plot, rows, formatDay, now);
    else if (usageChart === "dailyTokens") renderDailyTokens(plot, rows, formatDay);
    else if (usageChart === "tokenBreakdown") renderTokenBreakdown(plot, rows);
    else renderDailyCache(plot, rows, formatDay);
    if (usageChart !== "tokenBreakdown") {
      const hint = usageChart === "hourlyActivity" ? "inspectHours" : usageChart === "dailyCache" ? "cacheFormula" : "inspectDays";
      const detail = element("div", "muted stat-point-detail", t(hint));
      const showPoint = event => {
        const point = event.target.closest("[data-stat-point]");
        if (!point) return;
        detail.textContent = point.title;
        if (event.type === "focusin" && point.classList.contains("stat-hour")) {
          card.querySelector('.stat-hour[tabindex="0"]').tabIndex = -1;
          point.tabIndex = 0;
          selectedHour = point.dataset.statPoint;
        }
      };
      card.addEventListener("pointerover", showPoint);
      card.addEventListener("focusin", showPoint);
      card.addEventListener("click", showPoint);
      card.addEventListener("keydown", event => {
        const point = event.target.closest(".stat-hour");
        const directions = {ArrowRight:1, ArrowLeft:-1, ArrowDown:24, ArrowUp:-24};
        if (!point || !Object.hasOwn(directions, event.key)) return;
        event.preventDefault();
        const index = Number(point.dataset.statPoint) + directions[event.key];
        card.querySelector('[data-stat-point="' + index + '"]')?.focus();
      });
      plot.append(detail);
    }
    return card;
  }

  function renderYear(previous) {
    const now = Date.now();
    const start = localDay(now, -364);
    const daily = historyTokens(snapshot.history ?? [], {start, end:now, span:365});
    const values = new Map(daily);
    const highest = Math.max(1, ...values.values());
    const key = start + ":" + locale();
    const reuse = previous?.dataset.year === key;
    const card = reuse ? previous : section(t("usageYear"));
    if (!reuse) {
      card.dataset.year = key;
      card.classList.add("stats-card");
      const caption = element("div", "subhead");
      const scroll = element("div", "year-scroll");
      const grid = element("div", "year-grid");
      const detail = element("div", "muted stat-point-detail", t("inspectDays"));
      const offset = (new Date(start).getDay() + 6) % 7;
      const months = new Intl.DateTimeFormat(locale(), {month:"short"});
      for (const [i, label] of (settings.language === "zh" ? ["一","三","五","日"] : ["M","W","F","S"]).entries()) {
        const weekday = element("span", "muted", label);
        weekday.style.gridArea = (2 + 2 * i) + " / 1";
        grid.append(weekday);
      }
      for (let i = 0; i < 365; i++) {
        const date = new Date(localDay(start, i));
        const column = Math.floor((i + offset) / 7) + 2;
        if (date.getDate() === 1 && column <= 53) {
          const label = element("span", "muted");
          label.append(element("span", "long-month", months.format(date)), element("span", "short-month", date.getMonth() + 1));
          label.style.gridArea = "1 / " + Math.min(column, 52) + " / 2 / span 3";
          grid.append(label);
        }
        const point = statPoint("stat-hour", "", "year-" + i);
        point.style.gridArea = ((i + offset) % 7 + 2) + " / " + column;
        point.tabIndex = i === 364 ? 0 : -1;
        grid.append(point);
      }
      function inspect(event) {
        const point = event.target.closest(".stat-hour");
        if (!point) return;
        detail.textContent = point.title;
        if (event.type === "focusin") {
          grid.querySelector('[tabindex="0"]').tabIndex = -1;
          point.tabIndex = 0;
        }
      }
      for (const type of ["pointerover", "click", "focusin"]) grid.addEventListener(type, inspect);
      grid.addEventListener("keydown", event => {
        const delta = {ArrowRight:7, ArrowLeft:-7, ArrowDown:1, ArrowUp:-1};
        if (!Object.hasOwn(delta, event.key)) return;
        event.preventDefault();
        const index = Number(event.target.dataset.statPoint.slice(5)) + delta[event.key];
        grid.querySelector('[data-stat-point="year-' + index + '"]')?.focus();
      });
      scroll.append(grid);
      card.append(caption, scroll, heatLegend(), detail);
      requestAnimationFrame(() => { scroll.scrollLeft = scroll.scrollWidth; });
    }
    const caption = dateKey(start) + " – " + dateKey(now) + " · " + values.size + t("recordedDays");
    const subhead = card.querySelector(".subhead");
    if (caption !== subhead.textContent) subhead.textContent = caption;
    // Keep all 365 controls and the user's keyboard position when a new token arrives.
    card.querySelectorAll(".stat-hour").forEach((point, i) => {
      const at = localDay(start, i);
      const value = values.get(at);
      const strength = finite(value) ? (value ? 25 + 75 * Math.sqrt(value / highest) : 8).toFixed(1) + "%" : "";
      if (reuse && point.dataset.value === String(value) && point.style.getPropertyValue("--strength") === strength) return;
      const label = dateKey(at) + " · " + (finite(value) ? value.toLocaleString(locale()) + " Token" : t("noPoint"));
      point.dataset.value = String(value);
      point.title = label;
      point.setAttribute("aria-label", label);
      point.toggleAttribute("data-empty", !finite(value));
      point.style.setProperty("--strength", strength);
      if (shadow.activeElement === point || point.matches(":hover")) card.querySelector(".stat-point-detail").textContent = label;
    });
    return card;
  }

  function renderPeriod() {
    const period = element("div", "history-controls period");
    period.setAttribute("role", "group");
    period.setAttribute("aria-label", t("period"));
    for (const [days, label] of [[1, "dayRange"], [7, "weekRange"], [30, "monthRange"], [90, "quarterRange"],
      [180, "halfRange"], [365, "yearRange"], [0, "allRange"], [-1, "customRange"]]) {
      const button = element("button", "range", t(label));
      button.type = "button";
      button.dataset.range = String(days);
      if (days === -1) button.setAttribute("aria-expanded", String(customOpen));
      button.setAttribute("aria-pressed", String(days === rangeDays));
      period.append(button);
    }
    if (customOpen) {
      const now = Date.now();
      const dates = element("div", "custom-dates");
      const current = historyPeriod(rangeDays, customDates, snapshot.history ?? [], now);
      function dateInput(label, at) {
        const input = element("input");
        input.type = "date";
        input.setAttribute("aria-label", t(label));
        input.value = dateKey(at);
        input.max = dateKey(now);
        return input;
      }
      const from = dateInput("fromDate", customDates?.start ?? current.start);
      const to = dateInput("toDate", customDates?.last ?? current.end);
      const error = element("span");
      error.setAttribute("role", "alert");
      error.hidden = true;
      const apply = element("button", "", t("applyRange"));
      apply.type = "button";
      function applyDates() {
        const result = parseDates(from.value, to.value, Date.now());
        if (!result) {
          error.hidden = false;
          error.textContent = t("invalidDates");
          return;
        }
        customDates = result;
        rangeDays = -1;
        trendSelection = null;
        render(true);
        error.hidden = true;
      }
      apply.addEventListener("click", applyDates);
      dates.addEventListener("keydown", event => {
        if (event.key === "Enter" && event.target !== apply) {
          event.preventDefault();
          applyDates();
        }
      });
      dates.append(from, "–", to, apply, error);
      period.append(dates);
    }
    return period;
  }

  function renderTokenHistory(period, expanded) {
    const points = historyTokens(snapshot.history || [], period);
    const amount = points.length ? points.reduce((sum, point) => sum + point[1], 0) : null;
    const number = element("span", "", tokens(amount));
    if (amount !== null) number.title = amount.toLocaleString(locale()) + " Token";
    const tokenCard = section(t("tokens"), number);
    tokenCard.classList.add("usage");
    const grouping = period.span > 371 ? "groupedMonths" : period.span > 60 ? "groupedWeeks" : null;
    const dates = dateKey(period.start) + " – " + dateKey(period.end);
    tokenCard.append(element("div", "subhead", dates + (grouping ? " · " + t(grouping) : "")));
    chart(tokenCard, points, period, null, expanded);
    return tokenCard;
  }

  function renderQuotaHistory(period, expanded) {
    const quotaCard = section(t("remaining"));
    quotaCard.classList.add("quota");

    const buckets = new Map();
    for (const group of groups()) {
      for (const bucket of group.buckets) buckets.set(bucket.id, groupName(group) + " · " + bucketName(bucket));
    }
    for (const point of snapshot.quotaHistory || []) {
      for (const id of Object.keys(point.buckets || {})) {
        if (!buckets.has(id)) buckets.set(id, id);
      }
    }
    // Only a user selection pins the chart. Otherwise follow the active model.
    const active = activeGroup()?.buckets;
    const selected = buckets.has(chartBucket) ? chartBucket :
      active?.find(bucket => bucket.windowHours === 168)?.id || active?.[0]?.id || buckets.keys().next().value;
    if (buckets.size) {
      const controls = element("div", "history-controls");
      const select = configSelect("chartBucket", buckets, selected);
      select.setAttribute("aria-label", t("quotaWindow"));
      controls.append(select);
      quotaCard.append(controls);
    }
    const now = Date.now();
    const samples = quotaTrendPoints(snapshot.quotaHistory || [], selected, period.end);
    const oldest = now - 31 * 86400000;
    // All quota observations remain accessible even when there are no token logs.
    if (rangeDays === 0 || period.start < oldest) quotaCard.append(element("div", "subhead", t("historyLimit")));
    const start = Math.max(oldest, rangeDays === 0 && samples.length ? localDay(samples[0][0]) : period.start);
    if (samples.length && period.end >= localDay(now)) {
      const rate = snapshot.quota?.stale ? null : hourlyQuotaRate(samples, now);
      const value = rate === null ? t("trendRateUnknown") : rate.toLocaleString(locale(), {maximumFractionDigits:2}) + t("trendRateUnit");
      quotaCard.append(element("div", "caption", t("trendRate") + " · " + value));
    }
    const span = Math.round((localDay(period.end) - localDay(start)) / 86400000) + 1;
    chart(quotaCard, samples.filter(point => point[0] >= start), {...period, start, span}, selected, expanded);
    return quotaCard;
  }

  function historySignatures() {
    historyHour = new Date().setMinutes(0, 0, 0);
    const base = [settings.language, theme.hasAttribute("data-dark")];
    const period = rangeDays === -1 ? customDates : rangeDays;
    return [
      [historyHour, statsRevision, usageChart],
      [period, customOpen, customOpen ? localDay(historyHour) : null],
      [historyHour, statsRevision, period],
      [historyHour, quotaRevision, period, chartBucket, activeGroup()?.id, snapshot.quota?.stale,
        groups().map(group => [group.id, group.name, group.buckets.map(b => [b.id, b.name, b.windowHours])])],
      [localDay(historyHour), statsRevision],
    ].map(key => JSON.stringify([base, key]));
  }

  function renderHistory(details, keys) {
    // Updating the local log must not rebuild the quota canvas or close its selector.
    const layout = body.firstElementChild || body.appendChild(element("div", "stack"));
    const period = historyPeriod(rangeDays, customDates, snapshot.history ?? [], Date.now());
    const cards = [
      renderUsageStats, renderPeriod,
      () => renderTokenHistory(period, details.has("token")),
      () => renderQuotaHistory(period, details.has("quota")),
      renderYear,
    ];
    cards.forEach((build, index) => {
      if (historyKeys?.[index] === keys[index]) return;
      const previous = layout.children[index];
      const next = build(previous);
      if (!previous) layout.append(next);
      else if (previous !== next) {
        for (const canvas of previous.querySelectorAll("canvas")) chartResize.unobserve(canvas);
        previous.replaceWith(next);
      }
    });
    historyKeys = keys;
  }

  function syncTheme() {
    let dark = Boolean(host.closest('.dark,[data-theme="dark"],[data-color-mode="dark"],[data-mode="dark"]'));
    const colors = getComputedStyle(host);
    if (!dark && colors.colorScheme === "dark") dark = true;
    if (!dark && colors.colorScheme !== "light") {
      const channels = colors.color.match(/[\d.]+/g);
      if (channels?.length >= 3) {
        dark = +channels[0] * .2126 + +channels[1] * .7152 + +channels[2] * .0722 > 150;
      } else {
        dark = matchMedia("(prefers-color-scheme: dark)").matches;
      }
    }
    theme.toggleAttribute("data-dark", dark);
  }

  function tick() {
    if (!host.isConnected) return;
    if (lowNotice && Date.now() >= lowNotice.until) {
      lowNotice = null;
      renderSummary();
    }
    if (settings.countdown) {
      const interval = settings.refreshSeconds * 1000;
      const until = snapshot.quota?.nextAt || (snapshot.quota?.readAt ? snapshot.quota.readAt + interval : null);
      const remaining = finite(until) ? Math.max(0, until - Date.now()) : null;
      const angle = remaining === null ? 0 : Math.max(0, Math.min(360, 360 * (1 - remaining / interval)));
      ring.style.setProperty("--angle", angle + "deg");
      ring.title = remaining === null ? t("syncing") : t("refreshedIn") + " " + Math.ceil(remaining / 1000) + " " + t("seconds");
    }
    const visible = opened && activeTab === "overview" ? shadow : summary;
    const current = snapshot.session;
    if (current?.speedRunning && finite(current.turnStartedAt) && current.turnOutputTokens > 0) {
      const ms = Date.now() - current.turnStartedAt;
      const caption = ms >= 1000 ? oneDecimal(current.turnOutputTokens * 1000 / ms) + " tok/s" : "--";
      for (const value of visible.querySelectorAll("[data-live-speed]")) {
        if (value.textContent !== caption) value.textContent = caption;
      }
    }
    for (const value of visible.querySelectorAll("[data-reset-at]")) {
      const caption = resetEta(Number(value.dataset.resetAt));
      if (value.textContent !== caption) value.textContent = caption;
    }
  }

  function placePanel() {
    if (!opened || !host.isConnected) return;
    const anchor = trigger.getBoundingClientRect();
    const clear = 8;
    const above = anchor.top - clear * 2;
    const below = innerHeight - anchor.bottom - clear * 2;
    const preferredHeight = 668;
    const placeAbove = above >= preferredHeight || above >= below;
    panel.style.setProperty("--panel-height", Math.max(0, Math.min(preferredHeight, placeAbove ? above : below)) + "px");
    const width = panel.offsetWidth;
    const alignedLeft = host.hasAttribute("data-inline") ? anchor.left : anchor.right - width;
    panel.style.left = Math.max(clear, Math.min(alignedLeft, innerWidth - width - clear)) + "px";
    panel.style.top = Math.max(clear, placeAbove ? anchor.top - panel.offsetHeight - clear : anchor.bottom + clear) + "px";
  }

  function setFooterNote(text) {
    footerNote.textContent = text;
    footerNote.title = text;
  }

  function render(force = false) {
    if (!host.isConnected) return;
    syncTheme();
    if (trigger.dataset.textTone !== settings.textTone) trigger.dataset.textTone = settings.textTone;
    if (ring.hidden !== !settings.countdown) ring.hidden = !settings.countdown;
    renderSummary();
    if (!opened) {
      tick();
      return;
    }
    const keyData = activeTab === "overview" ? [snapshot.quota, retryQueued, snapshot.session, snapshot.model, snapshot.activePool, snapshot.totals, snapshot.activity]
      : activeTab === "history" ? historySignatures()
      : snapshot.appUpdate;
    const signature = JSON.stringify([activeTab, settings, rangeDays, chartBucket, snapshot.version, theme.hasAttribute("data-dark"), keyData]);
    if (force || signature !== lastBody) {
      title.textContent = t("monitor");
      credit.textContent = "JiaYang-BUAA" + (snapshot.version ? " · v" + snapshot.version : "");
      close.setAttribute("aria-label", t("close"));
      for (const tab of tabButtons) {
        tab.textContent = t(tab.dataset.tab);
        tab.setAttribute("aria-pressed", String(tab.dataset.tab === activeTab));
      }
      const focus = shadow.activeElement;
      const focusField = ["metric", "setting", "range", "activity-link", "usage-chart", "stat-point"].find(name =>
        focus?.hasAttribute("data-" + name));
      const focusValue = focusField ? focus.getAttribute("data-" + focusField) : null;
      const details = new Map([...body.querySelectorAll("details[open]")].map(item =>
        [item.dataset.detail, item.querySelector(".data-scroll")?.scrollTop ?? 0]));
      const scrolled = body.scrollTop;
      if (activeTab !== "history" || !snapshot.stats || !historyKeys) {
        historyKeys = null;
        chartResize.disconnect();
        body.replaceChildren();
      }
      if (activeTab === "overview") renderOverview();
      else if (activeTab === "history" && !snapshot.stats) body.append(element("p", "muted", t("loadingStats")));
      else if (activeTab === "history") renderHistory(details, keyData);
      else renderSettings();
      setFooterNote(activeTab === "overview" ? t("selected") : activeTab === "settings" ? t("readOnly") : "");
      for (const item of body.querySelectorAll("details")) {
        if (!details.has(item.dataset.detail)) continue;
        item.open = true;
        const table = item.querySelector(".data-scroll");
        if (table) table.scrollTop = details.get(item.dataset.detail);
      }
      if (focusField) {
        [...body.querySelectorAll("[data-" + focusField + "]")]
          .find(item => item.getAttribute("data-" + focusField) === focusValue)?.focus({preventScroll:true});
      }
      body.scrollTop = scrolled;
      lastBody = signature;
    }
    tick();
    placePanel();
  }

  function setOpen(value, restoreFocus = false) {
    if (value === opened) return;
    opened = value;
    trigger.setAttribute("aria-expanded", String(opened));
    if (opened) {
      panel.hidden = false;
      if (popover) panel.showPopover();
      render(true);
      wakeMonitor();
    } else {
      if (popover && panel.matches(":popover-open")) panel.hidePopover();
      panel.hidden = true;
      if (restoreFocus) trigger.focus({preventScroll:true});
    }
  }

  trigger.addEventListener("click", () => setOpen(!opened));
  close.addEventListener("click", () => setOpen(false, true));
  tabs.addEventListener("click", event => {
    const id = event.target.closest("[data-tab]")?.dataset.tab;
    if (!id) return;
    activeTab = id;
    body.scrollTop = 0;
    render(true);
    if (activeTab === "history") wakeMonitor();
  });
  body.addEventListener("click", event => {
    if (event.target.closest("[data-retry]")) {
      retryQueued = true;
      render(true);
      wakeMonitor();
      return;
    }
    const chartId = event.target.closest("[data-usage-chart]")?.dataset.usageChart;
    if (chartId) {
      usageChart = chartId;
      render(true);
      return;
    }
    const value = event.target.closest("[data-range]")?.dataset.range;
    if (!value) return;
    if (value === "-1") customOpen = !customOpen;
    else {
      customOpen = false;
      rangeDays = Number(value);
    }
    render(true);
  });
  body.addEventListener("change", event => {
    const input = event.target;
    if (input.dataset.metric) {
      const id = input.dataset.metric;
      const limit = settings.minimal ? 14 : 8;
      if (input.checked && settings.selected.length >= limit) {
        input.checked = false;
        setFooterNote(t("maximum") + " · " + limit);
        return;
      }
      settings.selected = input.checked ? [...settings.selected, id] : settings.selected.filter(item => item !== id);
    } else {
      const id = input.dataset.setting;
      if (id === "chartBucket") {
        chartBucket = input.value;
        render(true);
        return;
      }
      if (!Object.hasOwn(defaults, id)) return;
      settings[id] = input.type === "checkbox" ? input.checked : id === "refreshSeconds" ? Number(input.value) : input.value;
    }
    saveSettings();
    wakeMonitor();
  });

  const listeners = new AbortController();
  const signal = listeners.signal;
  const resize = new ResizeObserver(placePanel);
  resize.observe(trigger);
  resize.observe(panel);
  window.addEventListener("resize", placePanel, {passive:true, signal});
  document.addEventListener("scroll", placePanel, {capture:true, passive:true, signal});
  document.addEventListener("pointerdown", event => {
    if (opened && !event.composedPath().includes(host)) setOpen(false);
  }, {capture:true, signal});
  // The composer refocuses its editor on bubbled clicks. Keep native control
  // defaults (focus, option selection and label activation) inside the monitor.
  for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "contextmenu"]) {
    shadow.addEventListener(type, event => event.stopPropagation(), {signal});
  }
  shadow.addEventListener("keydown", event => {
    // Keep monitor controls from triggering application shortcuts.
    event.stopPropagation();
    if (event.key === "Escape" && opened) {
      event.preventDefault();
      setOpen(false, true);
    }
  }, {signal});
  window.addEventListener("storage", event => {
    if (event.key === settingsKey) {
      settings = loadSettings();
      render(true);
    }
  }, {signal});
  // A disconnected worker cannot deliver its own stale flag.
  function expireQuota() {
    const quota = snapshot.quota;
    if (!quota?.readAt || quota.stale || !finite(quota.nextAt) || quota.nextAt <= 0 ||
        Date.now() - quota.nextAt < 45_000) return false;
    snapshot.quota = {...quota, stale:true, error:"refresh-delayed"};
    return true;
  }

  const timer = setInterval(() => {
    const hourChanged = opened && activeTab === "history" && new Date().setMinutes(0, 0, 0) !== historyHour;
    if (expireQuota() || hourChanged) render();
    else tick();
  }, 1000);

  function readQuotaBlocks(blocks) {
    const points = [];
    for (const {ids, resets, rows} of blocks) {
      for (const row of rows) {
        const point = {time:row[0], buckets:Object.fromEntries(ids.map((id,i) => [id,row[i+1]]))};
        if (resets) point.resets = Object.fromEntries(resets.map((id,i) => [id,row[i+1+ids.length]]));
        points.push(point);
      }
    }
    return points;
  }

  window[key] = {
    prepareContext(model) {
      setOpen(false);
      snapshot = {...snapshot, session:null, model, activePool:model && model === snapshot.model ? snapshot.activePool : null};
      render();
    },
    mount(anchor, position = "beforebegin", { inline = false } = {}) {
      if (!(anchor instanceof Element) || !anchor.isConnected || anchor === host || host.contains(anchor)) return false;
      if (!["beforebegin", "afterbegin", "beforeend", "afterend"].includes(position)) return false;
      if (mountPosition?.[0] === anchor && mountPosition[1] === position && mountPosition[2] === inline &&
          host.isConnected && (position !== "afterend" || host.previousElementSibling === anchor)) return true;
      setOpen(false);
      host.toggleAttribute("data-inline", inline);
      host.style.marginInlineStart = inline ? "5px" : "";
      if (!anchor.insertAdjacentElement(position, host)) return false;
      mountPosition = [anchor, position, inline];
      render(true);
      return true;
    },
    getDemand() {
      const previous = snapshot.quotaHistory;
      return {statsOpen: opened && activeTab === "history", needsStats: !snapshot.stats,
        historySince: previous?.at(-1)?.time ?? null, historyEpoch: snapshot.quota?.accountEpoch ?? null,
        retry: retryQueued};
    },
    update(value) {
      if (!value || typeof value !== "object") return;
      let {quotaHistory = [], stats, history} = snapshot;
      if (snapshot.quota?.accountEpoch !== value.quota?.accountEpoch) {
        quotaHistory = [];
        chartBucket = null;
        trendSelection = null;
        quotaRevision++;
      }
      const {quotaPatch, ...next} = value;
      if (quotaPatch) {
        const {replace, from, points, blocks} = quotaPatch;
        quotaHistory = blocks ? readQuotaBlocks(blocks) : replace ? points :
          quotaHistory.filter(point => point.time >= from).concat(points);
        quotaRevision++;
      }
      if (value.stats) {
        stats = value.stats;
        history = value.history;
        statsRevision++;
      }
      if (value.retryAcknowledged) retryQueued = false;
      snapshot = {...next, stats, history, quotaHistory};
      expireQuota();
      render();
    },
    applySettings(value) {
      if (!value || typeof value !== "object") return;
      settings = normalizeSettings(value);
      saveSettings();
    },
    getSettings() {
      return {...settings, selected: [...settings.selected]};
    },
    unmount() {
      setOpen(false);
      host.remove();
      mountPosition = null;
    },
    dispose() {
      this.unmount();
      chartResize.disconnect();
      resize.disconnect();
      activityResize.disconnect();
      listeners.abort();
      clearInterval(timer);
      delete window[key];
    },
  };
})();
