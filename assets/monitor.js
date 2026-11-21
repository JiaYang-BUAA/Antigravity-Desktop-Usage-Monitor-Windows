(() => {
  "use strict";

  const key = "__antigravityUsageMonitor";
  if (window[key]) return;
  const settingsKey = "antigravity-usage-monitor.settings.1";
  const textTones = ["lighter", "default", "darker"];
  const defaults = {language: "zh", minimal: false, countdown: false, refreshSeconds: 60, textTone: "default", selected: ["weekRemaining", "totalTokens"]};

  const labels = {
    monitor: ["Antigravity 用量", "Antigravity Usage"], close: ["关闭", "Close"],
    overview: ["用量", "Usage"], history: ["历史", "History"], settings: ["设置", "Settings"],
    session: ["本会话", "This conversation"], quotas: ["账户额度", "Account limits"], local: ["本机用量", "Recorded on this PC"],
    accountActivity: ["账号动态", "Account activity"], originalPost: ["查看原帖", "View post"], viewProfile: ["查看主页", "View profile"],
    activityUnavailable: ["暂时无法读取动态", "Activity unavailable"], activityStale: ["显示上次动态", "Showing cached post"],
    machineTranslation: ["机器翻译", "Machine translation"],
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
    period: ["统计时段", "Date range"], dayRange: ["今日", "Today"], weekRange: ["近 7 天", "Last 7 days"], monthRange: ["近 30 天", "Last 30 days"],
    tokens: ["Token 用量", "Token usage"], remaining: ["额度剩余趋势", "Remaining quota trend"],
    noHistory: ["这个时段还没有采集记录", "No samples in this date range"], data: ["查看数据", "View data"],
    quotaWindow: ["额度窗口", "Quota window"], time: ["时间", "Time"], value: ["用量", "Usage"], seconds: ["秒", "seconds"],
    gemini: ["Gemini 模型", "Gemini models"], thirdParty: ["Claude / GPT 模型", "Claude / GPT models"], argon: ["Gemini 4 Argon", "Gemini 4 Argon"],
    model: ["当前模型", "Current model"], updated: ["上次同步", "Last sync"], refreshedIn: ["距下次额度刷新", "Next quota refresh"],
    partial: ["日志记录有限", "Partial log coverage"], modelUnknown: ["等待识别当前模型", "Waiting for the active model"],
    reached: ["等待额度刷新", "Awaiting quota refresh"], maximum: ["折叠栏勾选上限", "Collapsed bar selection limit"],
    readOnly: ["额度读取自桌面客户端。本机用量按可见会话日志统计。", "Account limits come from the desktop app. Token totals cover recorded local conversations."],
    creditBalance: ["AI 点数余额", "AI credit balance"], plan: ["订阅方案", "Subscription"],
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
    ".theme { --bg:var(--card,var(--fallback-bg)); --ink:var(--foreground,var(--fallback-ink)); --gray:var(--secondary-foreground,var(--fallback-gray)); --quiet:var(--muted-foreground,var(--gray)); --surface:var(--muted,color-mix(in srgb,var(--ink) 4%,transparent)); --hover:var(--secondary,color-mix(in srgb,var(--ink) 8%,transparent)); --edge:var(--card-border,var(--border,color-mix(in srgb,var(--ink) 12%,transparent))); }",
    ".theme { --regular:var(--font-weight-normal,400); --medium:var(--font-weight-medium,500); --semibold:var(--font-weight-semibold,600); --ok:color-mix(in srgb,var(--success,#58983f) 75%,var(--ink)); --caution:color-mix(in srgb,var(--warning,#ac830b) 75%,var(--ink)); }",
    ".theme { color:var(--ink); font-family:var(--font-sans,inherit); font-size:13px; font-weight:var(--regular); line-height:1.45; font-variant-numeric:tabular-nums; min-width:0; max-width:100%; }",
    "button,select,input { font:inherit; color:inherit; }",
    "button,select { background:var(--surface); border:1px solid var(--edge); border-radius:var(--radius-lg,8px); cursor:pointer; }",
    "button:hover,select:hover { background:var(--hover); }",
    "button:focus-visible,input:focus-visible,select:focus-visible,summary:focus-visible,a:focus-visible { outline:2px solid var(--gray); outline-offset:2px; }",
    ".trigger { --trigger-text:color-mix(in srgb,var(--quiet) 85%,var(--gray)); display:flex; align-items:center; justify-content:flex-start; min-height:28px; max-width:100%; gap:5px; padding:2px 7px; color:var(--trigger-text); font-size:12px; line-height:16px; text-align:start; border-radius:9999px; border-color:transparent; background:transparent; }",
    '.trigger[data-text-tone="lighter"] { color:color-mix(in srgb,var(--trigger-text) 92%,var(--background,var(--bg))); }',
    '.trigger[data-text-tone="darker"] { color:color-mix(in srgb,var(--trigger-text) 58%,var(--ink)); }',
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
    ".panel { position:fixed; inset:auto; margin:0; width:min(552px,calc(100vw - 16px)); max-height:calc(100vh - 16px); z-index:2147483647; padding:0; background:var(--bg); color:var(--ink); border:1px solid var(--edge); border-radius:var(--card-radius,12px); box-shadow:var(--shadow-lg,0 10px 28px rgb(0 0 0 / .15)); overflow:auto; overscroll-behavior:contain; text-align:start; }",
    "header { position:sticky; z-index:1; top:0; background:var(--bg); padding:9px 12px 7px; border-bottom:1px solid var(--edge); }",
    ".line,.tabs,.row,.section-head,.history-controls { display:flex; align-items:center; gap:7px; }",
    ".line,.row,.section-head { justify-content:space-between; }",
    ".title { font-size:14px; font-weight:var(--semibold); }",
    ".close { height:27px; min-width:27px; font-size:17px; line-height:1; padding:0 5px 2px; }",
    ".tabs { gap:4px; margin-top:5px; }",
    ".tab,.range { min-height:27px; padding:2px 8px; border-color:transparent; color:var(--gray); background:transparent; }",
    ".tab[aria-pressed=true],.range[aria-pressed=true] { color:var(--gray); background:var(--hover); font-weight:var(--semibold); }",
    ".body { padding:10px 12px 11px; }",
    ".columns { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:9px; align-items:start; }",
    ".stack { display:grid; gap:9px; }",
    ".section { padding:8px 9px; border:1px solid var(--edge); border-radius:var(--radius-lg,8px); background:var(--surface); min-width:0; }",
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
    ".activity-text { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:8; overflow:hidden; overflow-wrap:anywhere; font-size:12px; margin:6px 0; }",
    ".activity-footer { flex-wrap:wrap; margin-top:4px; }",
    ".activity-footer a { color:var(--gray); text-underline-offset:2px; }",
    ".row:has(.time-values) .option { flex:none; }",
    ".time-values { display:flex; justify-content:flex-end; flex-wrap:wrap; align-items:baseline; gap:1px 5px; min-width:0; }",
    ".timestamp { color:var(--quiet); font-size:10.5px; font-weight:var(--regular); }",
    ".track { width:100%; height:3px; border-radius:5px; background:var(--hover); overflow:hidden; margin-bottom:4px; }",
    ".track span { display:block; height:100%; background:var(--gray); }",
    ".caption { margin:8px 0 1px; }",
    ".config { display:grid; gap:6px; } .config .line { min-height:29px; }",
    "select { min-height:27px; padding:2px 4px; max-width:100%; }",
    ".history-controls { flex-wrap:wrap; margin-bottom:6px; }",
    ".chart { width:100%; aspect-ratio:520/146; min-height:90px; display:block; }",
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
  const ring = element("span", "ring");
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
  panel.append(header, body);
  theme.append(trigger, panel);
  shadow.append(style, theme);

  let snapshot = {};
  let settings = loadSettings();
  let opened = false;
  let activeTab = "overview";
  let rangeDays = 7;
  let chartBucket = null;
  let mountPosition = null;
  let lastSummary = null;
  let lastBody = null;

  function normalizeSettings(raw) {
    const value = raw || {};
    return {
      language: value.language === "en" ? "en" : "zh",
      minimal: value.minimal === true,
      countdown: value.countdown === true,
      refreshSeconds: value.refreshSeconds === 30 ? 30 : 60,
      textTone: textTones.includes(value.textTone) ? value.textTone : defaults.textTone,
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

  function t(id) {
    return labels[id]?.[settings.language === "en" ? 1 : 0] || id;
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

  function percent(value) {
    return finite(value) ? value.toLocaleString(locale(), {maximumFractionDigits: 1}) + "%" : "--";
  }

  function duration(value) {
    if (!finite(value)) return "--";
    const total = Math.max(0, Math.floor(value / 1000));
    const days = Math.floor(total / 86400);
    const time = [Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60]
      .map(n => String(n).padStart(2, "0")).join(":");
    return (days ? days + (settings.language === "zh" ? " 天 " : "d ") : "") + time;
  }

  function time(value, withDate = true) {
    if (!finite(value) || value <= 0 || !finite(new Date(value).getTime())) return "--";
    return new Intl.DateTimeFormat(locale(), {
      ...(withDate ? {month: "2-digit", day: "2-digit"} : {}),
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).format(value);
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

  function groupName(group) {
    const ids = group.buckets.map(bucket => bucket.id);
    if (ids.some(id => /argon/i.test(id))) return t("argon");
    if (ids.some(id => /^gemini-(weekly|5h)$/i.test(id))) return t("gemini");
    if (ids.some(id => /^3p-(weekly|5h)$/i.test(id))) return t("thirdParty");
    return group.name || group.id;
  }

  function bucketName(bucket) {
    if (bucket.windowHours === 5) return t("fiveRemaining");
    if (bucket.windowHours === 168) return t("weekRemaining");
    return bucket.name || bucket.id;
  }

  function metric(id, value, fullValue) {
    return {id, label: t(id), value, fullValue};
  }

  function sessionMetrics() {
    const session = snapshot.session || {};
    const approximation = session.executionEstimated ? "≈ " : "";
    return [
      metric("totalTokens", tokens(session.totalTokens), session.totalTokens),
      metric("lastTokens", tokens(session.lastTokens), session.lastTokens),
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
    return ["today", "week", "all"].map(id => metric(id, tokens(totals[id]), totals[id]));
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
      shortLabel: groupName(group) + " " + bucketName(bucket),
      value: percent(finite(bucket.remaining) ? bucket.remaining * 100 : null),
    };
  }

  function bucketResetMetric(group, bucket) {
    return {
      id: "reset:" + bucket.id,
      label: t("resetEta"),
      shortLabel: groupName(group) + " " + bucketName(bucket) + " · " + t("resetEta"),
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
    if (entry.shortLabel) input.setAttribute("aria-label", entry.shortLabel);
    const value = element("span", "row-value", entry.value);
    if (entry.resetAt) value.dataset.resetAt = String(entry.resetAt);
    if (finite(entry.fullValue)) value.title = entry.fullValue.toLocaleString(locale());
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

  function renderSummary() {
    const metrics = new Map(catalog().map(entry => [entry.id, entry]));
    const items = settings.selected.map(id => metrics.get(id)).filter(Boolean).slice(0, settings.minimal ? 14 : 8);
    const failed = snapshot.quota?.stale === true && items.some(item => /Remaining$|^(bucket:|reset)/.test(item.id));
    const warning = failed ? t(snapshot.quota.readAt ? "stale" : "unavailable") : null;
    const signature = JSON.stringify([settings.language, settings.minimal, warning, items]);
    if (signature === lastSummary) return;
    lastSummary = signature;
    summary.replaceChildren(...items.map(item => {
      const cell = element("span", "item");
      if (!settings.minimal) cell.append(element("span", "", item.shortLabel || item.label));
      const value = element("strong", "", item.value);
      if (item.resetAt) value.dataset.resetAt = String(item.resetAt);
      cell.append(value);
      cell.title = (item.shortLabel || item.label) + " · " +
        (finite(item.fullValue) ? item.fullValue.toLocaleString(locale()) : item.value);
      return cell;
    }));
    if (!items.length) summary.append(element("span", "", t("noMetrics")));
    if (warning) {
      const label = element("span", "warning", "!");
      label.setAttribute("aria-label", warning);
      label.title = warning;
      summary.append(label);
    }
    trigger.title = t("monitor") + (warning ? " · " + warning : "");
    trigger.setAttribute("aria-label", t("monitor") + (items.length ? " · " +
      items.map(item => (item.shortLabel || item.label) + " " + item.value).join(" · ") : "") +
      (warning ? " · " + warning : ""));
  }

  function renderActivity() {
    const activity = snapshot.activity;
    const status = activity?.status === "stale" ? "activityStale"
      : activity?.status === "unavailable" ? "activityUnavailable" : "syncing";
    const card = section(t("accountActivity"),
      activity?.status === "ready" ? null : element("span", "state", t(status)));
    card.append(element("p", "subhead", "Varun Mohan · @_mohansolo"));

    const post = /^\d{10,22}$/.test(activity?.post?.id) ? activity.post : null;
    const footer = element("div", "line muted activity-footer");
    const link = element("a", "", t(post ? "originalPost" : "viewProfile"));
    link.href = "https://x.com/_mohansolo" + (post ? "/status/" + post.id : "");
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.dataset.activityLink = "";
    if (post) {
      const translated = settings.language === "zh" && post.textZh;
      card.append(element("p", "activity-text", translated || post.text));
      const stamp = element("time", "", time(post.postedAt));
      stamp.dateTime = new Date(post.postedAt).toISOString();
      const meta = element("span");
      meta.append(stamp);
      if (translated) meta.append(" · " + t("machineTranslation"));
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
    if (!snapshot.session) sessionCard.append(element("p", "muted", t("noSession")));
    if (snapshot.session?.partial) sessionCard.append(element("p", "muted", t("partial")));
    sessionCard.append(...sessionMetrics().map(entry => row(entry)));
    const localCard = section(t("local"));
    localCard.append(...localMetrics().map(entry => row(entry)));
    stack.append(sessionCard, localCard, renderActivity());

    const state = snapshot.quota?.readAt ? (snapshot.quota.stale ? "stale" : "synced") :
      (snapshot.quota?.stale || snapshot.quota?.error ? "unavailable" : "syncing");
    const status = element("span", "state " + state, t(state));
    status.setAttribute("role", "status");
    const quotaCard = section(t("quotas"), status);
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
    columns.append(stack, quotaCard);
    const help = element("p", "caption", t("selected"));
    help.setAttribute("role", "status");
    help.dataset.selectionHelp = "";
    body.append(columns, help);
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
    );
    card.append(controls);
    body.append(card, element("p", "caption", t("readOnly")));
  }


  function rangeStart() {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - rangeDays + 1);
    return +start;
  }

  function historyTokens(records, start) {
    const summed = new Map();
    for (const record of records) {
      if (!finite(record.time) || record.time < start || !finite(record.total)) continue;
      const bucket = new Date(record.time);
      if (rangeDays === 1) bucket.setMinutes(0, 0, 0);
      else bucket.setHours(0, 0, 0, 0);
      summed.set(+bucket, (summed.get(+bucket) || 0) + record.total);
    }
    return [...summed].sort((a, b) => a[0] - b[0]);
  }

  function drawChart(canvas, points, start, trend) {
    const context = canvas.getContext("2d");
    if (!context) return;
    const colors = getComputedStyle(theme);
    const W = 520, H = 146;
    const xMin = 48, xMax = W - 6, yMin = 12, yMax = H - 22;
    const end = Date.now();
    const high = trend ? 1 : Math.max(1, ...points.map(point => point[1]));
    const getX = n => xMin + (xMax - xMin) * (n - start) / Math.max(1, end - start);
    const getY = n => yMax - (yMax - yMin) * n / high;
    const color = name => colors.getPropertyValue(name).trim();
    context.font = `${colors.fontWeight} 12px ${colors.fontFamily}`;
    context.lineWidth = 1;
    for (const top of [0, .5, 1]) {
      const y = getY(high * top);
      context.strokeStyle = color("--edge");
      context.beginPath();
      context.moveTo(xMin, y);
      context.lineTo(xMax, y);
      context.stroke();
      context.fillStyle = color("--quiet");
      context.textAlign = "right";
      context.fillText(trend ? percent(100 * top) : tokens(high * top), xMin - 6, y + 4);
    }
    context.fillStyle = color("--quiet");
    context.textAlign = "left";
    context.fillText(time(start, rangeDays !== 1), xMin, H - 4);
    context.textAlign = "right";
    context.fillText(time(end, rangeDays !== 1), xMax, H - 4);
    if (trend) {
      context.strokeStyle = color("--gray");
      context.fillStyle = context.strokeStyle;
      context.lineWidth = 2;
      context.beginPath();
      let previous = null;
      for (const point of points) {
        const x = getX(point[0]), y = getY(point[1]);
        if (previous === null || point[0] - previous > 10 * 60 * 1000) context.moveTo(x, y);
        else context.lineTo(x, y);
        previous = point[0];
      }
      context.stroke();
      for (const point of points) {
        context.beginPath();
        context.arc(getX(point[0]), getY(point[1]), 1.7, 0, 2 * Math.PI);
        context.fill();
      }
      return;
    }
    context.fillStyle = color("--gray");
    const width = Math.max(3, Math.min(22, (xMax - xMin) / (rangeDays === 1 ? 25 : rangeDays + 1) - 4));
    for (const point of points) {
      const x = Math.min(xMax - width, getX(point[0]));
      const y = getY(point[1]);
      context.fillRect(x, y, width, yMax - y);
    }
  }

  function chart(card, points, start, trend) {
    if (!points.length) {
      card.append(element("p", "muted", t("noHistory")));
      return;
    }
    const canvas = element("canvas", "chart");
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", t(trend ? "remaining" : "tokens"));
    canvas.width = 520;
    canvas.height = 146;
    card.append(canvas);

    const detail = element("details");
    detail.dataset.detail = trend ? "quota" : "token";
    const wrap = element("div", "data-scroll");
    const table = element("table");
    const head = element("thead");
    const names = element("tr");
    names.append(element("th", "", t("time")), element("th", "", t("value")));
    head.append(names);
    const rows = element("tbody");
    const visible = trend ? points.slice(-120) : points;
    for (const [at, value] of visible.slice().reverse()) {
      const row = element("tr");
      row.append(element("td", "", time(at)), element("td", "", trend ? percent(100 * value) : value.toLocaleString(locale())));
      rows.append(row);
    }
    table.append(head, rows);
    wrap.append(table);
    detail.append(element("summary", "", t("data")), wrap);
    card.append(detail);
    requestAnimationFrame(() => {
      if (canvas.isConnected) drawChart(canvas, points, start, trend);
    });
  }

  function renderHistory() {
    const layout = element("div", "stack");
    const period = element("div", "history-controls");
    period.setAttribute("role", "group");
    period.setAttribute("aria-label", t("period"));
    for (const [days, label] of [[1, "dayRange"], [7, "weekRange"], [30, "monthRange"]]) {
      const button = element("button", "range", t(label));
      button.type = "button";
      button.dataset.range = String(days);
      button.setAttribute("aria-pressed", String(days === rangeDays));
      period.append(button);
    }
    const start = rangeStart();
    const tokenCard = section(t("tokens"));
    chart(tokenCard, historyTokens(snapshot.history || [], start), start, false);
    const quotaCard = section(t("remaining"));

    const buckets = new Map();
    for (const group of groups()) {
      for (const bucket of group.buckets) buckets.set(bucket.id, groupName(group) + " · " + bucketName(bucket));
    }
    for (const point of snapshot.quotaHistory || []) {
      for (const id of Object.keys(point.buckets || {})) {
        if (!buckets.has(id)) buckets.set(id, id);
      }
    }
    if (!buckets.has(chartBucket)) {
      chartBucket = activeGroup()?.buckets.find(bucket => bucket.windowHours === 168)?.id || buckets.keys().next().value;
    }
    if (buckets.size) {
      const controls = element("div", "history-controls");
      const select = configSelect("chartBucket", buckets, chartBucket);
      select.setAttribute("aria-label", t("quotaWindow"));
      controls.append(select);
      quotaCard.append(controls);
    }
    const points = (snapshot.quotaHistory || []).filter(point => finite(point.time) &&
      point.time >= start && finite(point.buckets?.[chartBucket]))
      .map(point => [point.time, point.buckets[chartBucket]]).sort((a, b) => a[0] - b[0]);
    chart(quotaCard, points, start, true);
    layout.append(period, tokenCard, quotaCard);
    body.append(layout);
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
    ring.hidden = !settings.countdown;
    const interval = settings.refreshSeconds * 1000;
    const until = snapshot.quota?.nextAt || (snapshot.quota?.readAt ? snapshot.quota.readAt + interval : null);
    if (finite(until)) {
      const remaining = Math.max(0, until - Date.now());
      const angle = Math.max(0, Math.min(360, 360 * (1 - remaining / interval)));
      ring.style.setProperty("--angle", angle + "deg");
      ring.title = t("refreshedIn") + " " + Math.ceil(remaining / 1000) + " " + t("seconds");
    } else {
      ring.style.setProperty("--angle", "0deg");
      ring.title = t("syncing");
    }
    for (const value of shadow.querySelectorAll("[data-reset-at]")) {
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
    const placeAbove = above >= Math.min(panel.scrollHeight, 375) || above > below;
    panel.style.maxHeight = Math.max(60, placeAbove ? above : below) + "px";
    const width = panel.offsetWidth;
    const alignedLeft = host.hasAttribute("data-inline") ? anchor.left : anchor.right - width;
    panel.style.left = Math.max(clear, Math.min(alignedLeft, innerWidth - width - clear)) + "px";
    panel.style.top = Math.max(clear, placeAbove ? anchor.top - panel.offsetHeight - clear : anchor.bottom + clear) + "px";
  }

  function render(force = false) {
    if (!host.isConnected) return;
    syncTheme();
    trigger.dataset.textTone = settings.textTone;
    renderSummary();
    trigger.setAttribute("aria-expanded", String(opened));
    if (!opened) {
      tick();
      return;
    }
    title.textContent = t("monitor");
    close.setAttribute("aria-label", t("close"));
    for (const tab of tabButtons) {
      tab.textContent = t(tab.dataset.tab);
      tab.setAttribute("aria-pressed", String(tab.dataset.tab === activeTab));
    }

    const keyData = activeTab === "overview" ? [snapshot.quota, snapshot.session, snapshot.model, snapshot.activePool, snapshot.totals, snapshot.activity]
      : activeTab === "history" ? [snapshot.history, snapshot.quotaHistory, groups().map(group => [group.id, group.buckets.map(bucket => bucket.id)])]
      : null;
    const signature = JSON.stringify([activeTab, settings, rangeDays, chartBucket, theme.hasAttribute("data-dark"), keyData]);
    if (force || signature !== lastBody) {
      const focus = shadow.activeElement;
      const focusField = ["metric", "setting", "range", "activity-link"].find(name =>
        focus?.hasAttribute("data-" + name));
      const focusValue = focusField ? focus.getAttribute("data-" + focusField) : null;
      const details = new Set([...body.querySelectorAll("details[open]")].map(item => item.dataset.detail));
      const scrolled = panel.scrollTop;
      body.replaceChildren();
      if (activeTab === "overview") renderOverview();
      else if (activeTab === "history") renderHistory();
      else renderSettings();
      for (const item of body.querySelectorAll("details")) item.open = details.has(item.dataset.detail);
      if (focusField) {
        [...body.querySelectorAll("[data-" + focusField + "]")]
          .find(item => item.getAttribute("data-" + focusField) === focusValue)?.focus({preventScroll:true});
      }
      panel.scrollTop = scrolled;
      lastBody = signature;
    }
    tick();
    placePanel();
  }

  function setOpen(value, restoreFocus = false) {
    if (value === opened) return;
    opened = value;
    if (opened) {
      panel.hidden = false;
      if (popover) panel.showPopover();
      render(true);
    } else {
      if (popover && panel.matches(":popover-open")) panel.hidePopover();
      panel.hidden = true;
      trigger.setAttribute("aria-expanded", "false");
      if (restoreFocus) trigger.focus({preventScroll:true});
    }
  }

  trigger.addEventListener("click", () => setOpen(!opened));
  close.addEventListener("click", () => setOpen(false, true));
  tabs.addEventListener("click", event => {
    const id = event.target.closest("[data-tab]")?.dataset.tab;
    if (!id) return;
    activeTab = id;
    panel.scrollTop = 0;
    render(true);
  });
  body.addEventListener("click", event => {
    const value = event.target.closest("[data-range]")?.dataset.range;
    if (!value) return;
    rangeDays = Number(value);
    render(true);
  });
  body.addEventListener("change", event => {
    const input = event.target;
    if (input.dataset.metric) {
      const id = input.dataset.metric;
      const limit = settings.minimal ? 14 : 8;
      if (input.checked && settings.selected.length >= limit) {
        input.checked = false;
        body.querySelector("[data-selection-help]").textContent = t("maximum") + " · " + limit;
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
  const timer = setInterval(tick, 1000);

  window[key] = {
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
    update(value) {
      snapshot = value && typeof value === "object" ? value : {};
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
      resize.disconnect();
      listeners.abort();
      clearInterval(timer);
      delete window[key];
    },
  };
})();
