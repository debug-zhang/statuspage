/* StatusPage frontend — no build step, no external dependencies. */
(function () {
  'use strict';

  var POLL_MS = 60000;
  var FETCH_TIMEOUT_MS = 12000;
  var THEME_KEY = 'statuspage.theme';
  var DEFAULT_TITLE = 'StatusPage · 服务商状态聚合看板';
  /* 历史数据由采集器按 UTC+8 切日，日期过滤必须使用同一时区。 */
  var DAY_TZ_OFFSET_MS = 8 * 3600 * 1000;
  var WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  var STATUS = {
    operational: { label: '运行正常', short: '正常', rank: 0 },
    degraded: { label: '性能降级', short: '降级', rank: 4 },
    partial_outage: { label: '部分中断', short: '部分中断', rank: 5 },
    major_outage: { label: '大面积中断', short: '大面积中断', rank: 6 },
    maintenance: { label: '维护中', short: '维护', rank: 3 },
    blocked: { label: '采集受阻', short: '采集受阻', rank: 2 },
    unknown: { label: '数据未知', short: '未知', rank: 1 }
  };
  var STATUS_KEYS = Object.keys(STATUS);
  var ABNORMAL_STATUSES = ['degraded', 'partial_outage', 'major_outage'];
  var IMPACT = {
    none: '无影响',
    minor: '轻微',
    major: '重大',
    critical: '严重',
    maintenance: '维护'
  };
  var INCIDENT_STATUS = {
    investigating: '调查中',
    identified: '已定位',
    monitoring: '监控中',
    resolved: '已解决',
    scheduled: '已计划',
    in_progress: '进行中',
    completed: '已完成'
  };
  var ACTIVE_INCIDENT_STATUSES = ['investigating', 'identified', 'monitoring', 'in_progress'];
  var COLLECT_STATE = {
    ok: '采集正常',
    stale: '沿用上次可信值',
    blocked: '采集受阻',
    unknown: '采集状态未知'
  };
  var COVERAGE = {
    full: '完整覆盖',
    partial: '部分覆盖',
    none: '无观测',
    unavailable: '覆盖数据不可用'
  };
  var CATEGORY_FALLBACK = {
    cloud: '云平台',
    ai: 'AI 服务',
    devtool: '开发工具',
    network: '网络与 CDN',
    communication: '通信与协作',
    other: '其他'
  };

  var ICON = {
    search: '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="7" cy="7" r="4.35" stroke="currentColor" stroke-width="1.4"/><path d="m10.3 10.3 3.5 3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    close: '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
    arrowLeft: '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M13 8H3m0 0 4-4M3 8l4 4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    external: '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M6.5 3.5h-3v9h9v-3M9 3h4v4M13 3 7.2 8.8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    clock: '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="5.9" stroke="currentColor" stroke-width="1.3"/><path d="M8 4.4V8l2.4 1.6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
    location: '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 14s4.3-3.8 4.3-7A4.3 4.3 0 0 0 3.7 7c0 3.2 4.3 7 4.3 7Z" stroke="currentColor" stroke-width="1.2"/><circle cx="8" cy="7" r="1.4" stroke="currentColor" stroke-width="1.2"/></svg>',
    warning: '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2.2 14 13.2H2Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M8 6.1v3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="8" cy="11.2" r=".85" fill="currentColor"/></svg>',
    info: '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="5.9" stroke="currentColor" stroke-width="1.3"/><path d="M8 7.2v3.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="8" cy="4.9" r=".8" fill="currentColor"/></svg>',
    refresh: '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M13.2 7.2A5.3 5.3 0 0 0 3.7 5.1M2.8 8.8a5.3 5.3 0 0 0 9.5 2.1" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M13.3 3.2v4.1H9.2M2.7 12.8V8.7h4.1" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };

  var state = {
    index: null,
    snapshot: null,
    history: null,
    incidents: null,
    snapshotById: new Map(),
    incidentsByPlatform: new Map(),
    categoryMap: new Map(),
    searchIndex: new Map(),
    revision: '',
    loading: true,
    loadingPromise: null,
    fatalError: null,
    warnings: [],
    lastPollError: null,
    pollState: 'live',
    pollTimer: null,
    polling: false,
    query: '',
    category: 'all',
    statusFilter: 'all',
    route: { name: 'overview' },
    returnFocusId: null,
    dayDialog: null,
    dayDialogKey: '',
    dayDialogOrigin: null,
    eventsBound: false
  };

  var main;
  var tooltipEl;
  var toastEl;
  var toastTimer = null;

  /* ------------------------------------------------------------------ */
  /* Utilities                                                          */
  /* ------------------------------------------------------------------ */

  function $(selector, root) {
    return (root || document).querySelector(selector);
  }

  function $all(selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  }

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  function toDate(value) {
    if (!value) return null;
    var date = new Date(value);
    return isNaN(date.getTime()) ? null : date;
  }

  function formatDateTime(value) {
    var date = toDate(value);
    if (!date) return '—';
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate()) +
      ' ' + pad2(date.getHours()) + ':' + pad2(date.getMinutes()) + ':' + pad2(date.getSeconds());
  }

  function formatShortDateTime(value) {
    var date = toDate(value);
    if (!date) return '—';
    return pad2(date.getMonth() + 1) + '-' + pad2(date.getDate()) + ' ' + pad2(date.getHours()) + ':' + pad2(date.getMinutes());
  }

  function formatMonthDay(value) {
    return /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? String(value).slice(5) : '';
  }

  function formatDayLabel(dateKey) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateKey || ''))) return String(dateKey || '');
    var date = new Date(dateKey + 'T12:00:00');
    if (isNaN(date.getTime())) return dateKey;
    return dateKey + ' ' + WEEKDAYS[date.getDay()];
  }

  function formatRelative(value) {
    var date = toDate(value);
    if (!date) return '—';
    var diff = Date.now() - date.getTime();
    if (diff < 45000) return '刚刚';
    if (diff < 3600000) return Math.max(1, Math.round(diff / 60000)) + ' 分钟前';
    if (diff < 86400000) return Math.round(diff / 3600000) + ' 小时前';
    if (diff < 7 * 86400000) return Math.round(diff / 86400000) + ' 天前';
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }

  function shortRevision(value) {
    var rev = String(value || '');
    if (!rev) return '—';
    return rev.length > 23 ? rev.slice(0, 13) + '…' + rev.slice(-6) : rev;
  }

  function dateKeyFromIso(value) {
    var date = toDate(value);
    if (!date) return '';
    return new Date(date.getTime() + DAY_TZ_OFFSET_MS).toISOString().slice(0, 10);
  }

  function isValidStatus(value) {
    return STATUS_KEYS.indexOf(value) !== -1;
  }

  function normalizeStatus(value) {
    return isValidStatus(value) ? value : 'unknown';
  }

  function normalizeCollectState(value) {
    return ['ok', 'stale', 'blocked'].indexOf(value) !== -1 ? value : 'unknown';
  }

  function normalizeText(value) {
    return String(value == null ? '' : value).toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function toNumber(value, fallback) {
    var num = Number(value);
    return Number.isFinite(num) && num >= 0 ? num : (fallback || 0);
  }

  function isIsoDate(value) {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
  }

  function safeHttpUrl(value) {
    var raw = String(value == null ? '' : value).trim();
    return /^https?:\/\/[^\s]+$/i.test(raw) ? raw : null;
  }

  function relativeSitePath(value) {
    var raw = String(value == null ? '' : value).trim();
    if (!raw) return null;
    if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.indexOf('//') === 0) return null;
    raw = raw.replace(/^\.\//, '');
    raw = raw.replace(/^\/+/, '');
    if (!raw || raw.split('/').indexOf('..') !== -1) return null;
    return raw;
  }

  function dataPath(value) {
    var raw = relativeSitePath(value);
    if (!raw) return null;
    return raw.indexOf('data/') === 0 ? raw : 'data/' + raw;
  }

  function categoryName(categoryId) {
    return state.categoryMap.get(categoryId) || CATEGORY_FALLBACK[categoryId] || '其他';
  }

  function statusMeta(value) {
    return STATUS[normalizeStatus(value)];
  }

  function statusLabelFor(value) {
    return statusMeta(value).label;
  }

  function incidentStatusLabel(value) {
    return INCIDENT_STATUS[value] || '状态未知';
  }

  function impactLabel(value) {
    return IMPACT[value] || '影响未知';
  }

  function isActiveIncident(incident) {
    return ACTIVE_INCIDENT_STATUSES.indexOf(incident.status) !== -1;
  }

  function cssHidden(value) {
    return value ? ' hidden' : '';
  }

  function compareByName(a, b) {
    return String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN', { numeric: true, sensitivity: 'base' });
  }

  function platformStatusClass(platform) {
    if (platform.status === 'blocked' || platform.collectState === 'blocked') return 'blocked';
    return normalizeStatus(platform.status);
  }

  function platformRank(platform) {
    var rank = statusMeta(platform.status).rank;
    if (platform.collectState === 'blocked') rank = Math.max(rank, 2.2);
    if (platform.collectState === 'stale') rank += 0.35;
    if (platform.collectState === 'unknown') rank += 0.1;
    return rank;
  }

  function sortPlatforms(platforms) {
    return platforms.slice().sort(function (a, b) {
      var diff = platformRank(b) - platformRank(a);
      if (diff !== 0) return diff;
      var aCat = categoryName(a.category);
      var bCat = categoryName(b.category);
      var catDiff = String(aCat).localeCompare(String(bCat), 'zh-Hans-CN');
      if (catDiff !== 0) return catDiff;
      return compareByName(a, b);
    });
  }

  function collectCounts(platforms) {
    var counts = {
      total: 0, operational: 0, degraded: 0, partial_outage: 0, major_outage: 0,
      maintenance: 0, blocked: 0, unknown: 0, abnormal: 0, stale: 0
    };
    platforms.forEach(function (platform) {
      counts.total += 1;
      var cls = platformStatusClass(platform);
      if (!Object.prototype.hasOwnProperty.call(counts, cls) || ['total', 'abnormal', 'stale'].indexOf(cls) !== -1) cls = 'unknown';
      counts[cls] += 1;
      if (platform.collectState === 'stale') counts.stale += 1;
    });
    counts.abnormal = counts.degraded + counts.partial_outage + counts.major_outage;
    return counts;
  }

  function filterPlatforms() {
    if (!state.index) return [];
    var tokens = normalizeText(state.query).split(' ').filter(Boolean);
    return state.index.platforms.filter(function (platform) {
      if (state.category !== 'all' && platform.category !== state.category) return false;
      if (!matchesStatusFilter(platform)) return false;
      if (tokens.length) {
        var haystack = state.searchIndex.get(platform.id) || '';
        if (!tokens.every(function (token) { return haystack.indexOf(token) !== -1; })) return false;
      }
      return true;
    });
  }

  function matchesStatusFilter(platform) {
    if (state.statusFilter === 'all') return true;
    if (state.statusFilter === 'abnormal') return ABNORMAL_STATUSES.indexOf(platform.status) !== -1;
    if (state.statusFilter === 'maintenance') return platform.status === 'maintenance';
    if (state.statusFilter === 'blocked') return platform.status === 'blocked' || platform.collectState === 'blocked';
    return true;
  }

  function statusFilterLabel(value) {
    if (value === 'abnormal') return '异常';
    if (value === 'maintenance') return '维护';
    if (value === 'blocked') return '采集受阻';
    return '全部';
  }

  function statusIcon(status) {
    switch (normalizeStatus(status)) {
      case 'operational':
        return '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6.2" stroke="currentColor" stroke-width="1.4"/><path d="m4.9 8.1 2.1 2.1 4.1-4.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      case 'degraded':
        return '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2.1 14.1 13.3H1.9Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M8 6.1v3.1" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="8" cy="11.2" r=".85" fill="currentColor"/></svg>';
      case 'partial_outage':
        return '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6.2" stroke="currentColor" stroke-width="1.4"/><path d="M8 1.8a6.2 6.2 0 0 0 0 12.4Z" fill="currentColor"/></svg>';
      case 'major_outage':
        return '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6.2" stroke="currentColor" stroke-width="1.4"/><path d="m5.4 5.4 5.2 5.2M10.6 5.4l-5.2 5.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
      case 'maintenance':
        return '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6.2" stroke="currentColor" stroke-width="1.4"/><path d="M8 4.3V8l2.4 1.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
      case 'blocked':
        return '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6.1" stroke="currentColor" stroke-width="1.3" stroke-dasharray="2.2 2"/><path d="m4.4 11.6 7.2-7.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
      default:
        return '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6.2" stroke="currentColor" stroke-width="1.3"/><path d="M6.2 6a1.9 1.9 0 1 1 2.6 1.8c-.5.2-.8.6-.8 1.2v.3" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><circle cx="8" cy="11.5" r=".85" fill="currentColor"/></svg>';
    }
  }

  function statusBadge(status, options) {
    var opts = options || {};
    var normalized = normalizeStatus(status);
    var label = opts.label || STATUS[normalized].label;
    var size = opts.size ? ' is-' + opts.size : '';
    return '<span class="status-badge' + size + '" data-status="' + normalized + '">' +
      statusIcon(normalized) + '<span>' + escapeHtml(label) + '</span></span>';
  }

  function chip(label, attribute, value) {
    return '<span class="chip"' + (attribute ? ' ' + attribute + '="' + escapeHtml(value) + '"' : '') + '>' + escapeHtml(label) + '</span>';
  }

  function impactChip(value) {
    var known = Object.prototype.hasOwnProperty.call(IMPACT, value);
    return '<span class="chip"' + (known ? ' data-impact="' + escapeHtml(value) + '"' : '') + '>' + escapeHtml(impactLabel(value)) + '</span>';
  }

  function incidentStatusChip(value) {
    var known = Object.prototype.hasOwnProperty.call(INCIDENT_STATUS, value);
    return '<span class="chip"' + (known ? ' data-incident-status="' + escapeHtml(value) + '"' : '') + '>' + escapeHtml(incidentStatusLabel(value)) + '</span>';
  }

  function collectBadge(mode) {
    var normalized = COLLECT_STATE[mode] ? mode : 'unknown';
    return '<span class="chip collect-chip" data-collect="' + normalized + '">' + escapeHtml(COLLECT_STATE[normalized]) + '</span>';
  }

  function statusTagMarkup(platform) {
    var out = '';
    if (platform.collectState === 'stale') {
      out += '<span class="badge-tag" title="本轮采集失败，服务状态沿用上次成功采集值">' + ICON.clock + '<span>沿用上次可信值</span></span>';
    } else if (platform.collectState === 'blocked' && platform.status !== 'blocked') {
      out += '<span class="badge-tag is-blocked" title="从未成功采集到该平台数据，不代表服务故障">' + ICON.info + '<span>采集受阻</span></span>';
    } else if (platform.collectState === 'unknown') {
      out += '<span class="badge-tag">采集状态未知</span>';
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* Errors & data loading                                              */
  /* ------------------------------------------------------------------ */

  function FetchError(message, info) {
    var error = new Error(message);
    error.name = 'FetchError';
    error.url = (info && info.url) || '';
    error.status = (info && info.status) || 0;
    error.cause = info && info.cause;
    return error;
  }

  function DataError(message) {
    var error = new Error(message);
    error.name = 'DataError';
    return error;
  }

  function describeError(error) {
    if (!error) return '未知错误';
    if (error.status === 404) return '文件不存在（HTTP 404）';
    if (error.status) return '请求失败（HTTP ' + error.status + '）';
    if (error.name === 'DataError' || error.name === 'FetchError') return error.message;
    return '加载失败';
  }

  function errorHint() {
    if (window.location.protocol === 'file:') {
      return '页面需通过 HTTP 服务打开，file:// 无法读取 JSON 数据。';
    }
    return '请确认 data/index.json 已由构建脚本注入站点，然后重试。';
  }

  async function fetchJSON(url) {
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, FETCH_TIMEOUT_MS);
    try {
      var response = await fetch(url, {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
        signal: controller.signal
      });
      if (!response.ok) throw new FetchError('HTTP ' + response.status, { url: url, status: response.status });
      var text = await response.text();
      if (!text.trim()) throw new FetchError('响应为空', { url: url });
      try {
        return JSON.parse(text);
      } catch (parseError) {
        throw new FetchError('JSON 解析失败', { url: url, cause: parseError });
      }
    } catch (error) {
      if (error && error.name === 'FetchError') throw error;
      if (error && error.name === 'AbortError') throw new FetchError('请求超时', { url: url, cause: error });
      throw new FetchError('网络请求失败', { url: url, cause: error });
    } finally {
      clearTimeout(timer);
    }
  }

  function normalizeIndexPayload(raw) {
    if (!isObject(raw)) throw new DataError('data/index.json 根节点不是 JSON 对象');
    if (!Array.isArray(raw.platforms)) throw new DataError('data/index.json 缺少 platforms 数组');

    var seen = Object.create(null);
    var platforms = [];
    var invalidPlatforms = 0;
    raw.platforms.forEach(function (item) {
      if (!isObject(item)) { invalidPlatforms += 1; return; }
      var platform = normalizeSummaryPlatform(item);
      if (!platform || seen[platform.id]) { invalidPlatforms += 1; return; }
      seen[platform.id] = true;
      platforms.push(platform);
    });

    var categories = [];
    if (Array.isArray(raw.categories)) {
      raw.categories.forEach(function (item) {
        if (!isObject(item)) return;
        var id = String(item.id || '').trim();
        if (!id) return;
        categories.push({ id: id, name: String(item.name || id).trim() || id });
      });
    }

    return {
      schema: raw.schema,
      revision: typeof raw.revision === 'string' ? raw.revision : '',
      generatedAt: typeof raw.generated_at === 'string' ? raw.generated_at : '',
      nextExpectedAt: typeof raw.next_expected_at === 'string' ? raw.next_expected_at : '',
      snapshotPath: typeof raw.snapshot === 'string' ? raw.snapshot : '',
      historyPath: typeof raw.history === 'string' ? raw.history : 'history.json',
      incidentsPath: typeof raw.incidents === 'string' ? raw.incidents : 'incidents.json',
      feeds: isObject(raw.feeds) ? raw.feeds : {},
      site: isObject(raw.site) ? raw.site : {},
      categories: categories,
      platforms: platforms,
      invalidPlatforms: invalidPlatforms
    };
  }

  function normalizeSummaryPlatform(item) {
    var id = String(item.id || '').trim();
    if (!id) return null;
    var status = normalizeStatus(item.status);
    var statusLabel = typeof item.status_label === 'string' && item.status_label.trim()
      ? item.status_label.trim()
      : STATUS[status].label;
    return {
      id: id,
      name: String(item.name || id).trim() || id,
      category: String(item.category || 'other').trim() || 'other',
      officialUrl: safeHttpUrl(item.official_url),
      status: status,
      statusLabel: statusLabel,
      collectState: normalizeCollectState(item.collect_state),
      updatedAt: typeof item.updated_at === 'string' ? item.updated_at : '',
      summaryText: typeof item.summary_text === 'string' ? item.summary_text : '',
      regionsNote: typeof item.regions_note === 'string' ? item.regions_note : ''
    };
  }

  function normalizeSnapshotPayload(raw) {
    if (!isObject(raw) || !Array.isArray(raw.platforms)) throw new DataError('完整快照缺少 platforms 数组');
    var byId = new Map();
    raw.platforms.forEach(function (item) {
      if (!isObject(item)) return;
      var id = String(item.id || '').trim();
      if (!id || byId.has(id)) return;
      var components = [];
      if (Array.isArray(item.components)) {
        item.components.forEach(function (component, index) {
          if (!isObject(component)) return;
          components.push({
            name: String(component.name || ('组件 ' + (index + 1))).trim() || ('组件 ' + (index + 1)),
            status: normalizeStatus(component.status),
            group: String(component.group || '其他组件').trim() || '其他组件'
          });
        });
      }
      var activeIncidents = [];
      if (Array.isArray(item.active_incidents)) {
        item.active_incidents.forEach(function (incident) {
          if (!isObject(incident)) return;
          activeIncidents.push(normalizeIncident(incident, id, item.name));
        });
      }
      var collectRaw = isObject(item.collect) ? item.collect : {};
      var latencyRaw = collectRaw.latency_ms;
      var latencyNumber = latencyRaw === null || latencyRaw === undefined || latencyRaw === ''
        ? null
        : Number(latencyRaw);
      byId.set(id, {
        id: id,
        name: String(item.name || id).trim() || id,
        category: String(item.category || 'other').trim() || 'other',
        adapter: String(item.adapter || '').trim(),
        officialUrl: safeHttpUrl(item.official_url),
        status: normalizeStatus(item.status),
        indicator: String(item.indicator || '').trim(),
        description: typeof item.description === 'string' ? item.description : '',
        updatedAt: typeof item.updated_at === 'string' ? item.updated_at : '',
        collect: {
          state: normalizeCollectState(collectRaw.state),
          lastSuccessAt: typeof collectRaw.last_success_at === 'string' ? collectRaw.last_success_at : '',
          error: typeof collectRaw.error === 'string' ? collectRaw.error : '',
          latencyMs: Number.isFinite(latencyNumber) ? latencyNumber : null
        },
        components: components,
        activeIncidents: activeIncidents,
        regionsNote: typeof item.regions_note === 'string' ? item.regions_note : ''
      });
    });
    return {
      schema: raw.schema,
      revision: typeof raw.revision === 'string' ? raw.revision : '',
      generatedAt: typeof raw.generated_at === 'string' ? raw.generated_at : '',
      byId: byId
    };
  }

  function normalizeIncident(raw, platformId, platformName) {
    var updates = [];
    if (Array.isArray(raw.updates)) {
      raw.updates.forEach(function (update) {
        if (!isObject(update)) return;
        var at = typeof update.at === 'string' ? update.at : '';
        var body = typeof update.body === 'string' ? update.body : '';
        if (!at && !body) return;
        updates.push({
          at: at,
          status: String(update.status || ''),
          body: body
        });
      });
      updates.sort(function (a, b) {
        return (toDate(a.at) ? toDate(a.at).getTime() : 0) - (toDate(b.at) ? toDate(b.at).getTime() : 0);
      });
    }
    return {
      id: String(raw.id || ''),
      platform: String(raw.platform || platformId || ''),
      platformName: String(raw.platform_name || platformName || ''),
      title: String(raw.title || '未命名事件').trim() || '未命名事件',
      impact: String(raw.impact || ''),
      status: String(raw.status || ''),
      startedAt: typeof raw.started_at === 'string' ? raw.started_at : '',
      updatedAt: typeof raw.updated_at === 'string' ? raw.updated_at : '',
      resolvedAt: typeof raw.resolved_at === 'string' ? raw.resolved_at : '',
      url: safeHttpUrl(raw.url),
      updates: updates
    };
  }

  function normalizeIncidentsPayload(raw) {
    if (!isObject(raw) || !Array.isArray(raw.incidents)) throw new DataError('事件账本缺少 incidents 数组');
    var list = [];
    raw.incidents.forEach(function (item) {
      if (!isObject(item)) return;
      var incident = normalizeIncident(item);
      if (!incident.platform) return;
      list.push(incident);
    });
    list.sort(function (a, b) {
      var av = toDate(a.startedAt) ? toDate(a.startedAt).getTime() : 0;
      var bv = toDate(b.startedAt) ? toDate(b.startedAt).getTime() : 0;
      return bv - av;
    });
    return {
      schema: raw.schema,
      generatedAt: typeof raw.generated_at === 'string' ? raw.generated_at : '',
      list: list
    };
  }

  function normalizeHistoryPayload(raw) {
    if (!isObject(raw) || !isObject(raw.platforms)) throw new DataError('历史数据缺少 platforms 对象');
    var days = [];
    if (Array.isArray(raw.days)) {
      raw.days.forEach(function (item) {
        if (isIsoDate(item)) days.push(item);
      });
    }
    if (!days.length) {
      var seenDays = Object.create(null);
      Object.keys(raw.platforms).forEach(function (id) {
        var row = raw.platforms[id];
        if (!isObject(row) || !isObject(row.days)) return;
        Object.keys(row.days).forEach(function (day) {
          if (isIsoDate(day)) seenDays[day] = true;
        });
      });
      days = Object.keys(seenDays);
    }
    days = days.filter(function (day, index) { return days.indexOf(day) === index; }).sort();
    if (days.length > 30) days = days.slice(-30);

    var platforms = {};
    Object.keys(raw.platforms).forEach(function (id) {
      var row = raw.platforms[id];
      if (!isObject(row)) return;
      var dayMap = {};
      var sourceDays = isObject(row.days) ? row.days : {};
      days.forEach(function (day) {
        var entry = sourceDays[day];
        var coverage = 'none';
        var worst = 'unknown';
        var samples = 0;
        var incidents = 0;
        if (isObject(entry)) {
          if (entry.coverage === 'full' || entry.coverage === 'partial' || entry.coverage === 'none') {
            coverage = entry.coverage;
          } else {
            coverage = Number(entry.samples) > 0 || entry.worst ? 'partial' : 'none';
          }
          if (coverage !== 'none') {
            worst = normalizeStatus(entry.worst);
            samples = toNumber(entry.samples, 0);
            incidents = toNumber(entry.incidents, 0);
          }
        }
        dayMap[day] = {
          coverage: coverage,
          worst: coverage === 'none' ? 'unknown' : worst,
          samples: samples,
          incidents: incidents
        };
      });
      platforms[id] = {
        name: String(row.name || id),
        days: dayMap
      };
    });

    return {
      schema: raw.schema,
      generatedAt: typeof raw.generated_at === 'string' ? raw.generated_at : '',
      days: days,
      platforms: platforms
    };
  }

  async function loadInitial() {
    if (state.loadingPromise) return state.loadingPromise;
    state.loading = true;
    state.fatalError = null;
    if (!state.index) {
      renderCurrent();
    } else {
      main.setAttribute('aria-busy', 'true');
    }
    state.loadingPromise = (async function () {
      try {
        var raw = await fetchJSON('data/index.json');
        var index = normalizeIndexPayload(raw);
        await applyIndex(index, raw, true);
      } catch (error) {
        if (state.index) {
          state.warnings = ['重新加载失败：' + describeError(error) + '，当前展示的是上一次成功的数据。'];
          state.loading = false;
          state.lastPollError = error;
          setPollState('error');
          renderCurrent();
          showToast('重新加载失败，保留上一版本数据。', true);
        } else {
          state.fatalError = error;
          state.loading = false;
          renderCurrent();
        }
      } finally {
        state.loadingPromise = null;
        main.setAttribute('aria-busy', 'false');
      }
    })();
    return state.loadingPromise;
  }

  async function applyIndex(index, raw, isInitial) {
    state.index = index;
    state.revision = index.revision || index.generatedAt || '';
    state.loading = false;
    state.fatalError = null;

    var warnings = [];
    if (index.schema != null && Number(index.schema) !== 1) {
      warnings.push('index.json 的 schema 为 ' + index.schema + '，已按 v1 兼容读取');
    }
    if (index.invalidPlatforms > 0) {
      warnings.push(index.invalidPlatforms + ' 条平台记录格式不完整，已跳过');
    }

    var snapshotUrl = dataPath(index.snapshotPath);
    var historyUrl = dataPath(index.historyPath);
    var incidentsUrl = dataPath(index.incidentsPath);
    var tasks = [];

    function addTask(kind, label, url) {
      if (!url) {
        warnings.push(label + '路径缺失，暂不可用');
        return;
      }
      tasks.push({ kind: kind, label: label, url: url, promise: fetchJSON(url) });
    }

    addTask('snapshot', '完整快照', snapshotUrl);
    addTask('history', '30 天轨迹', historyUrl);
    addTask('incidents', '事件账本', incidentsUrl);

    var results = await Promise.allSettled(tasks.map(function (task) { return task.promise; }));
    results.forEach(function (result, indexPosition) {
      var task = tasks[indexPosition];
      if (result.status === 'rejected') {
        var previous = task.kind === 'snapshot' ? state.snapshot : task.kind === 'history' ? state.history : state.incidents;
        warnings.push(task.label + '加载失败：' + describeError(result.reason) +
          (previous ? '，当前展示上一版本数据' : ''));
        return;
      }
      try {
        var payload = result.value;
        if (task.kind === 'snapshot') {
          var snapshot = normalizeSnapshotPayload(payload);
          if (snapshot.schema != null && Number(snapshot.schema) !== 1) {
            warnings.push('完整快照 schema 与 v1 不一致，已按 v1 兼容读取');
          }
          if (index.revision && snapshot.revision && index.revision !== snapshot.revision) {
            warnings.push('完整快照 revision 与索引不一致，可能正在发布新版本');
          }
          state.snapshot = snapshot;
        } else if (task.kind === 'history') {
          state.history = normalizeHistoryPayload(payload);
          if (payload.schema != null && Number(payload.schema) !== 1) {
            warnings.push('历史数据 schema 与 v1 不一致，已按 v1 兼容读取');
          }
        } else {
          state.incidents = normalizeIncidentsPayload(payload);
          if (payload.schema != null && Number(payload.schema) !== 1) {
            warnings.push('事件账本 schema 与 v1 不一致，已按 v1 兼容读取');
          }
        }
      } catch (error) {
        warnings.push(task.label + '格式无效：' + describeError(error));
      }
    });

    state.warnings = warnings;
    rebuildDerivedData();
    updateChrome();
    renderCurrent({ preserveInput: true });
    if (!isInitial) {
      announce('数据已更新：' + formatDateTime(index.generatedAt));
    }
  }

  function rebuildDerivedData() {
    var categoryMap = new Map();
    if (state.index) {
      state.index.categories.forEach(function (category) {
        categoryMap.set(category.id, category.name);
      });
      state.index.platforms.forEach(function (platform) {
        if (!categoryMap.has(platform.category)) {
          categoryMap.set(platform.category, CATEGORY_FALLBACK[platform.category] || '其他');
        }
      });
    }
    state.categoryMap = categoryMap;
    state.snapshotById = state.snapshot ? state.snapshot.byId : new Map();

    state.index && state.index.platforms.forEach(function (platform) {
      var detail = state.snapshotById.get(platform.id);
      if (platform.collectState === 'unknown' && detail && COLLECT_STATE[detail.collect.state] && detail.collect.state !== 'unknown') {
        platform.collectState = detail.collect.state;
      }
    });

    var incidentMap = new Map();
    if (state.incidents) {
      state.incidents.list.forEach(function (incident) {
        if (!incidentMap.has(incident.platform)) incidentMap.set(incident.platform, []);
        incidentMap.get(incident.platform).push(incident);
      });
      incidentMap.forEach(function (list) {
        list.sort(function (a, b) {
          var av = toDate(a.startedAt) ? toDate(a.startedAt).getTime() : 0;
          var bv = toDate(b.startedAt) ? toDate(b.startedAt).getTime() : 0;
          return bv - av;
        });
      });
    }
    state.incidentsByPlatform = incidentMap;

    var searchIndex = new Map();
    state.index && state.index.platforms.forEach(function (platform) {
      var detail = state.snapshotById.get(platform.id);
      var parts = [
        platform.name, platform.id, platform.category, categoryName(platform.category),
        platform.statusLabel, platform.summaryText, platform.regionsNote, platform.status
      ];
      if (detail) {
        parts.push(detail.name, detail.description, detail.regionsNote, detail.adapter, detail.indicator,
          detail.collect.error, detail.collect.state);
        detail.components.forEach(function (component) {
          parts.push(component.name, component.group);
        });
        detail.activeIncidents.forEach(function (incident) {
          parts.push(incident.title);
        });
      }
      searchIndex.set(platform.id, normalizeText(parts.filter(Boolean).join(' ')));
    });
    state.searchIndex = searchIndex;
  }

  /* ------------------------------------------------------------------ */
  /* Polling, theme, chrome                                             */
  /* ------------------------------------------------------------------ */

  function startPolling() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = setInterval(function () {
      if (!document.hidden) pollOnce('timer');
    }, POLL_MS);
  }

  function stopPolling() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  async function pollOnce(source) {
    if (state.polling || state.loadingPromise || document.hidden) return false;
    state.polling = true;
    try {
      var raw = await fetchJSON('data/index.json');
      var index = normalizeIndexPayload(raw);
      var newRev = index.revision || index.generatedAt || '';
      var oldRev = state.index ? (state.index.revision || state.index.generatedAt || '') : '';
      if (oldRev && newRev && oldRev === newRev) {
        if (state.pollState === 'error') {
          state.lastPollError = null;
          setPollState('live');
        }
        return false;
      }
      await applyIndex(index, raw, false);
      state.lastPollError = null;
      setPollState('live');
      return true;
    } catch (error) {
      if (!state.index) {
        state.fatalError = error;
        state.loading = false;
        renderCurrent();
      } else {
        state.lastPollError = error;
        setPollState('error');
        showToast('自动刷新失败，正在保留上一版本数据。', true);
      }
      return false;
    } finally {
      state.polling = false;
    }
  }

  function pollBadgeMarkup() {
    var text = '自动刷新 60s';
    var cls = '';
    if (state.pollState === 'paused') { text = '已暂停（页面隐藏）'; cls = ' is-paused'; }
    else if (state.pollState === 'error') { text = '刷新失败 · 保留旧数据'; cls = ' is-error'; }
    var title = state.lastPollError ? describeError(state.lastPollError) : '每 60 秒检查一次 revision，变化时才刷新数据';
    return '<span class="poll-badge' + cls + '" id="poll-badge" title="' + escapeHtml(title) + '">' +
      '<span class="poll-dot" aria-hidden="true"></span><span class="poll-text">' + escapeHtml(text) + '</span></span>';
  }

  function setPollState(mode) {
    state.pollState = mode;
    var badge = document.getElementById('poll-badge');
    if (badge) {
      badge.className = 'poll-badge' + (mode === 'paused' ? ' is-paused' : mode === 'error' ? ' is-error' : '');
      var text = badge.querySelector('.poll-text');
      if (text) {
        text.textContent = mode === 'paused' ? '已暂停（页面隐藏）' : mode === 'error' ? '刷新失败 · 保留旧数据' : '自动刷新 60s';
      }
      badge.title = state.lastPollError ? describeError(state.lastPollError) : '每 60 秒检查一次 revision，变化时才刷新数据';
    }
    var footer = document.getElementById('footer-poll');
    if (footer) {
      footer.textContent = mode === 'paused' ? '轮询已暂停：页面不可见时停止请求' : mode === 'error' ? '轮询遇到错误，保留上一版本数据' : '每 60 秒轮询 · 页面隐藏时暂停';
    }
  }

  function handleVisibilityChange() {
    if (document.hidden) {
      stopPolling();
      setPollState('paused');
    } else {
      setPollState('live');
      startPolling();
      pollOnce('visibility');
    }
  }

  function getThemeMode() {
    var mode = document.documentElement.getAttribute('data-theme-mode');
    if (mode === 'light' || mode === 'dark' || mode === 'system') return mode;
    try {
      var saved = localStorage.getItem(THEME_KEY);
      if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
    } catch (error) { /* localStorage may be unavailable */ }
    return 'system';
  }

  function applyTheme(mode, persist) {
    var normalized = mode === 'light' || mode === 'dark' ? mode : 'system';
    var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    var dark = normalized === 'dark' || (normalized === 'system' && media && media.matches);
    document.documentElement.setAttribute('data-theme-mode', normalized);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    $all('[data-theme-option]').forEach(function (button) {
      button.setAttribute('aria-pressed', button.getAttribute('data-theme-option') === normalized ? 'true' : 'false');
    });
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#0c1013' : '#e9ebe6');
    if (persist) {
      try { localStorage.setItem(THEME_KEY, normalized); } catch (error) { /* ignore */ }
    }
  }

  function bindTheme() {
    $all('[data-theme-option]').forEach(function (button) {
      button.addEventListener('click', function () {
        applyTheme(button.getAttribute('data-theme-option'), true);
      });
    });
    if (window.matchMedia) {
      var media = window.matchMedia('(prefers-color-scheme: dark)');
      var onChange = function () {
        if (getThemeMode() === 'system') applyTheme('system', false);
      };
      if (typeof media.addEventListener === 'function') media.addEventListener('change', onChange);
      else if (typeof media.addListener === 'function') media.addListener(onChange);
    }
  }

  function updateChrome() {
    var site = state.index ? state.index.site : null;
    var brandTagline = document.getElementById('brand-tagline');
    var brandName = document.getElementById('brand-name');
    if (brandName) brandName.textContent = 'StatusPage';
    if (brandTagline && site && site.tagline) brandTagline.textContent = String(site.tagline);
    updateFooter();
    setActiveNav();
  }

  function feedHref(value) {
    return relativeSitePath(value);
  }

  function updateFooter() {
    var list = document.getElementById('feed-list');
    if (!list) return;
    if (!state.index) {
      list.innerHTML = '<li class="footer-pending">数据未加载</li>';
    } else {
      var feeds = state.index.feeds || {};
      var definitions = [
        { key: 'json', label: 'JSON', description: '全量事件订阅', type: 'application/json' },
        { key: 'rss', label: 'RSS', description: '标准 RSS 格式', type: 'application/rss+xml' },
        { key: 'atom', label: 'Atom', description: '标准 Atom 格式', type: 'application/atom+xml' }
      ];
      var items = definitions.map(function (definition) {
        var href = feedHref(feeds[definition.key]);
        if (!href) {
          return '<li class="footer-pending">' + definition.label + ' · 未配置</li>';
        }
        return '<li><a href="' + escapeHtml(href) + '" type="' + definition.type + '" rel="alternate" title="' + escapeHtml(href) + '">' +
          '<span class="feed-kind">' + definition.label + '</span><span>' + definition.description + '</span>' +
          '<span class="feed-ext">' + ICON.external + '</span></a></li>';
      });
      list.innerHTML = items.join('');
    }
    var revisionEl = document.getElementById('footer-revision');
    var generatedEl = document.getElementById('footer-generated');
    if (revisionEl) {
      revisionEl.textContent = state.index && state.revision ? 'rev ' + shortRevision(state.revision) : 'rev —';
      if (state.index && state.revision) revisionEl.title = state.revision;
    }
    if (generatedEl) {
      generatedEl.textContent = state.index && state.index.generatedAt
        ? 'generated ' + formatDateTime(state.index.generatedAt)
        : 'generated_at —';
      if (state.index && state.index.generatedAt) generatedEl.title = 'UTC ' + state.index.generatedAt;
    }
  }

  function setActiveNav() {
    var active = state.route.name === 'history' ? 'history' : 'overview';
    $all('[data-nav]').forEach(function (link) {
      if (link.getAttribute('data-nav') === active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
  }

  function updateDocumentTitle() {
    var title = DEFAULT_TITLE;
    if (state.index && state.route.name === 'detail') {
      var platform = state.index.platforms.filter(function (item) { return item.id === state.route.platformId; })[0];
      if (platform) title = platform.name + ' · 状态详情 · StatusPage';
    } else if (state.route.name === 'history') {
      if (state.route.day && state.index) {
        var dayPlatform = state.index.platforms.filter(function (item) { return item.id === state.route.day.platformId; })[0];
        title = (dayPlatform ? dayPlatform.name + ' · ' : '') + state.route.day.date + ' · 30 天轨迹 · StatusPage';
      } else {
        title = '30 天轨迹 · StatusPage';
      }
    }
    document.title = title;
  }

  /* ------------------------------------------------------------------ */
  /* Route & focus                                                      */
  /* ------------------------------------------------------------------ */

  function parseRoute() {
    var raw = window.location.hash || '';
    var clean = raw.replace(/^#\/?/, '');
    var segments = [];
    try {
      segments = clean.split('/').filter(Boolean).map(decodeURIComponent);
    } catch (error) {
      segments = clean.split('/').filter(Boolean);
    }
    if (segments[0] === 'platform' && segments[1]) {
      return { name: 'detail', platformId: segments[1] };
    }
    if (segments[0] === 'history') {
      if (segments[1] && isIsoDate(segments[2])) {
        return { name: 'history', day: { platformId: segments[1], date: segments[2] } };
      }
      return { name: 'history' };
    }
    return { name: 'overview' };
  }

  function dayHash(platformId, date) {
    return '#/history/' + encodeURIComponent(platformId) + '/' + encodeURIComponent(date);
  }

  function onHashChange() {
    forceCloseDayDialog();
    hideTooltip();
    state.route = parseRoute();
    window.scrollTo(0, 0);
    renderCurrent({ focusView: true });
  }

  function openPlatform(platformId) {
    if (!platformId) return;
    if (state.route.name === 'detail' && state.route.platformId === platformId) return;
    window.location.hash = '#/platform/' + encodeURIComponent(platformId);
  }

  function closeDetail() {
    state.returnFocusId = state.route.name === 'detail' ? state.route.platformId : null;
    if (window.location.hash === '#/' || !window.location.hash) {
      state.route = parseRoute();
      renderCurrent({ focusView: true });
    } else {
      window.location.hash = '#/';
    }
  }

  function focusView() {
    if (state.dayDialog) return;
    if (state.returnFocusId) {
      var targetId = state.returnFocusId;
      state.returnFocusId = null;
      var cards = $all('.platform-card', main);
      var target = cards.filter(function (card) { return card.getAttribute('data-platform-id') === targetId; })[0];
      if (target) {
        target.focus();
        return;
      }
    }
    var heading = null;
    if (state.route.name === 'detail') heading = document.getElementById('platform-title');
    else if (state.route.name === 'history') heading = document.getElementById('history-title');
    else heading = document.getElementById('overview-title');
    if (heading) heading.focus({ preventScroll: false });
    else if (main) main.focus({ preventScroll: true });
  }

  function onGlobalKeydown(event) {
    if (event.key !== 'Escape') return;
    if (state.dayDialog) return;
    if (state.route.name === 'detail') {
      event.preventDefault();
      closeDetail();
      return;
    }
    if (state.route.name === 'history' && state.route.day) {
      event.preventDefault();
      forceCloseDayDialog();
      window.location.hash = '#/history';
      return;
    }
    if (state.route.name === 'overview') {
      var input = document.getElementById('search-input');
      if (input && document.activeElement === input && state.query) {
        event.preventDefault();
        setQuery('');
      }
    }
  }

  function announce(message) {
    var region = document.getElementById('live-region');
    if (!region) return;
    region.textContent = '';
    window.setTimeout(function () { region.textContent = message; }, 30);
  }

  /* ------------------------------------------------------------------ */
  /* Overview                                                           */
  /* ------------------------------------------------------------------ */

  function renderCurrent(options) {
    var opts = options || {};
    if (!main) return;
    var active = document.activeElement;
    var searchWasFocused = active && active.id === 'search-input';
    var selectionStart = searchWasFocused ? active.selectionStart : null;
    var selectionEnd = searchWasFocused ? active.selectionEnd : null;
    hideTooltip();

    try {
      main.setAttribute('aria-busy', state.loading ? 'true' : 'false');
      if (state.loading && !state.index) {
        renderSkeleton();
      } else if (state.fatalError && !state.index) {
        renderFatalError();
      } else if (!state.index) {
        renderSkeleton();
      } else if (state.route.name === 'detail') {
        renderDetail(state.route.platformId);
      } else if (state.route.name === 'history') {
        renderHistory();
      } else {
        renderOverview();
      }
      updateChrome();
      updateDocumentTitle();
      if (searchWasFocused) {
        var input = document.getElementById('search-input');
        if (input) {
          input.focus({ preventScroll: true });
          if (selectionStart != null && typeof input.setSelectionRange === 'function') {
            try { input.setSelectionRange(selectionStart, selectionEnd); } catch (error) { /* ignore */ }
          }
        }
      }
      if (opts.focusView) focusView();
    } catch (error) {
      renderUnexpectedError(error);
    }
  }

  function renderSkeleton() {
    main.setAttribute('aria-busy', 'true');
    main.innerHTML =
      '<div class="boot-state" aria-label="正在加载">' +
        '<div class="boot-line"><span class="boot-spinner" aria-hidden="true"></span><span>正在加载状态数据…</span></div>' +
        '<div class="skeleton skeleton-summary"></div>' +
        '<div class="skeleton skeleton-toolbar"></div>' +
        '<div class="skeleton-grid" aria-hidden="true">' +
          new Array(8).fill('<div class="skeleton skeleton-card"></div>').join('') +
        '</div>' +
      '</div>';
  }

  function renderFatalError() {
    var message = describeError(state.fatalError);
    main.innerHTML =
      '<section class="overview-view" aria-labelledby="error-title">' +
        '<h1 id="error-title" class="sr-only" tabindex="-1">数据加载失败</h1>' +
        '<div class="empty-state">' +
          emptyArt('error') +
          '<p class="empty-title">无法加载状态数据</p>' +
          '<p class="empty-desc">' + escapeHtml(message) +
            '<br><span class="mono">data/index.json</span><br>' + escapeHtml(errorHint()) + '</p>' +
          '<div class="empty-actions">' +
            '<button type="button" class="btn is-primary" data-action="retry">' + ICON.refresh + '重新加载</button>' +
          '</div>' +
        '</div>' +
      '</section>';
  }

  function renderUnexpectedError(error) {
    var message = error && error.message ? error.message : '渲染失败';
    main.setAttribute('aria-busy', 'false');
    main.innerHTML =
      '<section aria-labelledby="unexpected-title">' +
        '<h1 id="unexpected-title" class="sr-only" tabindex="-1">页面渲染失败</h1>' +
        '<div class="empty-state">' +
          emptyArt('error') +
          '<p class="empty-title">页面渲染遇到问题</p>' +
          '<p class="empty-desc">' + escapeHtml(message) + '<br>' + escapeHtml(errorHint()) + '</p>' +
          '<div class="empty-actions"><button type="button" class="btn is-primary" data-action="retry">重新加载</button></div>' +
        '</div>' +
      '</section>';
    showToast('页面渲染失败，请重新加载。', true);
  }

  function renderOverview() {
    var platforms = state.index.platforms;
    var counts = collectCounts(platforms);
    var sorted = sortPlatforms(platforms);
    var hasPlatforms = sorted.length > 0;
    var toolbar = hasPlatforms ? renderToolbar() : '';
    var grid = hasPlatforms
      ? '<div class="platform-grid" id="platform-grid">' + sorted.map(renderCard).join('') + '</div>' +
        '<div class="empty-state" id="filter-empty" hidden>' +
          emptyArt('search') +
          '<p class="empty-title">没有匹配的平台</p>' +
          '<p class="empty-desc">换一个关键词，或清除分类与状态筛选。</p>' +
          '<button type="button" class="btn" data-action="clear-filters">清除全部筛选</button>' +
        '</div>'
      : '<div class="empty-state">' +
          emptyArt('empty') +
          '<p class="empty-title">暂无平台数据</p>' +
          '<p class="empty-desc">data/index.json 已加载，但其中没有可展示的平台。请检查采集与构建流程。</p>' +
          '<button type="button" class="btn" data-action="retry">重新加载</button>' +
        '</div>';

    main.innerHTML =
      '<section class="overview-view" aria-labelledby="overview-title">' +
        '<h1 id="overview-title" class="sr-only" tabindex="-1" data-view-title>服务商状态总览</h1>' +
        renderHero() +
        renderWarnings() +
        renderSummary(counts) +
        toolbar +
        grid +
      '</section>';
    applyFilters();
  }


  function renderHero() {
    var total = state.index && state.index.platforms ? state.index.platforms.length : 0;
    return '<div class="overview-hero" aria-hidden="true">' +
      '<div class="hero-eyebrow"><span class="hero-live"></span>LIVE STATUS MATRIX<span class="eyebrow-sep">/</span>服务状态矩阵</div>' +
      '<p class="hero-title">' + total + ' 家服务商，一屏看清<span class="hero-accent">.</span></p>' +
      '<p class="hero-sub">官方公开状态源聚合 · 每 10 分钟自动采集 · 30 天轨迹与事件账本</p>' +
    '</div>';
  }

  function renderWarnings() {
    if (!state.warnings || !state.warnings.length) return '';
    return '<div class="data-banner" role="status">' + ICON.warning +
      '<div class="banner-text"><strong>部分数据不可用。</strong> ' +
        state.warnings.map(escapeHtml).join('；') +
        ' <button type="button" class="banner-action" data-action="retry">重试</button>' +
      '</div></div>';
  }

  function renderSummary(counts) {
    var noteParts = ['共 ' + counts.total + ' 家'];
    if (counts.abnormal > 0) noteParts.push('服务异常（降级 / 中断）');
    else if (counts.blocked > 0) noteParts.push('无服务异常 · 部分平台采集受阻');
    else if (counts.total === 0) noteParts.push('暂无数据');
    else noteParts.push('已采集平台运行正常');
    if (counts.stale > 0) noteParts.push(counts.stale + ' 家沿用上次可信值');
    if (counts.unknown > 0) noteParts.push(counts.unknown + ' 家数据未知');

    var abnormalTone = counts.major_outage > 0 ? 'major_outage' : 'degraded';
    var stats = [
      { status: 'operational', label: '正常', code: 'OPERATIONAL', count: counts.operational },
      { status: abnormalTone, label: '异常', code: 'ABNORMAL', count: counts.abnormal },
      { status: 'maintenance', label: '维护', code: 'MAINTENANCE', count: counts.maintenance },
      { status: 'blocked', label: '采集受阻', code: 'UNVERIFIED', count: counts.blocked }
    ];

    var statMarkup = stats.map(function (stat) {
      return '<div class="metric-block' + (stat.count === 0 ? ' is-zero' : '') + '" data-status="' + stat.status + '">' +
        '<div class="metric-head"><span class="metric-name">' + escapeHtml(stat.label) + '</span>' +
          '<span class="metric-code" aria-hidden="true">' + stat.code + '</span></div>' +
        '<div class="metric-value"><strong>' + stat.count + '</strong><span class="metric-unit">家</span></div>' +
      '</div>';
    }).join('');

    var segments = [
      { count: counts.operational, status: 'operational' },
      { count: counts.degraded, status: 'degraded' },
      { count: counts.partial_outage, status: 'partial_outage' },
      { count: counts.major_outage, status: 'major_outage' },
      { count: counts.maintenance, status: 'maintenance' },
      { count: counts.blocked, status: 'blocked' },
      { count: counts.unknown, status: 'unknown' }
    ].filter(function (segment) { return segment.count > 0; }).map(function (segment) {
      var percent = counts.total ? Math.round(segment.count / counts.total * 1000) / 10 : 0;
      return '<span class="summary-segment" data-status="' + segment.status + '" style="width:' + percent + '%" ' +
        'title="' + escapeHtml(STATUS[segment.status].label + ' ' + segment.count + ' 家（' + percent + '%）') + '"></span>';
    }).join('');

    var distributionLabel = '状态分布：正常 ' + counts.operational + ' 家，异常 ' + counts.abnormal +
      ' 家，维护 ' + counts.maintenance + ' 家，采集受阻 ' + counts.blocked + ' 家，未知 ' + counts.unknown + ' 家';

    var generatedAt = state.index.generatedAt;
    var updatedAtTitle = generatedAt ? 'UTC ' + generatedAt : '数据未提供生成时间';

    return '<section class="metrics-panel" aria-label="状态汇总">' +
      '<div class="metrics-head">' +
        '<span class="eyebrow">SYSTEM SNAPSHOT <span class="eyebrow-sep" aria-hidden="true">/</span> 状态快照</span>' +
        '<span class="metrics-note">' + escapeHtml(noteParts.join(' · ')) + '</span>' +
      '</div>' +
      '<div class="metrics-row">' + statMarkup +
        '<div class="metrics-meta">' +
          '<div class="metric-sync">' +
            '<span class="metric-code">最后更新 · LAST SYNC</span>' +
            '<time class="metrics-time mono" datetime="' + escapeHtml(generatedAt || '') + '" title="' + escapeHtml(updatedAtTitle) + '">' +
              escapeHtml(generatedAt ? formatDateTime(generatedAt) : '—') + '</time>' +
            '<span class="metrics-fresh">' + escapeHtml(generatedAt ? formatRelative(generatedAt) : '等待首次刷新') + ' · 每 60 秒检查 revision</span>' +
          '</div>' +
          '<div class="metrics-meta-row">' + pollBadgeMarkup() +
            '<span class="meta-line"><span class="meta-label">rev</span><code class="mono" title="' + escapeHtml(state.revision) + '">' +
              escapeHtml(shortRevision(state.revision)) + '</code></span>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="metrics-foot">' +
        '<span class="metric-code">STATUS DISTRIBUTION</span>' +
        '<div class="summary-distribution" role="img" aria-label="' + escapeHtml(distributionLabel) + '">' + segments + '</div>' +
      '</div>' +
    '</section>';
  }

  function renderToolbar() {
    var categories = [];
    if (state.categoryMap.size) {
      state.categoryMap.forEach(function (name, id) {
        var count = state.index.platforms.filter(function (platform) { return platform.category === id; }).length;
        categories.push({ id: id, name: name, count: count });
      });
    }
    categories.sort(function (a, b) {
      var orderA = state.index.categories.findIndex(function (category) { return category.id === a.id; });
      var orderB = state.index.categories.findIndex(function (category) { return category.id === b.id; });
      if (orderA < 0) orderA = 999;
      if (orderB < 0) orderB = 999;
      if (orderA !== orderB) return orderA - orderB;
      return String(a.name).localeCompare(String(b.name), 'zh-Hans-CN');
    });

    var counts = collectCounts(state.index.platforms);
    var categoryButtons = '<button type="button" class="chip-btn" data-filter-category="all" aria-pressed="' +
      (state.category === 'all' ? 'true' : 'false') + '">全部<span class="chip-count">' + counts.total + '</span></button>' +
      categories.map(function (category) {
        return '<button type="button" class="chip-btn" data-filter-category="' + escapeHtml(category.id) + '" aria-pressed="' +
          (state.category === category.id ? 'true' : 'false') + '">' + escapeHtml(category.name) +
          '<span class="chip-count">' + category.count + '</span></button>';
      }).join('');

    var statusOptions = [
      { id: 'all', label: '全部', count: counts.total },
      { id: 'abnormal', label: '异常', count: counts.abnormal },
      { id: 'maintenance', label: '维护', count: counts.maintenance },
      { id: 'blocked', label: '采集受阻', count: counts.blocked }
    ];
    var statusButtons = statusOptions.map(function (option) {
      return '<button type="button" class="chip-btn" data-filter-status="' + option.id + '" aria-pressed="' +
        (state.statusFilter === option.id ? 'true' : 'false') + '">' + option.label +
        '<span class="chip-count">' + option.count + '</span></button>';
    }).join('');

    return '<div class="overview-toolbar" aria-label="搜索与筛选">' +
      '<div class="toolbar-top">' +
        '<div class="search-box">' +
          '<span class="search-icon" aria-hidden="true">' + ICON.search + '</span>' +
          '<label class="sr-only" for="search-input">搜索厂商、组件或地域</label>' +
          '<input id="search-input" class="search-input" type="search" autocomplete="off" spellcheck="false" ' +
            'placeholder="搜索厂商、组件、地域…" value="' + escapeHtml(state.query) + '">' +
          '<button type="button" class="search-clear" id="search-clear" data-action="clear-search" aria-label="清除搜索"' + cssHidden(!state.query) + '>' + ICON.close + '</button>' +
        '</div>' +
        '<div class="filter-group status-filter" role="group" aria-label="状态筛选">' + statusButtons + '</div>' +
      '</div>' +
      '<div class="toolbar-bottom">' +
        '<div class="filter-group category-filter" role="group" aria-label="分类筛选">' + categoryButtons + '</div>' +
        '<div class="results-meta">' +
          '<span id="results-count" role="status" aria-live="polite"></span>' +
          '<span class="results-hint" id="results-hint">按严重程度排序</span>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  function renderCard(platform) {
    var status = platformStatusClass(platform);
    var abnormal = ABNORMAL_STATUSES.indexOf(platform.status) !== -1;
    var collect = normalizeCollectState(platform.collectState);
    var summary = platform.summaryText || getSnapshotSummary(platform.id) || '暂无状态摘要';
    var collectNote = platform.collectState === 'stale' ? '，沿用上次可信值'
      : platform.collectState === 'blocked' ? '，采集受阻' : '';
    var ariaLabel = platform.name + '，状态：' + platform.statusLabel + collectNote + '。按 Enter 打开详情';
    var footText = platform.collectState === 'blocked' && !platform.updatedAt
      ? '未采集到数据'
      : '更新 ' + formatRelative(platform.updatedAt);
    var updatedTitle = platform.updatedAt ? '本地 ' + formatDateTime(platform.updatedAt) + ' · UTC ' + platform.updatedAt : '缺少更新时间';

    return '<article class="platform-card' + (abnormal ? ' is-abnormal' : '') + '"' +
      ' tabindex="0" role="button" data-platform-id="' + escapeHtml(platform.id) + '"' +
      ' data-status="' + status + '" data-collect="' + collect + '" aria-label="' + escapeHtml(ariaLabel) + '">' +
      '<div class="card-top">' +
        '<span class="card-name">' + escapeHtml(platform.name) + '</span>' +
        '<span class="card-cat">' + escapeHtml(categoryName(platform.category)) + '</span>' +
      '</div>' +
      '<div class="card-status">' +
        statusBadge(platform.status, { label: platform.statusLabel }) +
        statusTagMarkup(platform) +
      '</div>' +
      '<p class="card-summary">' + escapeHtml(summary) + '</p>' +
      renderSparkline(platform.id) +
      '<div class="card-foot">' +
        '<span class="card-updated mono" title="' + escapeHtml(updatedTitle) + '">' + escapeHtml(footText) + '</span>' +
        '<span class="card-open" aria-hidden="true">详情<span class="card-open-arrow">→</span></span>' +
      '</div>' +
    '</article>';
  }

  function getSnapshotSummary(platformId) {
    var detail = state.snapshotById.get(platformId);
    return detail ? detail.description : '';
  }

  function dayEntry(platformId, date) {
    if (!state.history) return null;
    var row = state.history.platforms[platformId];
    if (!row || !row.days || !row.days[date]) {
      return { coverage: 'none', worst: 'unknown', samples: 0, incidents: 0 };
    }
    return row.days[date];
  }

  function sparkCellMarkup(platformId, date) {
    var entry = dayEntry(platformId, date);
    var coverage = entry ? entry.coverage : 'none';
    var worst = coverage === 'none' ? 'unknown' : entry.worst;
    var label = coverage === 'none' ? '无观测（未知）' : statusLabelFor(worst) + ' · ' + COVERAGE[coverage];
    var text = date + ' · ' + label;
    return '<span class="spark-cell" data-tip="day" data-day-platform="' + escapeHtml(platformId) + '" data-day-date="' + escapeHtml(date) + '"' +
      ' data-worst="' + worst + '" data-coverage="' + coverage + '"' +
      ' aria-label="' + escapeHtml(text) + '" title="' + escapeHtml(text) + '"></span>';
  }

  function renderSparkline(platformId) {
    if (!state.history || !state.history.days.length) return '';
    var days = state.history.days;
    var cells = days.map(function (day) { return sparkCellMarkup(platformId, day); }).join('');
    return '<div class="card-track">' +
      '<div class="card-spark" role="group" aria-label="最近 ' + days.length + ' 天状态轨迹" ' +
      'style="grid-template-columns:repeat(' + days.length + ',minmax(0,1fr))">' + cells + '</div>' +
      '<div class="card-track-axis" aria-hidden="true"><span>' + escapeHtml(formatMonthDay(days[0])) + '</span><span>30 天</span></div>' +
    '</div>';
  }

  function applyFilters() {
    if (!state.index) return;
    var visible = filterPlatforms();
    var visibleIds = new Map();
    visible.forEach(function (platform) { visibleIds.set(platform.id, true); });

    $all('.platform-card', main).forEach(function (card) {
      var id = card.getAttribute('data-platform-id');
      card.hidden = !visibleIds.has(id);
    });

    var total = state.index.platforms.length;
    var countEl = document.getElementById('results-count');
    if (countEl) {
      countEl.innerHTML = '显示 <strong>' + visible.length + '</strong> / ' + total + ' 家';
    }
    var hintEl = document.getElementById('results-hint');
    if (hintEl) {
      var context = [];
      if (state.query.trim()) context.push('“' + state.query.trim() + '”');
      if (state.category !== 'all') context.push(categoryName(state.category));
      if (state.statusFilter !== 'all') context.push(statusFilterLabel(state.statusFilter));
      hintEl.textContent = context.length ? context.join(' · ') : '按严重程度排序';
    }
    var empty = document.getElementById('filter-empty');
    if (empty) empty.hidden = !(visible.length === 0 && total > 0);

    var clear = document.getElementById('search-clear');
    if (clear) clear.hidden = !state.query;
    $all('[data-filter-category]', main).forEach(function (button) {
      button.setAttribute('aria-pressed', button.getAttribute('data-filter-category') === state.category ? 'true' : 'false');
    });
    $all('[data-filter-status]', main).forEach(function (button) {
      button.setAttribute('aria-pressed', button.getAttribute('data-filter-status') === state.statusFilter ? 'true' : 'false');
    });
  }

  function setQuery(value) {
    state.query = String(value || '');
    var input = document.getElementById('search-input');
    if (input && input.value !== state.query) input.value = state.query;
    applyFilters();
    announce('搜索已更新，' + filterPlatforms().length + ' 家匹配');
  }

  function clearFilters() {
    state.query = '';
    state.category = 'all';
    state.statusFilter = 'all';
    var input = document.getElementById('search-input');
    if (input) input.value = '';
    applyFilters();
    var focusedInput = document.getElementById('search-input');
    if (focusedInput) focusedInput.focus();
  }

  function retryLoad() {
    if (state.loadingPromise) return;
    showToast('正在重新加载状态数据…');
    loadInitial();
  }

  /* ------------------------------------------------------------------ */
  /* Detail                                                             */
  /* ------------------------------------------------------------------ */

  function getPlatformSummary(platformId) {
    if (!state.index) return null;
    return state.index.platforms.filter(function (platform) { return platform.id === platformId; })[0] || null;
  }

  function renderDetail(platformId) {
    var summary = getPlatformSummary(platformId);
    var detail = state.snapshotById.get(platformId) || null;
    if (!summary && !detail) {
      renderMissingPlatform(platformId);
      return;
    }
    var name = summary ? summary.name : detail.name;
    var status = detail ? detail.status : normalizeStatus(summary.status);
    var statusLabel = summary ? summary.statusLabel : statusLabelFor(status);
    var collect = detail ? detail.collect : null;
    var collectState = collect ? collect.state : normalizeCollectState(summary.collectState);
    var description = detail && detail.description ? detail.description : (summary ? summary.summaryText : '');
    var summaryText = summary ? summary.summaryText : '';
    var regionsNote = detail && detail.regionsNote ? detail.regionsNote : (summary ? summary.regionsNote : '');
    var officialUrl = (detail && detail.officialUrl) || (summary && summary.officialUrl) || null;
    var updatedAt = (summary && summary.updatedAt) || (detail && detail.updatedAt) || '';
    var category = summary ? summary.category : detail.category;
    var collectNote = collectState === 'stale' ? '本轮采集失败，沿用上次可信值'
      : collectState === 'blocked' ? '从未成功采集到该平台数据' : '';

    var components = detail ? detail.components : [];
    var groups = groupComponents(components);
    var activeIncidents = detail ? detail.activeIncidents : [];
    var incidents = state.incidentsByPlatform.get(platformId) || [];
    var abnormalComponents = components.filter(function (component) {
      return ABNORMAL_STATUSES.indexOf(component.status) !== -1;
    }).length;
    var ongoingIncidents = activeIncidents.filter(function (incident) {
      return incident.status !== 'scheduled';
    }).length;
    var scheduledIncidents = activeIncidents.length - ongoingIncidents;

    var facts = [
      { label: '组件', value: components.length, tone: '' },
      { label: '异常组件', value: abnormalComponents, tone: abnormalComponents ? ' is-warn' : '' },
      { label: '进行中事件', value: ongoingIncidents, tone: ongoingIncidents ? ' is-warn' : '' },
      { label: '30 天事件', value: incidents.length, tone: '' }
    ];
    var factsMarkup = facts.map(function (fact) {
      return '<div class="detail-fact' + fact.tone + '"><dt>' + escapeHtml(fact.label) + '</dt>' +
        '<dd class="mono">' + fact.value + '</dd></div>';
    }).join('');
    if (scheduledIncidents > 0) {
      factsMarkup += '<div class="detail-fact is-maint"><dt>计划维护</dt><dd class="mono">' + scheduledIncidents + '</dd></div>';
    }

    main.innerHTML =
      '<section class="detail-view" aria-labelledby="platform-title" data-status="' + status + '">' +
        '<nav class="crumbs" aria-label="面包屑"><a class="back-link" href="#/" data-action="back">' + ICON.arrowLeft + '返回总览</a></nav>' +
        renderWarnings() +
        '<header class="detail-hero" data-status="' + status + '">' +
          '<div class="detail-id">' +
            '<div class="detail-eyebrow"><span class="eyebrow">PLATFORM DOSSIER <span class="eyebrow-sep" aria-hidden="true">/</span> 平台详情</span>' +
              '<span class="card-cat">' + escapeHtml(categoryName(category)) + '</span></div>' +
            '<h1 id="platform-title" tabindex="-1" data-view-title>' + escapeHtml(name) + '</h1>' +
            '<div class="detail-status-line">' +
              statusBadge(status, { label: statusLabel, size: 'large' }) +
              collectBadge(collectState) +
              (collectState === 'blocked' && status !== 'blocked' ? '<span class="badge-tag is-blocked">采集受阻</span>' : '') +
            '</div>' +
            (description ? '<p class="detail-desc">' + escapeHtml(description) + '</p>' : '<p class="detail-desc detail-desc-muted">该平台未提供状态说明。</p>') +
            (summaryText && summaryText !== description ? '<p class="detail-summary">状态摘要：' + escapeHtml(summaryText) + '</p>' : '') +
            (regionsNote ? '<p class="detail-regions">' + ICON.location + '<span>' + escapeHtml(regionsNote) + '</span></p>' : '') +
            (collectNote ? '<p class="detail-regions">' + ICON.info + '<span>' + escapeHtml(collectNote) + '</span></p>' : '') +
          '</div>' +
          '<div class="detail-actions">' +
            (officialUrl
              ? '<a class="btn is-primary official-link" href="' + escapeHtml(officialUrl) + '" target="_blank" rel="noopener noreferrer">官方 Status Page' + ICON.external + '</a>'
              : '<span class="btn official-link is-disabled" aria-disabled="true">官方链接未配置</span>') +
            '<span class="detail-updated">状态更新 <span class="mono">' + escapeHtml(updatedAt ? formatDateTime(updatedAt) : '—') + '</span></span>' +
            '<span class="detail-updated">数据生成 <span class="mono">' + escapeHtml(state.index && state.index.generatedAt ? formatDateTime(state.index.generatedAt) : '—') + '</span></span>' +
          '</div>' +
          '<dl class="detail-facts" aria-label="平台关键指标">' + factsMarkup + '</dl>' +
        '</header>' +
        '<div class="detail-grid">' +
          '<div class="detail-main">' +
            renderActiveIncidents(activeIncidents, collectState, !!detail) +
            renderComponents(groups, components.length, abnormalComponents, !!detail, collectState) +
            renderTimeline(platformId, incidents) +
          '</div>' +
          '<aside class="detail-side" aria-label="采集与历史">' +
            renderCollectMeta(collect, updatedAt, collectState, detail) +
            renderMiniHistory(platformId, name) +
          '</aside>' +
        '</div>' +
      '</section>';
  }

  function renderMissingPlatform(platformId) {
    main.innerHTML =
      '<section class="overview-view" aria-labelledby="missing-title">' +
        '<nav class="crumbs" aria-label="面包屑"><a class="back-link" href="#/" data-action="back">' + ICON.arrowLeft + '返回总览</a></nav>' +
        '<div class="empty-state">' +
          emptyArt('empty') +
          '<p class="empty-title" id="missing-title" tabindex="-1">未找到该平台</p>' +
          '<p class="empty-desc">平台 <span class="mono">' + escapeHtml(platformId) + '</span> 不在当前索引中，可能已被移除或链接有误。</p>' +
          '<a class="btn" href="#/">返回总览</a>' +
        '</div>' +
      '</section>';
  }

  function groupComponents(components) {
    var groups = new Map();
    components.forEach(function (component) {
      if (!groups.has(component.group)) groups.set(component.group, []);
      groups.get(component.group).push(component);
    });
    return Array.from(groups.entries()).sort(function (a, b) {
      return String(a[0]).localeCompare(String(b[0]), 'zh-Hans-CN');
    }).map(function (entry) {
      var items = entry[1].slice().sort(function (a, b) {
        var diff = statusMeta(b.status).rank - statusMeta(a.status).rank;
        if (diff !== 0) return diff;
        return String(a.name).localeCompare(String(b.name), 'zh-Hans-CN', { numeric: true });
      });
      return { name: entry[0], items: items };
    });
  }

  function renderActiveIncidentItem(incident) {
    var title = incident.url
      ? '<a href="' + escapeHtml(incident.url) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(incident.title) + '</a>'
      : '<span>' + escapeHtml(incident.title) + '</span>';
    return '<li class="incident-item">' +
      '<div class="incident-title">' + title + '</div>' +
      '<div class="incident-chips">' + impactChip(incident.impact) + incidentStatusChip(incident.status) + '</div>' +
      '<div class="incident-meta">' +
        '<span>开始 <span class="mono">' + escapeHtml(formatShortDateTime(incident.startedAt)) + '</span></span>' +
        '<span>更新 <span class="mono">' + escapeHtml(formatShortDateTime(incident.updatedAt)) + '</span></span>' +
      '</div>' +
    '</li>';
  }

  function renderActiveIncidents(incidents, collectState, hasDetail) {
    var scheduled = incidents.filter(function (incident) { return incident.status === 'scheduled'; });
    var ongoing = incidents.filter(function (incident) { return incident.status !== 'scheduled'; });
    var body;
    if (!hasDetail) {
      body = '<div class="panel-body"><p class="empty-desc">完整快照未加载，无法读取进行中事件。</p></div>';
    } else {
      if (!ongoing.length) {
        body = '<div class="panel-body"><p class="empty-desc">' +
          (collectState === 'blocked' ? '采集受阻，未获取到事件数据。' : '当前无进行中事件。') + '</p></div>';
      } else {
        body = '<ul class="incident-list">' + ongoing.map(renderActiveIncidentItem).join('') + '</ul>';
      }
      if (scheduled.length) {
        body += '<div class="scheduled-block">' +
          '<div class="scheduled-block-head"><h3>计划维护 <span class="count">' + scheduled.length + '</span></h3>' +
            '<span>尚未开始，不计入进行中事件</span></div>' +
          '<ul class="incident-list">' + scheduled.map(renderActiveIncidentItem).join('') + '</ul>' +
        '</div>';
      }
    }
    return '<section class="panel" aria-labelledby="active-incidents-title">' +
      '<div class="panel-head"><h2 id="active-incidents-title">进行中事件 <span class="count">' + ongoing.length + '</span></h2>' +
        '<span class="panel-note">来自最新快照</span></div>' + body + '</section>';
  }

  function renderComponents(groups, total, abnormal, hasDetail, collectState) {
    var body;
    if (!hasDetail) {
      body = '<div class="panel-body"><p class="empty-desc">完整快照未加载，无法展示组件状态。</p></div>';
    } else if (!total) {
      body = '<div class="panel-body"><p class="empty-desc">' +
        (collectState === 'blocked' ? '采集受阻，无组件数据可展示。' : '该平台未提供组件级状态。') + '</p></div>';
    } else {
      body = groups.map(function (group) {
        var groupAbnormal = group.items.filter(function (component) {
          return ABNORMAL_STATUSES.indexOf(component.status) !== -1;
        }).length;
        return '<div class="component-group">' +
          '<div class="component-group-head"><h3>' + escapeHtml(group.name) + '</h3>' +
            '<span class="count">' + group.items.length + ' 项' + (groupAbnormal ? ' · ' + groupAbnormal + ' 异常' : '') + '</span></div>' +
          '<ul class="component-list">' + group.items.map(function (component) {
            return '<li class="component-row" data-status="' + component.status + '">' +
              '<span class="component-name">' + escapeHtml(component.name) + '</span>' +
              '<span class="status-badge is-small" data-status="' + component.status + '">' +
                statusIcon(component.status) + '<span class="status-text">' + escapeHtml(statusLabelFor(component.status)) + '</span></span>' +
            '</li>';
          }).join('') + '</ul>' +
        '</div>';
      }).join('');
    }
    return '<section class="panel" aria-labelledby="components-title">' +
      '<div class="panel-head"><h2 id="components-title">组件状态 <span class="count">' + total + '</span></h2>' +
        '<span class="panel-note">' + (abnormal ? abnormal + ' 个组件异常' : '按分组展示') + '</span></div>' +
      '<div class="panel-body is-flush">' + body + '</div></section>';
  }

  function renderTimeline(platformId, incidents) {
    var body;
    if (!state.incidents) {
      body = '<div class="panel-body"><p class="empty-desc">事件账本未能加载，时间线暂不可用。</p></div>';
    } else if (!incidents.length) {
      body = '<div class="panel-body"><p class="empty-desc">近 30 天没有事件记录。</p></div>';
    } else {
      var shown = incidents.slice(0, 12);
      body = '<ol class="timeline">' + shown.map(function (incident) {
        var active = isActiveIncident(incident);
        var title = incident.url
          ? '<a href="' + escapeHtml(incident.url) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(incident.title) + '</a>'
          : '<span>' + escapeHtml(incident.title) + '</span>';
        var updates = incident.updates.slice(-6);
        var omitted = incident.updates.length - updates.length;
        var updatesMarkup = updates.length
          ? '<ol class="timeline-updates">' +
              (omitted > 0 ? '<li class="timeline-update"><div class="timeline-update-head">更早 ' + omitted + ' 条更新已省略</div></li>' : '') +
              updates.map(renderUpdateItem).join('') +
            '</ol>'
          : '';
        return '<li class="timeline-item" data-impact="' + (Object.prototype.hasOwnProperty.call(IMPACT, incident.impact) ? incident.impact : 'none') + '"' +
          ' data-is-active="' + active + '">' +
          '<div class="timeline-title">' + title + '</div>' +
          '<div class="incident-chips">' + impactChip(incident.impact) + incidentStatusChip(incident.status) +
            (active ? '<span class="chip">进行中</span>' : '') + '</div>' +
          '<div class="incident-meta">' +
            '<span>开始 <span class="mono">' + escapeHtml(formatShortDateTime(incident.startedAt)) + '</span></span>' +
            (incident.resolvedAt ? '<span>解决 <span class="mono">' + escapeHtml(formatShortDateTime(incident.resolvedAt)) + '</span></span>' : '') +
            '<span>更新 <span class="mono">' + escapeHtml(formatShortDateTime(incident.updatedAt)) + '</span></span>' +
          '</div>' +
          updatesMarkup +
        '</li>';
      }).join('') + '</ol>';
      if (incidents.length > shown.length) {
        body += '<div class="panel-note timeline-more">仅显示最近 ' + shown.length + ' 起事件，共 ' + incidents.length + ' 起。</div>';
      }
    }
    return '<section class="panel" aria-labelledby="timeline-title">' +
      '<div class="panel-head"><h2 id="timeline-title">事件时间线 <span class="count">' + incidents.length + '</span></h2>' +
        '<span class="panel-note">ledger · 按开始时间倒序</span></div>' + body + '</section>';
  }

  function renderUpdateItem(update) {
    var statusPart = update.status ? incidentStatusChip(update.status) : '';
    return '<li class="timeline-update">' +
      '<div class="timeline-update-head"><time class="mono" datetime="' + escapeHtml(update.at) + '">' +
        escapeHtml(formatShortDateTime(update.at)) + '</time>' + statusPart + '</div>' +
      (update.body ? '<div class="timeline-update-body">' + escapeHtml(update.body) + '</div>' : '') +
    '</li>';
  }

  function renderCollectMeta(collect, updatedAt, collectState, detail) {
    var lastSuccess = collect && collect.lastSuccessAt ? collect.lastSuccessAt : '';
    var latency = collect && Number.isFinite(collect.latencyMs) ? collect.latencyMs + ' ms' : '—';
    var errorText = collect && collect.error ? collect.error : '';
    var adapter = detail && detail.adapter ? detail.adapter : '';
    return '<section class="panel" aria-labelledby="collect-title">' +
      '<div class="panel-head"><h2 id="collect-title">采集元信息</h2>' +
        '<span class="panel-note">collect.state</span></div>' +
      '<div class="panel-body">' +
        '<dl class="meta-list">' +
          '<div class="meta-row"><dt>采集状态</dt><dd>' + collectBadge(collectState) + '</dd></div>' +
          '<div class="meta-row"><dt>最后成功</dt><dd>' + (lastSuccess
            ? '<time class="mono" datetime="' + escapeHtml(lastSuccess) + '" title="UTC ' + escapeHtml(lastSuccess) + '">' + escapeHtml(formatDateTime(lastSuccess)) + '</time>'
            : '<span>' + (collectState === 'blocked' ? '从未成功采集' : '暂无记录') + '</span>') + '</dd></div>' +
          '<div class="meta-row"><dt>本次延迟</dt><dd class="mono">' + escapeHtml(latency) + '</dd></div>' +
          '<div class="meta-row"><dt>适配器</dt><dd class="mono">' + (adapter ? escapeHtml(adapter) : '—') + '</dd></div>' +
          '<div class="meta-row"><dt>状态更新</dt><dd class="mono">' + escapeHtml(updatedAt ? formatDateTime(updatedAt) : '—') + '</dd></div>' +
          '<div class="meta-row"><dt>错误</dt><dd>' + (errorText
            ? '<span class="error-text">' + escapeHtml(errorText) + '</span>'
            : '<span>无</span>') + '</dd></div>' +
        '</dl>' +
      '</div>' +
    '</section>';
  }

  function renderMiniHistory(platformId, platformName) {
    if (!state.history || !state.history.days.length) {
      return '<section class="panel history-mini" aria-labelledby="mini-history-title">' +
        '<div class="panel-head"><h2 id="mini-history-title">30 天轨迹</h2><a class="panel-link" href="#/history">完整轨迹</a></div>' +
        '<div class="panel-body"><p class="mini-empty">历史数据未能加载。</p></div></section>';
    }
    var days = state.history.days;
    var cells = days.map(function (day) {
      return dayCellMarkup(platformId, platformName, day, dayEntry(platformId, day), 'mini');
    }).join('');
    return '<section class="panel history-mini" aria-labelledby="mini-history-title">' +
      '<div class="panel-head"><h2 id="mini-history-title">30 天轨迹</h2><a class="panel-link" href="#/history">完整轨迹</a></div>' +
      '<div class="panel-body">' +
        '<div class="mini-days" style="grid-template-columns:repeat(' + days.length + ',minmax(0,1fr))" role="group" aria-label="' + escapeHtml(platformName) + ' 最近 30 天状态">' + cells + '</div>' +
        '<div class="history-mini-axis"><span>' + escapeHtml(formatMonthDay(days[0])) + '</span><span>最新 ' + escapeHtml(formatMonthDay(days[days.length - 1])) + '</span></div>' +
        '<p class="history-mini-note">点击任一日期查看当日覆盖与事件。灰色斜纹为无观测，不代表正常。</p>' +
      '</div>' +
    '</section>';
  }

  /* ------------------------------------------------------------------ */
  /* History view & day cells                                           */
  /* ------------------------------------------------------------------ */

  function dayCellMarkup(platformId, platformName, date, entry, variant) {
    var coverage = entry ? entry.coverage : 'none';
    var worst = coverage === 'none' ? 'unknown' : normalizeStatus(entry.worst);
    var samples = entry ? entry.samples : 0;
    var incidents = entry ? entry.incidents : 0;
    var label = coverage === 'none'
      ? '无观测，状态未知'
      : '最差状态：' + statusLabelFor(worst) + '，' + COVERAGE[coverage] + '，采样 ' + samples + ' 次';
    var aria = platformName + ' ' + date + '：' + label + (incidents ? '，' + incidents + ' 起事件' : '') + '。打开当日详情';
    return '<button type="button" class="day-cell' + (variant ? ' is-' + variant : '') + '"' +
      ' data-tip="day" data-day-platform="' + escapeHtml(platformId) + '" data-day-date="' + escapeHtml(date) + '"' +
      ' data-worst="' + worst + '" data-coverage="' + coverage + '" data-samples="' + samples + '" data-incidents="' + incidents + '"' +
      ' aria-haspopup="dialog" aria-label="' + escapeHtml(aria) + '"></button>';
  }

  function renderHistory() {
    if (!state.history || !state.history.days.length) {
      main.innerHTML =
        '<section class="history-view" aria-labelledby="history-title">' +
          '<nav class="crumbs" aria-label="面包屑"><a class="back-link" href="#/">' + ICON.arrowLeft + '返回总览</a></nav>' +
          '<div class="view-head"><div class="view-head-main">' +
            '<span class="eyebrow">30 DAY MATRIX <span class="eyebrow-sep" aria-hidden="true">/</span> 观测矩阵</span>' +
            '<h1 id="history-title" tabindex="-1" data-view-title>30 天状态轨迹</h1>' +
            '<p class="view-sub">按天取当日最差状态，日期按 UTC+8 切日。没有观测的日期显示为未知，绝不默认成正常。</p></div></div>' +
          renderWarnings() +
          '<div class="empty-state">' +
            emptyArt('history') +
            '<p class="empty-title">历史轨迹暂不可用</p>' +
            '<p class="empty-desc">history.json 未能加载或还没有生成。首屏状态不受影响。</p>' +
            '<button type="button" class="btn is-primary" data-action="retry">重新加载</button>' +
          '</div>' +
        '</section>';
      updateChrome();
      return;
    }

    var platforms = sortPlatforms(state.index.platforms);
    var days = state.history.days;
    var axisLabels = days.length
      ? [formatMonthDay(days[0]), formatMonthDay(days[Math.floor(days.length / 3)]), formatMonthDay(days[Math.floor(days.length * 2 / 3)]), formatMonthDay(days[days.length - 1])]
      : [];
    var rows = platforms.map(function (platform) {
      var row = state.history.platforms[platform.id];
      var cells = days.map(function (day) {
        var entry = row && row.days ? row.days[day] : null;
        return dayCellMarkup(platform.id, platform.name, day, entry || { coverage: 'none', worst: 'unknown', samples: 0, incidents: 0 }, '');
      }).join('');
      var status = platformStatusClass(platform);
      var subNote = row ? statusLabelFor(platform.status) : '无历史数据';
      return '<div class="history-row" data-history-platform="' + escapeHtml(platform.id) + '" data-status="' + status + '">' +
        '<div class="history-id">' +
          '<div class="history-name-line">' +
            '<span class="status-dot" data-status="' + status + '" aria-hidden="true"></span>' +
            '<a class="history-name" href="#/platform/' + encodeURIComponent(platform.id) + '">' + escapeHtml(platform.name) + '</a>' +
          '</div>' +
          '<div class="history-sub"><span>' + escapeHtml(categoryName(platform.category)) + '</span>' +
            '<span class="sep" aria-hidden="true">·</span><span class="status-text">' + escapeHtml(subNote) + '</span></div>' +
        '</div>' +
        '<div class="history-days" style="grid-template-columns:repeat(' + days.length + ',minmax(0,1fr))" role="group" aria-label="' + escapeHtml(platform.name) + ' 30 天状态轨迹">' + cells + '</div>' +
      '</div>';
    }).join('');

    main.innerHTML =
      '<section class="history-view" aria-labelledby="history-title">' +
        '<nav class="crumbs" aria-label="面包屑"><a class="back-link" href="#/">' + ICON.arrowLeft + '返回总览</a></nav>' +
        '<div class="view-head">' +
          '<div class="view-head-main">' +
            '<span class="eyebrow">30 DAY MATRIX <span class="eyebrow-sep" aria-hidden="true">/</span> 观测矩阵</span>' +
            '<h1 id="history-title" tabindex="-1" data-view-title>30 天状态轨迹</h1>' +
            '<p class="view-sub">每行一家平台、每天一格，按当日最差状态着色；日期按 UTC+8 切日。' +
              '灰色斜纹表示当日没有观测，点击任意日期查看覆盖与事件。</p></div>' +
          '<div class="view-head-meta">' +
            '<span><b class="mono">' + platforms.length + '</b> 家平台</span>' +
            '<span><b class="mono">' + days.length + '</b> 天窗口</span>' +
            '<span>生成于 <b class="mono">' + escapeHtml(state.history.generatedAt ? formatDateTime(state.history.generatedAt) : '—') + '</b></span>' +
          '</div>' +
        '</div>' +
        renderWarnings() +
        '<section class="panel history-panel" aria-label="30 天状态矩阵">' +
          renderHistoryLegend() +
          '<div class="history-axis"><div class="history-axis-labels">' +
            axisLabels.map(function (label) { return '<span>' + escapeHtml(label) + '</span>'; }).join('') +
          '</div></div>' +
          '<div class="history-rows">' + rows + '</div>' +
        '</section>' +
      '</section>';

    var rowMissing = platforms.length - Object.keys(state.history.platforms).filter(function (id) {
      return platforms.some(function (platform) { return platform.id === id; });
    }).length;
    if (rowMissing > 0) {
      var note = document.createElement('p');
      note.className = 'history-note';
      note.textContent = rowMissing + ' 家平台在历史数据中没有记录，整天显示为无观测。';
      var panel = $('.history-panel', main);
      if (panel) panel.appendChild(note);
    }

    if (state.route.day) {
      var key = state.route.day.platformId + '|' + state.route.day.date;
      if (!state.dayDialog || state.dayDialogKey !== key) {
        openDayDetail(state.route.day.platformId, state.route.day.date, { push: false });
      }
    }
  }

  function renderHistoryLegend() {
    var statuses = ['operational', 'degraded', 'partial_outage', 'major_outage', 'maintenance', 'blocked', 'unknown'];
    var items = statuses.map(function (status) {
      var swatchClass = status === 'blocked' ? 'legend-swatch is-blocked' : 'legend-swatch';
      return '<span class="legend-item"><span class="' + swatchClass + '" data-status="' + status + '" aria-hidden="true"></span>' +
        '<span class="legend-label">' + escapeHtml(STATUS[status].short) + '</span></span>';
    }).join('');
    return '<div class="history-legend" aria-label="状态与覆盖图例">' +
      '<span class="legend-kicker" aria-hidden="true">LEGEND</span>' + items +
      '<span class="legend-divider" aria-hidden="true"></span>' +
      '<span class="legend-item"><span class="legend-swatch is-partial" data-status="operational" aria-hidden="true"></span>' +
        '<span class="legend-label">采样不完整（淡色）</span></span>' +
      '<span class="legend-item"><span class="legend-swatch is-none" aria-hidden="true"></span>' +
        '<span class="legend-label">无观测（未知）</span></span>' +
    '</div>';
  }

  /* ------------------------------------------------------------------ */
  /* Day dialog                                                         */
  /* ------------------------------------------------------------------ */

  function openDayDetail(platformId, date, options) {
    if (!isIsoDate(date)) return;
    var opts = options || {};
    hideTooltip();
    if (state.dayDialog) forceCloseDayDialog();
    var platform = getPlatformSummary(platformId);
    var detail = state.snapshotById.get(platformId);
    var name = platform ? platform.name : detail ? detail.name : platformId;
    var entry = dayEntry(platformId, date);
    var hasHistory = !!state.history;
    var coverage = hasHistory ? (entry ? entry.coverage : 'none') : 'unavailable';
    var worst = hasHistory && coverage !== 'none' ? normalizeStatus(entry.worst) : 'unknown';
    var events = incidentsForDay(platformId, date);
    var dialog = document.createElement('dialog');
    dialog.className = 'day-dialog';
    dialog.setAttribute('aria-labelledby', 'day-dialog-title');
    dialog.innerHTML = renderDayDialogContent(name, platformId, date, coverage, worst, entry, events);
    document.body.appendChild(dialog);
    state.dayDialog = dialog;
    state.dayDialogKey = platformId + '|' + date;
    state.dayDialogOrigin = { platformId: platformId, date: date };

    var targetHash = dayHash(platformId, date);
    if (opts.push && window.location.hash !== targetHash) {
      try { history.pushState(null, '', targetHash); } catch (error) { window.location.hash = targetHash; }
      state.route = { name: 'history', day: { platformId: platformId, date: date } };
    }

    dialog.addEventListener('click', function (event) {
      if (event.target === dialog) {
        dialog.close();
        return;
      }
      var closeButton = event.target.closest('[data-action="close-day"]');
      if (closeButton) dialog.close();
    });
    dialog.addEventListener('close', function () {
      handleDayDialogClosed(dialog, platformId, date);
    });
    dialog.showModal();
    document.documentElement.classList.add('dialog-open');
    setActiveNav();
    var title = document.getElementById('day-dialog-title');
    if (title) title.focus({ preventScroll: true });
  }

  function renderDayDialogContent(name, platformId, date, coverage, worst, entry, events) {
    var samples = entry ? entry.samples : 0;
    var eventCount = events === null ? '—' : events.length;
    var statusDisplay = coverage === 'none' || coverage === 'unavailable' ? 'unknown' : worst;
    var coverageClass = coverage === 'unavailable' ? 'none' : coverage;
    var note = '';
    if (coverage === 'unavailable') {
      note = '历史数据未能加载，无法判断当日覆盖情况。';
    } else if (coverage === 'none') {
      note = '当日没有采集记录，状态显示为未知。灰色斜纹格子不代表正常。';
    } else if (coverage === 'partial') {
      note = '当日采样不完整（' + samples + ' 次），颜色只作参考。';
    } else {
      note = '当日覆盖完整（' + samples + ' 次采样）。';
    }

    var eventMarkup;
    if (events === null) {
      eventMarkup = '<p class="dialog-empty">事件账本未能加载，无法列出当日事件。</p>';
    } else if (!events.length) {
      eventMarkup = '<p class="dialog-empty">当日没有事件记录。</p>';
    } else {
      eventMarkup = '<ul class="dialog-events">' + events.slice(0, 10).map(function (incident) {
        var title = incident.url
          ? '<a href="' + escapeHtml(incident.url) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(incident.title) + '</a>'
          : '<span>' + escapeHtml(incident.title) + '</span>';
        var dayUpdates = incident.updates.filter(function (update) {
          return dateKeyFromIso(update.at) === date;
        });
        var updatesMarkup = dayUpdates.length
          ? '<ol class="timeline-updates">' + dayUpdates.map(renderUpdateItem).join('') + '</ol>'
          : '';
        return '<li class="dialog-event">' +
          '<div class="timeline-title">' + title + '</div>' +
          '<div class="incident-chips">' + impactChip(incident.impact) + incidentStatusChip(incident.status) + '</div>' +
          '<div class="incident-meta">' +
            '<span>开始 <span class="mono">' + escapeHtml(formatShortDateTime(incident.startedAt)) + '</span></span>' +
            (incident.resolvedAt ? '<span>解决 <span class="mono">' + escapeHtml(formatShortDateTime(incident.resolvedAt)) + '</span></span>' : '') +
            '<span>更新 <span class="mono">' + escapeHtml(formatShortDateTime(incident.updatedAt)) + '</span></span>' +
          '</div>' + updatesMarkup +
        '</li>';
      }).join('') + '</ul>';
      if (events.length > 10) {
        eventMarkup += '<p class="dialog-empty">仅显示前 10 起事件，共 ' + events.length + ' 起。</p>';
      }
    }

    return '<div class="dialog-head">' +
        '<div><div class="dialog-eyebrow">当日详情 · 30 天轨迹</div>' +
          '<h2 id="day-dialog-title" tabindex="-1">' + escapeHtml(name) + ' <span class="mono">' + escapeHtml(date) + '</span></h2>' +
          '<div class="dialog-head-sub">' + escapeHtml(formatDayLabel(date)) + '</div></div>' +
        '<button type="button" class="dialog-close" data-action="close-day" aria-label="关闭当日详情">' + ICON.close + '</button>' +
      '</div>' +
      '<div class="dialog-stats">' +
        '<div class="dialog-stat"><div class="dt">最差状态</div><div class="dd">' +
          statusBadge(statusDisplay, { label: coverage === 'none' ? '数据未知' : statusLabelFor(statusDisplay), size: 'small' }) + '</div></div>' +
        '<div class="dialog-stat"><div class="dt">覆盖情况</div><div class="dd">' +
          '<span class="chip coverage-chip" data-coverage="' + coverageClass + '">' + escapeHtml(COVERAGE[coverage] || '覆盖数据不可用') + '</span></div></div>' +
        '<div class="dialog-stat"><div class="dt">采样次数</div><div class="dd mono">' + escapeHtml(samples) + '</div></div>' +
        '<div class="dialog-stat"><div class="dt">当日事件</div><div class="dd mono">' + escapeHtml(eventCount) + '</div></div>' +
      '</div>' +
      '<div class="dialog-body">' +
        '<div class="dialog-note">' + ICON.info + '<span>' + escapeHtml(note) + '</span></div>' +
        '<h3 class="dialog-section-title"><span>事件列表</span><span>按平台 + 日期筛选</span></h3>' +
        eventMarkup +
      '</div>' +
      '<div class="dialog-foot">' +
        '<span class="dialog-foot-note">Esc 或点击空白处关闭</span>' +
        '<div class="dialog-foot-actions">' +
          '<a class="btn" href="#/platform/' + encodeURIComponent(platformId) + '">平台详情</a>' +
          '<button type="button" class="btn" data-action="close-day">关闭</button>' +
        '</div>' +
      '</div>';
  }

  function incidentsForDay(platformId, date) {
    if (!state.incidents) return null;
    var incidents = state.incidentsByPlatform.get(platformId) || [];
    return incidents.filter(function (incident) {
      var keys = [dateKeyFromIso(incident.startedAt), dateKeyFromIso(incident.updatedAt), dateKeyFromIso(incident.resolvedAt)];
      incident.updates.forEach(function (update) { keys.push(dateKeyFromIso(update.at)); });
      return keys.indexOf(date) !== -1;
    });
  }

  function handleDayDialogClosed(dialog, platformId, date) {
    dialog.remove();
    document.documentElement.classList.remove('dialog-open');
    if (state.dayDialog !== dialog) return;
    state.dayDialog = null;
    var currentRoute = parseRoute();
    var stillOnDay = currentRoute.name === 'history' && currentRoute.day &&
      currentRoute.day.platformId === platformId && currentRoute.day.date === date;
    if (stillOnDay) {
      try { window.history.replaceState(null, '', '#/history'); } catch (error) { window.location.hash = '#/history'; }
      state.route = parseRoute();
      setActiveNav();
    }
    state.dayDialogOrigin = null;
    var target = null;
    $all('[data-day-platform]', main).some(function (cell) {
      if (cell.getAttribute('data-day-platform') === platformId && cell.getAttribute('data-day-date') === date) {
        target = cell;
        return true;
      }
    });
    if (target && stillOnDay) target.focus();
  }

  function forceCloseDayDialog() {
    var dialog = state.dayDialog;
    if (!dialog) return;
    state.dayDialog = null;
    try { dialog.close(); } catch (error) { /* ignore */ }
    dialog.remove();
    document.documentElement.classList.remove('dialog-open');
    state.dayDialogOrigin = null;
  }

  /* ------------------------------------------------------------------ */
  /* Tooltip & toast                                                    */
  /* ------------------------------------------------------------------ */

  function showDayTooltip(cell, x, y) {
    if (!tooltipEl) return;
    var platformId = cell.getAttribute('data-day-platform');
    var date = cell.getAttribute('data-day-date');
    var platform = getPlatformSummary(platformId);
    var name = platform ? platform.name : platformId;
    var entry = dayEntry(platformId, date);
    var coverage = entry ? entry.coverage : 'none';
    var worst = coverage === 'none' ? 'unknown' : normalizeStatus(entry.worst);
    var samples = entry ? entry.samples : 0;
    var incidents = entry ? entry.incidents : 0;
    var lines = [
      '<strong>' + escapeHtml(name) + ' · ' + escapeHtml(date) + '</strong>',
      '<div class="tip-line">覆盖：<span class="mono">' + escapeHtml(COVERAGE[coverage]) + '</span></div>'
    ];
    if (coverage === 'none') {
      lines.push('<div class="tip-line">状态：<span class="mono">未知（无观测）</span></div>');
    } else {
      lines.push('<div class="tip-line">最差：<span class="mono">' + escapeHtml(statusLabelFor(worst)) + '</span></div>');
      lines.push('<div class="tip-line">采样：<span class="mono">' + samples + '</span> 次</div>');
    }
    if (incidents) lines.push('<div class="tip-line">事件：<span class="mono">' + incidents + '</span> 起</div>');
    tooltipEl.innerHTML = lines.join('');
    tooltipEl.hidden = false;
    var rect = tooltipEl.getBoundingClientRect();
    var left = x + 12;
    var top = y + 16;
    if (left + rect.width > window.innerWidth - 8) left = x - rect.width - 12;
    if (top + rect.height > window.innerHeight - 8) top = y - rect.height - 14;
    left = Math.max(8, Math.min(left, window.innerWidth - rect.width - 8));
    top = Math.max(8, top);
    tooltipEl.style.left = left + 'px';
    tooltipEl.style.top = top + 'px';
  }

  function showTooltipForFocus(cell) {
    var rect = cell.getBoundingClientRect();
    showDayTooltip(cell, rect.left + rect.width / 2, rect.top);
  }

  function hideTooltip() {
    if (tooltipEl) tooltipEl.hidden = true;
  }

  function bindTooltip() {
    document.addEventListener('pointerover', function (event) {
      var cell = event.target.closest && event.target.closest('[data-tip="day"]');
      if (!cell) return;
      if (event.relatedTarget && cell.contains(event.relatedTarget)) return;
      showDayTooltip(cell, event.clientX, event.clientY);
    });
    document.addEventListener('pointerout', function (event) {
      var cell = event.target.closest && event.target.closest('[data-tip="day"]');
      if (!cell) return;
      if (event.relatedTarget && cell.contains(event.relatedTarget)) return;
      hideTooltip();
    });
    document.addEventListener('focusin', function (event) {
      var cell = event.target.closest && event.target.closest('[data-tip="day"]');
      if (cell) showTooltipForFocus(cell);
    });
    document.addEventListener('focusout', function (event) {
      if (event.target.closest && event.target.closest('[data-tip="day"]')) hideTooltip();
    });
    window.addEventListener('scroll', hideTooltip, true);
    window.addEventListener('resize', hideTooltip);
  }

  function showToast(message, isError) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.classList.toggle('is-error', !!isError);
    toastEl.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.hidden = true;
    }, 5200);
  }

  /* ------------------------------------------------------------------ */
  /* Empty-state art                                                    */
  /* ------------------------------------------------------------------ */

  function emptyArt(kind) {
    if (kind === 'error') {
      return '<svg class="empty-art" viewBox="0 0 120 84" width="120" height="84" fill="none" aria-hidden="true">' +
        '<path d="M60 13 101 70H19Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round" opacity=".55"/>' +
        '<path d="M60 33v18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" opacity=".8"/>' +
        '<circle cx="60" cy="61" r="2.4" fill="currentColor" opacity=".75"/>' +
        '<path d="M8 74h104" stroke="currentColor" stroke-width="1" opacity=".18"/></svg>';
    }
    if (kind === 'history') {
      return '<svg class="empty-art" viewBox="0 0 140 84" width="140" height="84" fill="none" aria-hidden="true">' +
        '<g opacity=".3">' +
          '<rect x="13" y="18" width="12" height="30" rx="2" stroke="currentColor"/>' +
          '<rect x="29" y="26" width="12" height="22" rx="2" stroke="currentColor"/>' +
          '<rect x="45" y="14" width="12" height="34" rx="2" stroke="currentColor"/>' +
          '<rect x="61" y="30" width="12" height="18" rx="2" stroke="currentColor"/>' +
          '<rect x="77" y="20" width="12" height="28" rx="2" stroke="currentColor" stroke-dasharray="3 2"/>' +
          '<rect x="93" y="24" width="12" height="24" rx="2" stroke="currentColor"/>' +
        '</g>' +
        '<path d="M10 52h106" stroke="currentColor" stroke-width="1" opacity=".35"/>' +
        '<path d="M112 14v26m0 0-7-7m7 7 7-7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" opacity=".5"/></svg>';
    }
    if (kind === 'empty') {
      return '<svg class="empty-art" viewBox="0 0 120 84" width="120" height="84" fill="none" aria-hidden="true">' +
        '<rect x="19" y="17" width="82" height="50" rx="6" stroke="currentColor" stroke-width="1.6" opacity=".4"/>' +
        '<path d="M19 31h82" stroke="currentColor" opacity=".3"/>' +
        '<circle cx="28" cy="24" r="1.7" fill="currentColor" opacity=".4"/>' +
        '<circle cx="34" cy="24" r="1.7" fill="currentColor" opacity=".4"/>' +
        '<circle cx="40" cy="24" r="1.7" fill="currentColor" opacity=".4"/>' +
        '<path d="M39 62v-9m13 9v-15m13 15v-6m13 6v-19m13 19v-11" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" opacity=".35"/></svg>';
    }
    return '<svg class="empty-art" viewBox="0 0 120 84" width="120" height="84" fill="none" aria-hidden="true">' +
      '<g opacity=".33">' +
        '<rect x="15" y="15" width="26" height="12" rx="2.5" stroke="currentColor"/>' +
        '<rect x="47" y="15" width="26" height="12" rx="2.5" stroke="currentColor"/>' +
        '<rect x="15" y="33" width="58" height="8" rx="2" fill="currentColor" opacity=".15"/>' +
        '<rect x="15" y="47" width="36" height="7" rx="2" fill="currentColor" opacity=".12"/>' +
        '<rect x="15" y="60" width="49" height="7" rx="2" fill="currentColor" opacity=".1"/>' +
      '</g>' +
      '<circle cx="76" cy="48" r="18" stroke="currentColor" stroke-width="2" opacity=".8"/>' +
      '<path d="m89 61 12 12" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" opacity=".75"/>' +
      '<path d="m69 48 5 5 10-11" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity=".4"/></svg>';
  }

  /* ------------------------------------------------------------------ */
  /* Events                                                             */
  /* ------------------------------------------------------------------ */

  function onMainClick(event) {
    var target = event.target;
    var action = target.closest && target.closest('[data-action]');
    if (action) {
      var actionName = action.getAttribute('data-action');
      if (actionName === 'retry') { retryLoad(); return; }
      if (actionName === 'clear-search') { setQuery(''); var input = document.getElementById('search-input'); if (input) input.focus(); return; }
      if (actionName === 'clear-filters') { clearFilters(); return; }
      if (actionName === 'back') { event.preventDefault(); closeDetail(); return; }
    }

    var card = target.closest && target.closest('.platform-card');
    if (card) {
      openPlatform(card.getAttribute('data-platform-id'));
      return;
    }

    var day = target.closest && target.closest('[data-day-platform]');
    if (day) {
      var platformId = day.getAttribute('data-day-platform');
      var date = day.getAttribute('data-day-date');
      if (state.route.name === 'detail') {
        window.location.hash = dayHash(platformId, date);
      } else {
        openDayDetail(platformId, date, { push: true });
      }
      return;
    }

    var categoryButton = target.closest && target.closest('[data-filter-category]');
    if (categoryButton) {
      state.category = categoryButton.getAttribute('data-filter-category');
      applyFilters();
      return;
    }
    var statusButton = target.closest && target.closest('[data-filter-status]');
    if (statusButton) {
      state.statusFilter = statusButton.getAttribute('data-filter-status');
      applyFilters();
    }
  }

  function onMainKeydown(event) {
    var card = event.target.closest && event.target.closest('.platform-card');
    if (!card || event.target !== card) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openPlatform(card.getAttribute('data-platform-id'));
    }
  }

  function onMainInput(event) {
    if (event.target && event.target.id === 'search-input') {
      state.query = event.target.value;
      applyFilters();
      var clear = document.getElementById('search-clear');
      if (clear) clear.hidden = !state.query;
    }
  }

  function bindGlobalEvents() {
    if (state.eventsBound) return;
    state.eventsBound = true;
    main = document.getElementById('main');
    tooltipEl = document.getElementById('tooltip');
    toastEl = document.getElementById('toast');
    if (tooltipEl) {
      tooltipEl.setAttribute('aria-hidden', 'true');
    }
    main.addEventListener('click', onMainClick);
    main.addEventListener('keydown', onMainKeydown);
    main.addEventListener('input', onMainInput);
    window.addEventListener('hashchange', onHashChange);
    document.addEventListener('keydown', onGlobalKeydown);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', function () { pollOnce('online'); });
    bindTooltip();
    bindTheme();
    var liveRegion = document.createElement('div');
    liveRegion.id = 'live-region';
    liveRegion.className = 'sr-only';
    liveRegion.setAttribute('role', 'status');
    liveRegion.setAttribute('aria-live', 'polite');
    document.body.appendChild(liveRegion);
  }

  function syncMastheadHeight() {
    var masthead = document.getElementById('masthead');
    if (!masthead) return;
    document.documentElement.style.setProperty('--masthead-h', masthead.offsetHeight + 'px');
  }

  function boot() {
    main = document.getElementById('main');
    tooltipEl = document.getElementById('tooltip');
    toastEl = document.getElementById('toast');
    applyTheme(getThemeMode(), false);
    syncMastheadHeight();
    window.addEventListener('resize', syncMastheadHeight);
    if (typeof ResizeObserver === 'function' && document.getElementById('masthead')) {
      new ResizeObserver(syncMastheadHeight).observe(document.getElementById('masthead'));
    }
    bindGlobalEvents();
    state.route = parseRoute();
    setActiveNav();
    updateDocumentTitle();
    startPolling();
    loadInitial();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();