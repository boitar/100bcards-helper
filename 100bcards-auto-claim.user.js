// ==UserScript==
// @name         1000亿分之一 - 卡包助手（自动领包/开包/倍速/通知/统计/存档迁移）
// @name:en      100B Cards Helper (Auto Claim/Open, 1x-8x Speed, Pull Alerts, Luck Stats & Save Migration)
// @namespace    https://github.com/boitar/100bcards-helper
// @version      1.3
// @description  独立控制自动领包与自动开包，支持 1x-8x 开包倍速与 SSR/UR 出货桌面通知，精确统计各稀有度概率与欧非评分，记录高稀抽出明细，并支持跨设备存档导出与安全导入迁移。
// @description:en Independent auto-claim and auto-open toggles, 1x-8x pack opening speedup, SSR/UR desktop notifications, calibrated 0-100 luck index, high-rarity pull ledger, and safe cross-browser save migration for 100bcards.com.
// @author       m1yuu
// @license      MIT
// @homepageURL  https://github.com/boitar/100bcards-helper
// @supportURL   https://github.com/boitar/100bcards-helper/issues
// @match        https://100bcards.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  // ============================================================================
  // 1. Constants & Storage Keys
  // ============================================================================
  const SCRIPT_VERSION = '1.3';
  const LUCK_ALGO_VERSION = 1;
  const BASIC_PACK_KEY = 'base:1';
  const GAME_SAVE_KEY = 'human-archive-pixel-2';
  const GAME_LANG_KEY = 'archive-lang';

  const CLAIM_ENABLED_KEY = '100bcards:auto-claim:enabled';
  const OPEN_ENABLED_KEY = '100bcards:auto-open:enabled';
  const AUTO_OPEN_KINDS_KEY = '100bcards:auto-open:kinds';
  const STATS_KEY = '100bcards:stats:v1';
  const UI_COLLAPSED_KEY = '100bcards:ui:collapsed';
  const SPEED_RATE_KEY = '100bcards:speed:rate';
  const NOTIFY_MODE_KEY = '100bcards:notify:mode';
  const IMPORT_BACKUP_KEY = '100bcards:import-backup';

  const SCRIPT_EXPORT_KEYS = [
    CLAIM_ENABLED_KEY,
    OPEN_ENABLED_KEY,
    AUTO_OPEN_KINDS_KEY,
    STATS_KEY,
    UI_COLLAPSED_KEY,
    SPEED_RATE_KEY,
    NOTIFY_MODE_KEY,
  ];

  const HOOK_FLAG = Symbol.for('100bcards.helper.v11.setItemHooked');
  const SPEED_HOOK_FLAG = Symbol.for('100bcards.helper.v11.speedHooked');
  const MANUAL_ONLY_KINDS = new Set(['past', 'namesake']);
  const SPEED_RATES = [1, 2, 4, 8];
  const VALID_NOTIFY_MODES = new Set(['off', 'ssr', 'ur']);

  const UR_FLAVOR_LINES = Object.freeze([
    '千亿分之一的聚光灯打在你身上了，快回来膜拜这位满级人类！',
    '彩光撕裂卡包！全人类历史名人堂刚才震动了一下。',
    '欧皇降临现场！这张至臻卡足以让你在人类图鉴里横着走。',
    '至臻出货警报！非酋之神已连夜撤出本机浏览器。',
    '历史长河里捞出一颗最亮的星，快切回页面欣赏虹光特效！',
    '这一发直接抽穿概率表天花板，建议立刻截图留念。',
    '十万中无一的奇迹撞进怀里了，今天的运气余额请妥善保管！',
    '千亿人海里精准锁定的传奇档案，速回主页收编入册！',
  ]);

  const SSR_FLAVOR_LINES = Object.freeze([
    '金光一闪，狠人驾到！一张高分极稀有档案已经落袋。',
    '手感正在发烫，这张金卡含金量十足，快回来检阅一下。',
    '人群中万中挑一的闪耀角色已被捕获，欧气指数稳步飙升！',
    '咔嚓一声开出金色传说，这波绝对不亏！',
    '历史长河里又捞到一位大人物，快切回来看看 Ta 的天赋雷达。',
    '金光漫出卡包口啦，今天的抽卡运势明显偏向你这边。',
    '极稀有档案成功入库，离全图鉴又近了一大步！',
    '好家伙，金卡自己送上门来了，顺手点个收藏不过分吧？',
  ]);

  const POLL_INTERVAL_MS = 1800;
  const CLAIM_DELAY_MS = 650;
  const RETURN_DELAY_MS = 900;
  const CHEST_WAIT_MS = 7000;
  const LEVEL_DIALOG_DELAY_MS = 1200;
  const OPEN_WAIT_MS = 1200;
  const OPEN_TIMEOUT_MS = 30000;
  const SWITCH_TIMEOUT_MS = 5000;
  const EMPTY_MARKET_COOLDOWN_MS = 20000;

  const MAX_HIGH_RECORDS = 1000;
  const TRIM_HIGH_RECORDS = 500;
  const MAX_IMPORT_BYTES = 20 * 1024 * 1024;
  const CARD_KEY_RE = /^\d{1,12}:\d{1,4}$/;

  const RARITY_KEYS = ['N', 'R', 'SR', 'SSR', 'UR'];
  const RARITY_LABELS = ['常见', '稀有', '超稀有', '极稀有', '至臻'];
  const DEFAULT_TIER_EXP = Object.freeze([1, 2, 4, 8, 16]);
  const LEGACY_EXP_TO_TIER = Object.freeze({ 1: 0, 2: 1, 5: 2, 10: 3, 50: 4 });
  let cachedTierExp = null;
  let cachedExpToTier = null;

  function buildExpToTierMap(expArr) {
    const map = Object.create(null);
    for (let i = 0; i < expArr.length; i += 1) {
      map[expArr[i]] = i;
    }
    return map;
  }

  const DEFAULT_EXP_TO_TIER = buildExpToTierMap(DEFAULT_TIER_EXP);

  function getTierExpConfig() {
    if (cachedTierExp && cachedExpToTier) {
      return { exp: cachedTierExp, toTier: cachedExpToTier, detected: true };
    }
    if (typeof document !== 'undefined' && document.scripts) {
      const scripts = [...document.scripts];
      for (let i = 0; i < scripts.length; i += 1) {
        const src = scripts[i].textContent || '';
        if (!src || !src.includes('LEVEL_CHARGE')) continue;
        const m = src.match(
          /\bLEVEL_CHARGE\s*=\s*\[\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\]/
        );
        if (m) {
          const parsed = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])];
          if (parsed.every(n => Number.isSafeInteger(n) && n > 0)) {
            cachedTierExp = parsed;
            cachedExpToTier = buildExpToTierMap(parsed);
            return { exp: cachedTierExp, toTier: cachedExpToTier, detected: true };
          }
        }
      }
    }
    return { exp: DEFAULT_TIER_EXP, toTier: DEFAULT_EXP_TO_TIER, detected: false };
  }

  // Exact luck evaluation constants
  const LUCK_ALPHA = 1.35;
  const LUCK_M0 = 8;
  const LUCK_K = 2.3;

  // Per-pack-pool categories (1-to-1 with probability rules)
  const PACK_BUCKETS = Object.freeze([
    { key: 'ordinary', label: '普通包', hint: '随开包时等级动态缩放（基础/地区/年代/主题包）' },
    { key: 'rare', label: '稀有/十连', hint: '保底 R 以上，无 N（稀有包/稀有国家包/超大稀有包）' },
    { key: 'superRare', label: '超稀有', hint: '保底 SR 以上，无 N/R' },
    { key: 'famous', label: '名人包', hint: '保底 R 以上，无 N（约 65% SSR / 1% UR）' },
    { key: 'goldFamous', label: '黄金名人', hint: '保底 SSR，95% SSR / 5% UR' },
    { key: 'gold', label: '黄金包', hint: '固定 100% SSR（无保底 UR 时不计入欧非波动）' },
    { key: 'name', label: '前世/同名', hint: '固定权重池（前世回忆包/同名之缘包）' },
  ]);
  const PACK_BUCKET_KEYS = Object.freeze(PACK_BUCKETS.map(item => item.key));
  const PACK_BUCKET_MAP = Object.freeze(
    PACK_BUCKETS.reduce((acc, item) => {
      acc[item.key] = item;
      return acc;
    }, Object.create(null))
  );
  const ORDINARY_BIN_KEY_RE = /^lv\d+p?$/;
  const MAX_ORDINARY_BINS = 40;

  // Exact game probability tables
  const LEVEL_START = [40000, 10000, 400, 20, 1];
  const LEVEL_FULL = [1000, 500, 100, 10, 1];
  const LEVEL_NORM = 1 - Math.exp(-0.045 * 99);
  const HIGH_LEVEL_TARGETS = Object.freeze({ 2: 0.1, 3: 0.01, 4: 0.001 });

  const FAMOUS_PROBS = Object.freeze({
    goldFamous: [0, 0, 0, 0.95, 0.05],
    famous: [0, 0.028542, 0.306038, 0.655419, 0.01],
    europeFamous: [0, 0.031845, 0.301589, 0.656566, 0.01],
    asiaFamous: [0, 0.026536, 0.269443, 0.694021, 0.01],
    americasFamous: [0, 0.017217, 0.335739, 0.637043, 0.01],
  });

  const STATIC_RARE_PROBS = normalizeWeights([0, 500, 100, 10, 1]);
  const STATIC_SR_PROBS = normalizeWeights([0, 0, 100, 10, 1]);
  const STATIC_NAME_PROBS = normalizeWeights([1222, 500, 100, 10, 1]);

  const FALLBACK_PACK_NAMES = Object.freeze({
    base: '基础包',
    rare: '稀有包',
    superRare: '超稀有包',
    gold: '黄金包',
    mega: '十连包',
    famous: '名人包',
    goldFamous: '黄金名人包',
    europeFamous: '欧洲名人包',
    asiaFamous: '亚洲名人包',
    americasFamous: '美洲名人包',
    past: '前世包',
    namesake: '同名包',
  });

  // ============================================================================
  // 2. Original Storage & Timing Primitives + Utility Helpers
  // ============================================================================
  const storageProto =
    typeof Storage !== 'undefined' && Storage && Storage.prototype
      ? Storage.prototype
      : null;
  const origSetItem =
    storageProto && typeof storageProto.setItem === 'function'
      ? storageProto.setItem
      : null;
  const origGetItem =
    storageProto && typeof storageProto.getItem === 'function'
      ? storageProto.getItem
      : null;

  // Capture ALL native timing primitives at document-start BEFORE hooking
  const origSetTimeout =
    typeof window !== 'undefined' && typeof window.setTimeout === 'function'
      ? window.setTimeout.bind(window)
      : setTimeout;
  const origClearTimeout =
    typeof window !== 'undefined' && typeof window.clearTimeout === 'function'
      ? window.clearTimeout.bind(window)
      : clearTimeout;
  const origSetInterval =
    typeof window !== 'undefined' && typeof window.setInterval === 'function'
      ? window.setInterval.bind(window)
      : setInterval;
  const origClearInterval =
    typeof window !== 'undefined' && typeof window.clearInterval === 'function'
      ? window.clearInterval.bind(window)
      : clearInterval;

  const perfProto =
    typeof Performance !== 'undefined' && Performance && Performance.prototype
      ? Performance.prototype
      : null;
  const perfTarget =
    typeof window !== 'undefined' && window.performance
      ? window.performance
      : typeof performance !== 'undefined'
        ? performance
        : null;
  const perfIsInstance =
    Boolean(perfProto && perfTarget) &&
    Object.prototype.isPrototypeOf.call(perfProto, perfTarget);
  const origPerfNowProto =
    perfIsInstance && typeof perfProto.now === 'function' ? perfProto.now : null;
  const origPerfNowOwn =
    perfTarget &&
    Object.prototype.hasOwnProperty.call(perfTarget, 'now') &&
    typeof perfTarget.now === 'function'
      ? perfTarget.now.bind(perfTarget)
      : null;
  const origPerfNowBound =
    perfTarget && typeof perfTarget.now === 'function'
      ? perfTarget.now.bind(perfTarget)
      : null;
  const origPerfNow = origPerfNowOwn || origPerfNowProto || origPerfNowBound;

  const origRAF =
    typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
      ? window.requestAnimationFrame.bind(window)
      : null;
  const elemProto =
    typeof Element !== 'undefined' && Element && Element.prototype
      ? Element.prototype
      : null;
  const origAnimate =
    elemProto && typeof elemProto.animate === 'function'
      ? elemProto.animate
      : null;

  function readRealPerfNow() {
    try {
      if (origPerfNowOwn) return origPerfNowOwn();
      if (origPerfNowProto && perfTarget) return origPerfNowProto.call(perfTarget);
      if (origPerfNowBound) return origPerfNowBound();
    } catch {
      // Fallback below
    }
    return Date.now();
  }

  function getLocalStorage() {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  }

  function isLocalStorageInstance(ctx) {
    try {
      return Boolean(ctx) && ctx === window.localStorage;
    } catch {
      return false;
    }
  }

  function safeGetItem(key) {
    const ls = getLocalStorage();
    if (!ls) return null;
    try {
      return origGetItem ? origGetItem.call(ls, key) : ls.getItem(key);
    } catch {
      return null;
    }
  }

  function safeSetItem(key, value) {
    const ls = getLocalStorage();
    if (!ls) return false;
    try {
      const str = String(value);
      if (origSetItem) origSetItem.call(ls, key, str);
      else ls.setItem(key, str);
      return true;
    } catch {
      return false;
    }
  }

  function isPlainObject(val) {
    return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
  }

  function deepClone(val) {
    return JSON.parse(JSON.stringify(val));
  }

  function clamp(n, min, max) {
    return Math.min(max, Math.max(min, n));
  }

  function normalizeWeights(w) {
    let sum = 0;
    for (let i = 0; i < w.length; i += 1) sum += w[i];
    if (!(sum > 0)) return [1, 0, 0, 0, 0];
    return w.map(x => x / sum);
  }

  function normId(raw) {
    const digits = String(raw || '').replace(/\D/g, '');
    if (!digits) return '';
    return digits.replace(/^0+/, '') || '0';
  }

  function formatSerial(id) {
    const str = String(id || '').replace(/\D/g, '');
    if (!str) return '';
    return str.length >= 11 ? str : str.padStart(11, '0');
  }

  function formatTimestamp(ts) {
    const d = new Date(Number(ts) || Date.now());
    if (Number.isNaN(d.getTime())) return '--';
    const pad = n => String(n).padStart(2, '0');
    return (
      `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
      `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
    );
  }

  function formatFileStamp(date = new Date()) {
    const pad = n => String(n).padStart(2, '0');
    return (
      `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
      `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
    );
  }

  function formatPct(value, digits = 2) {
    if (!Number.isFinite(value)) return '0.00%';
    return `${(value * 100).toFixed(digits)}%`;
  }

  function byteLengthOf(str) {
    try {
      if (typeof TextEncoder !== 'undefined') {
        return new TextEncoder().encode(str).length;
      }
      if (typeof Blob !== 'undefined') {
        return new Blob([str]).size;
      }
    } catch {
      // Fallback below
    }
    return str.length * 2;
  }

  // ============================================================================
  // 3. Probability Engine & 0-100 Luck Evaluation
  // ============================================================================
  function originalLevelWeights(lv) {
    const t = (1 - Math.exp(-0.045 * (lv - 1))) / LEVEL_NORM;
    return LEVEL_START.map((a, i) => Math.pow(a, 1 - t) * Math.pow(LEVEL_FULL[i], t));
  }

  const LEVEL_FULL_SHARE = normalizeWeights(LEVEL_FULL);
  const LEVEL_101_SHARE = normalizeWeights(originalLevelWeights(101));

  function levelProbs(lv) {
    const lvl = Math.max(1, Math.floor(Number(lv) || 1));
    if (lvl <= 100) {
      return normalizeWeights(originalLevelWeights(lvl));
    }
    const rare = normalizeWeights(originalLevelWeights(lvl))[1];
    const p = [0, rare, 0, 0, 0];
    for (const i of [2, 3, 4]) {
      const start = LEVEL_FULL_SHARE[i];
      const next = LEVEL_101_SHARE[i];
      const gap = HIGH_LEVEL_TARGETS[i] - start;
      const rate = Math.log1p(-(next - start) / gap);
      p[i] = start - gap * Math.expm1(rate * (lvl - 100));
    }
    p[0] = Math.max(0, 1 - rare - (p[2] + p[3] + p[4]));
    return normalizeWeights(p);
  }

  function computeCardExpectedProbs(ctx) {
    const packKind = String(ctx.packKind || 'base');
    const lv = Math.max(1, Math.floor(Number(ctx.lv) || 1));

    // 1. Fresh-account 1st pull (non-famous) is forced N
    if (
      ctx.cardIndex === 0 &&
      ctx.prevDraws === 0 &&
      ctx.prevKeysLen === 0 &&
      !FAMOUS_PROBS[packKind]
    ) {
      return [1, 0, 0, 0, 0];
    }

    // 2. Famous packs bypass level and all pity
    if (FAMOUS_PROBS[packKind]) {
      return normalizeWeights(FAMOUS_PROBS[packKind]);
    }

    let p;
    let isOrdinary = false;
    if (packKind === 'gold') {
      p = [0, 0, 0, 1, 0];
    } else if (packKind === 'superRare') {
      p = STATIC_SR_PROBS.slice();
    } else if (packKind === 'rare' || packKind === 'mega' || packKind.endsWith('Rare')) {
      p = STATIC_RARE_PROBS.slice();
    } else if (packKind === 'past' || packKind === 'namesake') {
      p = STATIC_NAME_PROBS.slice();
    } else {
      p = levelProbs(lv);
      isOrdinary = true;
    }

    // 3. Beginner pity (ordinary packs only, p[0] > 0)
    if (isOrdinary && p[0] > 0) {
      if (!ctx.pityOff && ctx.pityBoost > 0) {
        const d = Math.min(p[0], clamp(Number(ctx.pityBoost) || 0, 0, 0.8));
        p[0] -= d;
        p[1] += d;
      }
      if (!ctx.pitySROff && ctx.pitySRBoost > 0) {
        const d = Math.min(p[0], clamp(Number(ctx.pitySRBoost) || 0, 0, 0.5));
        p[0] -= d;
        p[2] += d;
      }
    }

    // 4. First-UR pity (non-famous, non-past, urPityLv >= 100 && urPity > 0)
    const urPityLv = Math.max(1, Math.floor(Number(ctx.urPityLv ?? lv) || 1));
    const urPity = Number(ctx.urPity) || 0;
    if (packKind !== 'past' && urPityLv >= 100 && urPity > 0) {
      const other = p[0] + p[1] + p[2] + p[3];
      if (other > 0) {
        const move = Math.min(other, urPity / 500);
        const scale = (other - move) / other;
        p[0] *= scale;
        p[1] *= scale;
        p[2] *= scale;
        p[3] *= scale;
        p[4] += move;
      }
    }

    return normalizeWeights(p);
  }

  function accumulateLuck(luckState, probs, realizedTier) {
    if (!Number.isInteger(realizedTier) || realizedTier < 0 || realizedTier > 4) return;
    const tail = [0, 0, 0, 0, 0];
    let running = 0;
    for (let i = 4; i >= 0; i -= 1) {
      running += probs[i];
      tail[i] = running;
    }

    const values = [0, 0, 0, 0, 0];
    for (let i = 0; i < 5; i += 1) {
      const s = clamp(tail[i], 1e-6, 1);
      const negLn = -Math.log(s);
      values[i] = negLn > 0 ? Math.pow(negLn, LUCK_ALPHA) : 0;
    }

    let mu = 0;
    for (let i = 0; i < 5; i += 1) {
      mu += probs[i] * values[i];
    }

    let variance = 0;
    for (let i = 0; i < 5; i += 1) {
      const diff = values[i] - mu;
      variance += probs[i] * diff * diff;
    }

    // Deterministic pulls (e.g. 100% SSR gold pack or fresh-account N) never distort luck
    if (!(variance > 1e-12)) return;

    luckState.sumDiff += values[realizedTier] - mu;
    luckState.sumVar += variance;
    luckState.nEff += 1;
  }

  function getLuckTierLabel(score) {
    if (score === null || !Number.isFinite(score)) return '暂未评估';
    if (score >= 85.0) return '天选欧皇';
    if (score >= 68.0) return '欧气盈门';
    if (score >= 55.0) return '微微偏欧';
    if (score >= 45.0) return '稳健居中';
    if (score >= 32.0) return '略微偏非';
    if (score >= 15.0) return '深度非酋';
    return '非酋之王';
  }

  function evaluateLuck(luckState) {
    const nEff = Number(luckState && luckState.nEff) || 0;
    const sumVar = Number(luckState && luckState.sumVar) || 0;
    const sumDiff = Number(luckState && luckState.sumDiff) || 0;
    if (nEff <= 0 || !(sumVar > 0)) {
      return { score: null, z: 0, nEff: 0, tier: '暂未评估' };
    }
    const effVar = sumVar * (1 + LUCK_M0 / nEff);
    if (!(effVar > 0)) {
      return { score: null, z: 0, nEff: 0, tier: '暂未评估' };
    }
    const z = sumDiff / Math.sqrt(effVar);
    if (!Number.isFinite(z)) {
      return { score: null, z: 0, nEff, tier: '暂未评估' };
    }
    const rawScore = 50 + 50 * Math.tanh(z / LUCK_K);
    const score = clamp(Math.round(rawScore * 10) / 10, 0, 100);
    return { score, z, nEff, tier: getLuckTierLabel(score) };
  }

  function getPackBucketKey(packKind) {
    const kind = String(packKind || 'base');
    if (kind === 'gold') return 'gold';
    if (kind === 'goldFamous') return 'goldFamous';
    if (FAMOUS_PROBS[kind]) return 'famous';
    if (kind === 'superRare') return 'superRare';
    if (kind === 'rare' || kind === 'mega' || kind.endsWith('Rare')) return 'rare';
    if (kind === 'past' || kind === 'namesake') return 'name';
    return 'ordinary';
  }

  function getOrdinaryLevelBinKey(lv) {
    const lvl = Math.max(1, Math.floor(Number(lv) || 1));
    if (lvl <= 100) {
      return `lv${Math.floor((lvl - 1) / 10) * 10 + 1}`;
    }
    if (lvl <= 200) return `lv${Math.floor(lvl / 25) * 25}`;
    if (lvl <= 500) return `lv${Math.floor(lvl / 50) * 50}`;
    if (lvl <= 1000) return `lv${Math.floor(lvl / 100) * 100}`;
    return 'lv1000p';
  }

  function accumulateBinLuck(luckState, counts, expectedCounts, cards) {
    if (!(cards > 0)) return;
    const rawProbs = [0, 0, 0, 0, 0];
    let sumP = 0;
    for (let i = 0; i < 5; i += 1) {
      const p = Math.max(0, Number(expectedCounts[i]) || 0) / cards;
      rawProbs[i] = p;
      sumP += p;
    }
    if (!(sumP > 0)) return;
    const probs = rawProbs.map(x => x / sumP);

    const tail = [0, 0, 0, 0, 0];
    let running = 0;
    for (let i = 4; i >= 0; i -= 1) {
      running += probs[i];
      tail[i] = running;
    }
    const values = [0, 0, 0, 0, 0];
    for (let i = 0; i < 5; i += 1) {
      const s = clamp(tail[i], 1e-6, 1);
      const negLn = -Math.log(s);
      values[i] = negLn > 0 ? Math.pow(negLn, LUCK_ALPHA) : 0;
    }
    let mu = 0;
    for (let i = 0; i < 5; i += 1) {
      mu += probs[i] * values[i];
    }
    let variance = 0;
    for (let i = 0; i < 5; i += 1) {
      const diff = values[i] - mu;
      variance += probs[i] * diff * diff;
    }
    if (!(variance > 1e-12)) return;

    for (let t = 0; t < 5; t += 1) {
      const c = Number(counts[t]) || 0;
      if (c > 0) {
        luckState.sumDiff += c * (values[t] - mu);
        luckState.sumVar += c * variance;
        luckState.nEff += c;
      }
    }
  }

  function recomputeLuckFromBuckets(statsObj) {
    if (!isPlainObject(statsObj) || !isPlainObject(statsObj.buckets)) return false;
    let coveredCards = 0;
    for (let i = 0; i < PACK_BUCKET_KEYS.length; i += 1) {
      const b = statsObj.buckets[PACK_BUCKET_KEYS[i]];
      if (b) coveredCards += Number(b.cards) || 0;
    }
    if (coveredCards <= 0) return false;

    const totalLuck = { sumDiff: 0, sumVar: 0, nEff: 0 };
    for (let i = 0; i < PACK_BUCKET_KEYS.length; i += 1) {
      const key = PACK_BUCKET_KEYS[i];
      const bucket = statsObj.buckets[key];
      if (!bucket) continue;
      const bLuck = { sumDiff: 0, sumVar: 0, nEff: 0 };
      if (key === 'ordinary' && isPlainObject(statsObj.ordinaryBins)) {
        const binKeys = Object.keys(statsObj.ordinaryBins);
        let binCards = 0;
        for (let k = 0; k < binKeys.length; k += 1) {
          const bin = statsObj.ordinaryBins[binKeys[k]];
          if (bin && bin.cards > 0) {
            binCards += bin.cards;
            accumulateBinLuck(bLuck, bin.counts, bin.expectedCounts, bin.cards);
          }
        }
        if (binCards === 0 && bucket.cards > 0) {
          accumulateBinLuck(bLuck, bucket.counts, bucket.expectedCounts, bucket.cards);
        }
      } else if (bucket.cards > 0) {
        accumulateBinLuck(bLuck, bucket.counts, bucket.expectedCounts, bucket.cards);
      }
      bucket.luck = bLuck;
      totalLuck.sumDiff += bLuck.sumDiff;
      totalLuck.sumVar += bLuck.sumVar;
      totalLuck.nEff += bLuck.nEff;
    }
    if (coveredCards === statsObj.totalCards) {
      statsObj.luck = totalLuck;
    }
    statsObj.luckAlgoVersion = LUCK_ALGO_VERSION;
    return true;
  }

  // ============================================================================
  // 4. Stats State & Persistence
  // ============================================================================
  function createEmptyBucket() {
    return {
      packs: 0,
      cards: 0,
      counts: [0, 0, 0, 0, 0],
      expectedCounts: [0, 0, 0, 0, 0],
      luck: { sumDiff: 0, sumVar: 0, nEff: 0 },
    };
  }

  function createEmptyBuckets() {
    const out = {};
    for (let i = 0; i < PACK_BUCKET_KEYS.length; i += 1) {
      out[PACK_BUCKET_KEYS[i]] = createEmptyBucket();
    }
    return out;
  }

  function createEmptyStats() {
    const now = Date.now();
    return {
      version: 1,
      luckAlgoVersion: LUCK_ALGO_VERSION,
      createdAt: now,
      updatedAt: now,
      totalPacks: 0,
      totalCards: 0,
      counts: [0, 0, 0, 0, 0],
      expectedCounts: [0, 0, 0, 0, 0],
      luck: { sumDiff: 0, sumVar: 0, nEff: 0 },
      buckets: createEmptyBuckets(),
      ordinaryBins: {},
      nextRecordSeq: 1,
      highRecords: [],
    };
  }

  function resetMetricsKeepHighRecords() {
    const now = Date.now();
    stats = {
      version: 1,
      luckAlgoVersion: LUCK_ALGO_VERSION,
      createdAt: Number.isFinite(Number(stats.createdAt)) ? stats.createdAt : now,
      updatedAt: now,
      totalPacks: 0,
      totalCards: 0,
      counts: [0, 0, 0, 0, 0],
      expectedCounts: [0, 0, 0, 0, 0],
      luck: { sumDiff: 0, sumVar: 0, nEff: 0 },
      buckets: createEmptyBuckets(),
      ordinaryBins: {},
      nextRecordSeq: Number.isInteger(stats.nextRecordSeq) && stats.nextRecordSeq > 0
        ? stats.nextRecordSeq
        : stats.highRecords.length + 1,
      highRecords: Array.isArray(stats.highRecords) ? stats.highRecords : [],
    };
    statsPoolFilter = 'all';
    saveStats();
  }

  function normalizeBucket(raw) {
    if (!isPlainObject(raw)) return createEmptyBucket();
    const counts =
      Array.isArray(raw.counts) && raw.counts.length === 5
        ? raw.counts.map(n => (Number.isFinite(Number(n)) && Number(n) >= 0 ? Math.floor(Number(n)) : 0))
        : [0, 0, 0, 0, 0];
    const expectedCounts =
      Array.isArray(raw.expectedCounts) && raw.expectedCounts.length === 5
        ? raw.expectedCounts.map(n => (Number.isFinite(Number(n)) && Number(n) >= 0 ? Number(n) : 0))
        : [0, 0, 0, 0, 0];
    const sumDiff = isPlainObject(raw.luck) && Number.isFinite(Number(raw.luck.sumDiff)) ? Number(raw.luck.sumDiff) : 0;
    const sumVar =
      isPlainObject(raw.luck) && Number.isFinite(Number(raw.luck.sumVar)) && Number(raw.luck.sumVar) >= 0
        ? Number(raw.luck.sumVar)
        : 0;
    const nEff =
      isPlainObject(raw.luck) && Number.isFinite(Number(raw.luck.nEff)) && Number(raw.luck.nEff) >= 0
        ? Math.floor(Number(raw.luck.nEff))
        : 0;
    const packs = Number.isFinite(Number(raw.packs)) && Number(raw.packs) >= 0 ? Math.floor(Number(raw.packs)) : 0;
    const cards = Number.isFinite(Number(raw.cards)) && Number(raw.cards) >= 0
      ? Math.floor(Number(raw.cards))
      : counts.reduce((a, b) => a + b, 0);
    return {
      packs,
      cards,
      counts,
      expectedCounts,
      luck: { sumDiff, sumVar, nEff },
    };
  }

  function normalizeOrdinaryBins(raw) {
    const out = {};
    if (!isPlainObject(raw)) return out;
    const keys = Object.keys(raw);
    let kept = 0;
    for (let i = 0; i < keys.length && kept < MAX_ORDINARY_BINS; i += 1) {
      const k = keys[i];
      if (!ORDINARY_BIN_KEY_RE.test(k)) continue;
      const item = raw[k];
      if (!isPlainObject(item)) continue;
      if (!Array.isArray(item.counts) || item.counts.length !== 5) continue;
      if (!Array.isArray(item.expectedCounts) || item.expectedCounts.length !== 5) continue;
      const counts = item.counts.map(n => (Number.isFinite(Number(n)) && Number(n) >= 0 ? Math.floor(Number(n)) : 0));
      const expectedCounts = item.expectedCounts.map(n =>
        Number.isFinite(Number(n)) && Number(n) >= 0 ? Number(n) : 0
      );
      const cards =
        Number.isFinite(Number(item.cards)) && Number(item.cards) >= 0
          ? Math.floor(Number(item.cards))
          : counts.reduce((a, b) => a + b, 0);
      if (cards <= 0) continue;
      out[k] = { cards, counts, expectedCounts };
      kept += 1;
    }
    return out;
  }

  function normalizeHighRecord(raw, fallbackSeq) {
    if (!isPlainObject(raw)) return null;
    const tier = Number(raw.tier);
    if (tier !== 3 && tier !== 4) return null;
    const cardKey = typeof raw.cardKey === 'string' ? raw.cardKey : '';
    const id = typeof raw.id === 'string' && raw.id ? raw.id : (cardKey.split(':')[0] || '');
    const serial =
      typeof raw.serial === 'string' && raw.serial ? raw.serial : formatSerial(id);
    const ageVal = raw.age === null || raw.age === undefined ? null : Number(raw.age);
    const scoreVal = raw.score === null || raw.score === undefined ? null : Number(raw.score);
    const packKey = typeof raw.packKey === 'string' && raw.packKey ? raw.packKey : 'base:1';
    const packKind =
      typeof raw.packKind === 'string' && raw.packKind
        ? raw.packKind
        : packKey.split(':')[0] || 'base';
    return {
      seq: Number.isInteger(raw.seq) && raw.seq > 0 ? raw.seq : fallbackSeq,
      ts: Number.isFinite(Number(raw.ts)) ? Number(raw.ts) : Date.now(),
      tier,
      rarity: RARITY_KEYS[tier],
      cardKey,
      id,
      serial,
      age: Number.isFinite(ageVal) ? ageVal : null,
      name: typeof raw.name === 'string' ? raw.name : '',
      score: Number.isFinite(scoreVal) ? scoreVal : null,
      packKey,
      packKind,
      packName: typeof raw.packName === 'string' && raw.packName ? raw.packName : getPackName(packKind),
      lv: Number.isInteger(raw.lv) && raw.lv >= 1 ? raw.lv : 1,
      prob: Number.isFinite(Number(raw.prob)) ? Number(raw.prob) : 0,
      isDuplicate: Boolean(raw.isDuplicate),
    };
  }

  function validateAndNormalizeStats(raw) {
    if (!isPlainObject(raw)) return null;
    if (raw.version !== 1) return null;
    if (!Array.isArray(raw.counts) || raw.counts.length !== 5) return null;
    if (!Array.isArray(raw.expectedCounts) || raw.expectedCounts.length !== 5) return null;
    if (!isPlainObject(raw.luck)) return null;

    const counts = raw.counts.map(n => (Number.isFinite(Number(n)) && Number(n) >= 0 ? Math.floor(Number(n)) : 0));
    const expectedCounts = raw.expectedCounts.map(n =>
      Number.isFinite(Number(n)) && Number(n) >= 0 ? Number(n) : 0
    );
    const sumDiff = Number(raw.luck.sumDiff);
    const sumVar = Number(raw.luck.sumVar);
    const nEff = Number(raw.luck.nEff);
    if (!Number.isFinite(sumDiff) || !Number.isFinite(sumVar) || sumVar < 0 || !Number.isFinite(nEff) || nEff < 0) {
      return null;
    }

    const rawRecords = Array.isArray(raw.highRecords) ? raw.highRecords : [];
    const highRecords = [];
    let maxSeq = 0;
    for (let i = 0; i < rawRecords.length && highRecords.length < MAX_HIGH_RECORDS; i += 1) {
      const normalized = normalizeHighRecord(rawRecords[i], rawRecords.length - i);
      if (normalized) {
        highRecords.push(normalized);
        if (normalized.seq > maxSeq) maxSeq = normalized.seq;
      }
    }

    const totalPacks = Number.isFinite(Number(raw.totalPacks)) && Number(raw.totalPacks) >= 0
      ? Math.floor(Number(raw.totalPacks))
      : 0;
    const totalCards = Number.isFinite(Number(raw.totalCards)) && Number(raw.totalCards) >= 0
      ? Math.floor(Number(raw.totalCards))
      : counts.reduce((a, b) => a + b, 0);
    const nextRecordSeq =
      Number.isInteger(raw.nextRecordSeq) && raw.nextRecordSeq > maxSeq
        ? raw.nextRecordSeq
        : maxSeq + 1;

    const buckets = createEmptyBuckets();
    if (isPlainObject(raw.buckets)) {
      for (let i = 0; i < PACK_BUCKET_KEYS.length; i += 1) {
        const bKey = PACK_BUCKET_KEYS[i];
        if (raw.buckets[bKey]) {
          buckets[bKey] = normalizeBucket(raw.buckets[bKey]);
        }
      }
    }
    const ordinaryBins = normalizeOrdinaryBins(raw.ordinaryBins);
    const algoVersion =
      Number.isInteger(raw.luckAlgoVersion) && raw.luckAlgoVersion >= 1
        ? raw.luckAlgoVersion
        : 1;

    const normalizedStats = {
      version: 1,
      luckAlgoVersion: algoVersion,
      createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : Date.now(),
      updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : Date.now(),
      totalPacks,
      totalCards,
      counts,
      expectedCounts,
      luck: { sumDiff, sumVar, nEff: Math.floor(nEff) },
      buckets,
      ordinaryBins,
      nextRecordSeq,
      highRecords,
    };
    if (algoVersion !== LUCK_ALGO_VERSION) {
      recomputeLuckFromBuckets(normalizedStats);
    }
    return normalizedStats;
  }

  function loadStats() {
    try {
      const raw = safeGetItem(STATS_KEY);
      if (!raw) return createEmptyStats();
      const parsed = JSON.parse(raw);
      return validateAndNormalizeStats(parsed) || createEmptyStats();
    } catch {
      return createEmptyStats();
    }
  }

  function saveStats() {
    if (safeSetItem(STATS_KEY, JSON.stringify(stats))) return true;
    // Quota fallback: trim older highRecords to 500 while preserving aggregates
    if (stats.highRecords.length > TRIM_HIGH_RECORDS) {
      stats.highRecords = stats.highRecords.slice(0, TRIM_HIGH_RECORDS);
      return safeSetItem(STATS_KEY, JSON.stringify(stats));
    }
    return false;
  }

  // ============================================================================
  // 5. Runtime State (Initialized Immediately at document-start)
  // ============================================================================
  function createDefaultLastSave() {
    return {
      draws: 0,
      keys: [],
      level: { lv: 1, charge: 0 },
      pity: { off: false, boost: 0 },
      pitySR: { off: false, boost: 0 },
      urPity: 0,
      pending: null,
      currentPack: 'base:1',
    };
  }

  function readGameSave() {
    try {
      const raw = safeGetItem(GAME_SAVE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return isPlainObject(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  function selectedKinds() {
    try {
      const saved = JSON.parse(safeGetItem(AUTO_OPEN_KINDS_KEY) || '[]');
      if (!Array.isArray(saved)) return new Set();
      return new Set(
        saved.filter(v => typeof v === 'string' && !MANUAL_ONLY_KINDS.has(v))
      );
    } catch {
      return new Set();
    }
  }

  let importLock = false;
  let lastSave = readGameSave() || createDefaultLastSave();
  let stats = loadStats();

  let autoClaimEnabled = true;
  let autoOpenEnabled = false;
  let uiCollapsed = false;
  let speedRate = 1;
  let notifyMode = 'off';

  // Speedup engine state (virtual clock + timer/WAAPI tracking)
  let realAnchor = readRealPerfNow();
  let virtualAnchor = realAnchor;
  let lastReturnedVirtualNow = virtualAnchor;
  let lastRafRealTs = null;
  let lastRafVirtualNow = virtualAnchor;
  let nextSyntheticTimeoutId = 100000000;
  const trackedTimeouts = new Map();
  const trackedAnimations = new Set();

  // Notification engine state
  const pendingNotifications = [];
  const notifiedSeqs = new Set();
  let lastNotifiedBodyEl = null;
  let lastObservedScreen = '';
  let notifyHintMessage = '';
  let notifyHintTimer = null;
  let lastUrFlavorIdx = -1;
  let lastSsrFlavorIdx = -1;

  // Automation state
  let domBooted = false;
  let personCardObserved = false;
  let pollTimer = null;
  let claimTimer = null;
  let returnTimer = null;
  let pendingReturnHome = false;
  let returnScheduled = false;
  let claimedAnyInMarketVisit = false;
  let emptyMarketCooldownUntil = 0;
  let lastClaimAt = 0;
  let lastChestClickAt = 0;
  let levelDialogSeenAt = 0;
  let openPhase = '';
  let openActionAt = 0;
  let statusMessage = '就绪，等待触发';

  // Pack catalog state
  let cachedPackNames = null;
  let knownPackSignature = '';
  let packFilterQuery = '';

  // Modal UI state
  let modalOpen = false;
  let activeTab = 'stats'; // 'stats' | 'records' | 'migration'
  let statsPoolFilter = 'all'; // 'all' | PACK_BUCKET_KEYS
  let recordFilter = 'all'; // 'all' | 'UR' | 'SSR'
  let recordSearch = '';
  let resetConfirmMode = ''; // '' | 'metrics' | 'all'
  let exportIncludeScript = true;
  let pasteAreaOpen = false;
  let pasteDraftText = '';
  let exportFeedback = '';
  let importError = '';
  let pendingImport = null; // validated import payload awaiting confirmation
  let importApplyScript = true;

  function loadSpeedRate() {
    const raw = safeGetItem(SPEED_RATE_KEY);
    const num = Number(raw);
    return SPEED_RATES.includes(num) ? num : 1;
  }

  function loadNotifyMode() {
    const raw = safeGetItem(NOTIFY_MODE_KEY);
    return VALID_NOTIFY_MODES.has(raw) ? raw : 'off';
  }

  function initToggleStates() {
    const rawOpen = safeGetItem(OPEN_ENABLED_KEY);
    const rawClaim = safeGetItem(CLAIM_ENABLED_KEY);
    if (rawOpen === null) {
      const legacyClaim = rawClaim !== 'false';
      const kinds = selectedKinds();
      autoClaimEnabled = legacyClaim;
      autoOpenEnabled = legacyClaim && kinds.size > 0;
      safeSetItem(CLAIM_ENABLED_KEY, String(autoClaimEnabled));
      safeSetItem(OPEN_ENABLED_KEY, String(autoOpenEnabled));
    } else {
      autoClaimEnabled = rawClaim !== 'false';
      autoOpenEnabled = rawOpen === 'true';
    }
  }

  function initCollapsedState() {
    const raw = safeGetItem(UI_COLLAPSED_KEY);
    if (raw === 'true' || raw === 'false') {
      uiCollapsed = raw === 'true';
    } else {
      uiCollapsed =
        typeof window !== 'undefined' &&
        Number(window.innerWidth) > 0 &&
        window.innerWidth < 720;
    }
  }

  initToggleStates();
  initCollapsedState();
  speedRate = loadSpeedRate();
  notifyMode = loadNotifyMode();

  // ============================================================================
  // 5B. Pack-Opening Speedup Engine (4-Layer Architecture, document-start)
  // ============================================================================
  function scaledMs(base, min) {
    return Math.max(min, Math.round(base / speedRate));
  }

  function getVirtualNow() {
    const realNow = readRealPerfNow();
    const raw = virtualAnchor + (realNow - realAnchor) * speedRate;
    if (raw >= lastReturnedVirtualNow) {
      lastReturnedVirtualNow = raw;
    }
    return lastReturnedVirtualNow;
  }

  function syncSpeedCssVars() {
    if (typeof document === 'undefined' || !document.documentElement) return;
    try {
      document.documentElement.style.setProperty('--bc-speed', String(speedRate));
      document.documentElement.dataset.bcSpeed = String(speedRate);
    } catch {
      // Ignore if documentElement is not writable
    }
  }

  function rescheduleTrackedTimeouts(nextRate) {
    if (!trackedTimeouts.size) return;
    const nowV = getVirtualNow();
    for (const entry of trackedTimeouts.values()) {
      origClearTimeout(entry.nativeId);
      const remainingVirtual = entry.dueVirtual - nowV;
      const nextRealDelay = Math.max(0, Math.round(remainingVirtual / nextRate));
      entry.nativeId = origSetTimeout(entry.run, nextRealDelay);
    }
  }

  function updateTrackedAnimations(nextRate) {
    if (!trackedAnimations.size) return;
    for (const anim of [...trackedAnimations]) {
      try {
        if (anim.playState === 'finished' || anim.playState === 'idle') {
          trackedAnimations.delete(anim);
          continue;
        }
        anim.playbackRate = nextRate;
      } catch {
        trackedAnimations.delete(anim);
      }
    }
  }

  function setSpeedRate(nextRate) {
    const rate = Number(nextRate);
    if (!SPEED_RATES.includes(rate)) return;

    if (rate !== speedRate) {
      const nowReal = readRealPerfNow();
      const rawVirtual = virtualAnchor + (nowReal - realAnchor) * speedRate;
      const nowVirtual = rawVirtual >= lastReturnedVirtualNow ? rawVirtual : lastReturnedVirtualNow;
      virtualAnchor = nowVirtual;
      realAnchor = nowReal;
      lastReturnedVirtualNow = nowVirtual;
      lastRafRealTs = null;
      speedRate = rate;

      rescheduleTrackedTimeouts(speedRate);
      updateTrackedAnimations(speedRate);
      if (domBooted) {
        restartPollTimer();
      }
    }

    safeSetItem(SPEED_RATE_KEY, String(speedRate));
    syncSpeedCssVars();

    if (domBooted) {
      updateWidgetUI();
      setStatus(speedRate === 1 ? '开包倍速已恢复原速 (1x)' : `开包倍速已切换为 ${speedRate}x`);
      if (modalOpen && activeTab === 'migration') {
        updateExportSummaryLine();
      }
    }
  }

  function installSpeedHooks() {
    if (typeof window === 'undefined') return;
    if (window[SPEED_HOOK_FLAG]) return;

    try {
      Object.defineProperty(window, SPEED_HOOK_FLAG, {
        value: true,
        configurable: false,
        enumerable: false,
      });
    } catch {
      window[SPEED_HOOK_FLAG] = true;
    }

    // Layer 1a: Strictly monotonic virtual clock on performance.now
    let perfPatched = false;
    if (perfProto && origPerfNowProto) {
      const hookedPerfNow = function now() {
        if (this === window.performance) {
          return getVirtualNow();
        }
        return origPerfNowProto.call(this);
      };
      try {
        perfProto.now = hookedPerfNow;
        perfPatched = perfProto.now === hookedPerfNow;
      } catch {
        perfPatched = false;
      }
    }
    if (
      window.performance &&
      (!perfPatched || Object.prototype.hasOwnProperty.call(window.performance, 'now'))
    ) {
      try {
        Object.defineProperty(window.performance, 'now', {
          value: () => getVirtualNow(),
          configurable: true,
          writable: true,
        });
      } catch {
        // Ignore if performance is frozen
      }
    }

    // Layer 1b: Synchronized requestAnimationFrame with per-frame vNow caching
    if (origRAF) {
      const hookedRAF = function requestAnimationFrame(cb) {
        if (typeof cb !== 'function') {
          return origRAF(cb);
        }
        return origRAF(realTs => {
          let vNow;
          if (realTs === lastRafRealTs) {
            vNow = lastRafVirtualNow;
          } else {
            vNow = getVirtualNow();
            lastRafRealTs = realTs;
            lastRafVirtualNow = vNow;
          }
          cb(vNow);
        });
      };
      try {
        window.requestAnimationFrame = hookedRAF;
      } catch {
        // Ignore if environment freezes requestAnimationFrame
      }
    }

    // Layer 2: Scoped window.setTimeout / clearTimeout with synthetic IDs & live rescheduling
    const hookedSetTimeout = function setTimeout(handler, delay, ...args) {
      if (typeof handler !== 'function') {
        return origSetTimeout(handler, delay, ...args);
      }
      const rawDelay = Number(delay);
      const safeDelay = Number.isFinite(rawDelay) && rawDelay > 0 ? rawDelay : 0;
      if (safeDelay <= 4) {
        return origSetTimeout(handler, delay, ...args);
      }

      const id = nextSyntheticTimeoutId++;
      const dueVirtual = getVirtualNow() + safeDelay;
      const realDelay = speedRate > 1 ? Math.max(4, Math.round(safeDelay / speedRate)) : safeDelay;
      const entry = {
        nativeId: 0,
        fn: handler,
        args,
        dueVirtual,
        run: null,
      };
      const run = () => {
        if (!trackedTimeouts.has(id)) return;
        trackedTimeouts.delete(id);
        entry.fn.apply(window, entry.args);
      };
      entry.run = run;
      entry.nativeId = origSetTimeout(run, realDelay);
      trackedTimeouts.set(id, entry);
      return id;
    };

    const hookedClearTimeout = function clearTimeout(id) {
      const numId = typeof id === 'number' ? id : Number(id);
      const entry = Number.isFinite(numId) ? trackedTimeouts.get(numId) : undefined;
      if (entry) {
        trackedTimeouts.delete(numId);
        origClearTimeout(entry.nativeId);
        return;
      }
      origClearTimeout(id);
    };

    try {
      window.setTimeout = hookedSetTimeout;
      window.clearTimeout = hookedClearTimeout;
    } catch {
      // Ignore if environment freezes timers
    }

    // Layer 3: Scoped Element.prototype.animate (WAAPI) playbackRate hook
    if (elemProto && origAnimate) {
      const hookedAnimate = function animate(keyframes, options) {
        const anim = origAnimate.call(this, keyframes, options);
        try {
          const isHelperEl =
            this &&
            typeof this.closest === 'function' &&
            Boolean(this.closest('#bc-helper-widget, #bc-modal-overlay'));
          if (!isHelperEl && anim) {
            try {
              anim.playbackRate = speedRate;
            } catch {
              // Ignore if playbackRate cannot be mutated
            }
            trackedAnimations.add(anim);
            const cleanup = () => {
              trackedAnimations.delete(anim);
            };
            if (anim.finished && typeof anim.finished.then === 'function') {
              anim.finished.then(cleanup, cleanup);
            }
            if (typeof anim.addEventListener === 'function') {
              anim.addEventListener('finish', cleanup, { once: true });
              anim.addEventListener('cancel', cleanup, { once: true });
              anim.addEventListener('remove', cleanup, { once: true });
            }
          }
        } catch {
          // Never interfere with host animations
        }
        return anim;
      };
      try {
        elemProto.animate = hookedAnimate;
      } catch {
        // Ignore if Element.prototype is frozen
      }
    }

    // Layer 3b: Scoped Web Audio timing hook so official base-batch cue.finished scales at 2x/4x/8x
    // Active ONLY when speedRate > 1; complete passthrough at 1x.
    try {
      const audioParamCtx = new WeakMap();
      const audioParamLastTime = new WeakMap();
      const audioSourceStartTime = new WeakMap();

      const scaleAudioTime = (ctx, t) => {
        if (!ctx || typeof ctx.currentTime !== 'number' || !Number.isFinite(t)) return t;
        const now = ctx.currentTime;
        return t > now ? now + (t - now) / speedRate : t;
      };

      const BaseCtx =
        typeof window.BaseAudioContext === 'function'
          ? window.BaseAudioContext
          : typeof window.AudioContext === 'function'
            ? window.AudioContext
            : typeof window.webkitAudioContext === 'function'
              ? window.webkitAudioContext
              : null;

      if (BaseCtx && BaseCtx.prototype) {
        const ctxProto = BaseCtx.prototype;
        const wrapFactory = (methodName, paramProp) => {
          const orig = ctxProto[methodName];
          if (typeof orig !== 'function') return;
          ctxProto[methodName] = function wrappedAudioFactory(...args) {
            const node = orig.apply(this, args);
            try {
              if (node && node[paramProp]) {
                audioParamCtx.set(node[paramProp], this);
              }
            } catch {
              // Ignore tracking failure
            }
            return node;
          };
        };
        wrapFactory('createGain', 'gain');
        wrapFactory('createBiquadFilter', 'frequency');
        wrapFactory('createOscillator', 'frequency');
      }

      if (typeof window.AudioParam === 'function' && window.AudioParam.prototype) {
        const paramProto = window.AudioParam.prototype;
        const wrapParamTime = methodName => {
          const orig = paramProto[methodName];
          if (typeof orig !== 'function') return;
          paramProto[methodName] = function wrappedAudioParam(value, time) {
            if (speedRate <= 1) {
              return orig.call(this, value, time);
            }
            try {
              const ctx = audioParamCtx.get(this);
              if (ctx && Number.isFinite(time)) {
                let scaled = scaleAudioTime(ctx, time);
                const prev = audioParamLastTime.get(this);
                if (typeof prev === 'number' && scaled < prev) {
                  scaled = prev;
                }
                audioParamLastTime.set(this, scaled);
                return orig.call(this, value, scaled);
              }
            } catch {
              // Fallback to unscaled native call
            }
            return orig.call(this, value, time);
          };
        };
        wrapParamTime('setValueAtTime');
        wrapParamTime('linearRampToValueAtTime');
        wrapParamTime('exponentialRampToValueAtTime');
      }

      const SchedProto =
        typeof window.AudioScheduledSourceNode === 'function' &&
        window.AudioScheduledSourceNode.prototype
          ? window.AudioScheduledSourceNode.prototype
          : null;

      const patchSourceProto = proto => {
        if (!proto) return;
        if (typeof proto.start === 'function') {
          const origStart = proto.start;
          proto.start = function wrappedAudioStart(when, offset, duration) {
            if (speedRate <= 1) {
              return origStart.apply(this, arguments);
            }
            try {
              const ctx = this && this.context;
              if (ctx && typeof ctx.currentTime === 'number') {
                const args = [...arguments];
                const rawWhen = args.length >= 1 && Number.isFinite(args[0]) ? args[0] : ctx.currentTime;
                const scaledWhen = scaleAudioTime(ctx, rawWhen);
                if (args.length >= 1 && Number.isFinite(args[0])) {
                  args[0] = scaledWhen;
                }
                if (args.length >= 3 && Number.isFinite(args[2]) && args[2] > 0) {
                  args[2] = Math.max(0.012, args[2] / speedRate);
                }
                audioSourceStartTime.set(this, scaledWhen);
                return origStart.apply(this, args);
              }
            } catch {
              // Fallback to unscaled native call
            }
            return origStart.apply(this, arguments);
          };
        }
        if (typeof proto.stop === 'function') {
          const origStop = proto.stop;
          proto.stop = function wrappedAudioStop(when) {
            if (speedRate <= 1) {
              return origStop.apply(this, arguments);
            }
            try {
              const ctx = this && this.context;
              if (ctx && typeof ctx.currentTime === 'number' && arguments.length >= 1 && Number.isFinite(when)) {
                const startT = audioSourceStartTime.get(this);
                const minStop = Math.max(
                  ctx.currentTime + 0.008,
                  (typeof startT === 'number' ? startT : ctx.currentTime) + 0.012
                );
                const scaledWhen = Math.max(minStop, scaleAudioTime(ctx, when));
                return origStop.call(this, scaledWhen);
              }
            } catch {
              // Fallback to unscaled native call
            }
            return origStop.apply(this, arguments);
          };
        }
      };

      if (SchedProto) {
        patchSourceProto(SchedProto);
      } else {
        if (typeof window.OscillatorNode === 'function') {
          patchSourceProto(window.OscillatorNode.prototype);
        }
        if (typeof window.AudioBufferSourceNode === 'function') {
          patchSourceProto(window.AudioBufferSourceNode.prototype);
        }
      }
    } catch {
      // Never break environments without Web Audio
    }
  }

  // Install speedup hooks & CSS vars immediately at document-start!
  installSpeedHooks();
  syncSpeedCssVars();

  // ============================================================================
  // 5C. Browser Notification Engine (SSR+ / UR Hit Alerts)
  // ============================================================================
  function formatNotifyModeLabel(mode) {
    if (mode === 'ssr') return 'SSR+';
    if (mode === 'ur') return '仅UR';
    return '关闭';
  }

  function shouldNotifyTier(tier) {
    if (notifyMode === 'off') return false;
    if (notifyMode === 'ur') return tier === 4;
    if (notifyMode === 'ssr') return tier === 3 || tier === 4;
    return false;
  }

  function isNotificationSupported() {
    return typeof window !== 'undefined' && typeof window.Notification === 'function';
  }

  function getNotificationPermission() {
    if (!isNotificationSupported()) return 'unsupported';
    try {
      return window.Notification.permission || 'default';
    } catch {
      return 'unsupported';
    }
  }

  function requestNotificationPermission() {
    if (!isNotificationSupported()) return Promise.resolve('unsupported');
    const current = getNotificationPermission();
    if (current !== 'default') return Promise.resolve(current);
    return new Promise(resolve => {
      let settled = false;
      const done = perm => {
        if (settled) return;
        settled = true;
        resolve(typeof perm === 'string' ? perm : getNotificationPermission());
      };
      try {
        const maybePromise = window.Notification.requestPermission(done);
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(done, () => done(getNotificationPermission()));
        }
      } catch {
        try {
          const maybePromise = window.Notification.requestPermission();
          if (maybePromise && typeof maybePromise.then === 'function') {
            maybePromise.then(done, () => done(getNotificationPermission()));
          } else {
            done(getNotificationPermission());
          }
        } catch {
          done('denied');
        }
      }
    });
  }

  function pickFlavorText(tier) {
    const pool = tier === 4 ? UR_FLAVOR_LINES : SSR_FLAVOR_LINES;
    const lastIdx = tier === 4 ? lastUrFlavorIdx : lastSsrFlavorIdx;
    let idx = Math.floor(Math.random() * pool.length);
    if (pool.length > 1 && idx === lastIdx) {
      idx = (idx + 1 + Math.floor(Math.random() * (pool.length - 1))) % pool.length;
    }
    if (tier === 4) lastUrFlavorIdx = idx;
    else lastSsrFlavorIdx = idx;
    return pool[idx];
  }

  function buildHitNotificationPayload(hit, isTest = false) {
    const isUr = hit.tier === 4;
    const prefix = isTest ? '[测试] ' : '';
    const label = isUr ? '【UR 至臻出货】' : '【SSR 极稀有出货】';
    const rawName = typeof hit.name === 'string' ? hit.name.trim() : '';
    const displayName = rawName || (hit.serial ? `NO. ${hit.serial}` : '未知档案');
    const scoreSuffix = Number.isFinite(hit.score) ? `（${hit.score} 分）` : '';
    const title = `${prefix}${label}${displayName}${scoreSuffix}`;
    const flavorText = pickFlavorText(hit.tier);
    const packPart = hit.packName || '卡包';
    const serialPart = hit.serial ? `NO. ${hit.serial}` : 'NO. --';
    const body = `${flavorText}\n来源：${packPart} · ${serialPart}`;
    const tag = isTest ? `100bcards-test-${Date.now()}` : `100bcards-hit-${hit.seq}`;
    return { title, body, tag };
  }

  function markSeqNotified(seq) {
    notifiedSeqs.add(seq);
    if (notifiedSeqs.size > 2000) {
      for (const oldSeq of notifiedSeqs) {
        notifiedSeqs.delete(oldSeq);
        if (notifiedSeqs.size <= 1000) break;
      }
    }
  }

  function dispatchHitNotification(hit, isTest = false) {
    if (!isNotificationSupported()) return false;
    if (getNotificationPermission() !== 'granted') return false;
    const { title, body, tag } = buildHitNotificationPayload(hit, isTest);
    try {
      const n = new window.Notification(title, { body, tag });
      n.onclick = () => {
        try {
          window.focus();
        } catch {
          // Ignore focus errors
        }
        try {
          n.close();
        } catch {
          // Ignore close errors
        }
      };
      return true;
    } catch {
      return false;
    }
  }

  function flushPendingNotifications() {
    if (!pendingNotifications.length) return;
    const remaining = pendingNotifications.splice(0, pendingNotifications.length);
    for (let i = 0; i < remaining.length; i += 1) {
      const entry = remaining[i];
      if (notifiedSeqs.has(entry.seq)) continue;
      markSeqNotified(entry.seq);
      const rec = stats.highRecords.find(r => r.seq === entry.seq);
      const finalName = (rec && rec.name) || entry.name || '';
      const finalScore =
        rec && Number.isFinite(rec.score)
          ? rec.score
          : Number.isFinite(entry.score)
            ? entry.score
            : null;
      if (shouldNotifyTier(entry.tier)) {
        dispatchHitNotification({
          ...entry,
          name: finalName,
          score: finalScore,
        });
      }
    }
  }

  function showTemporaryNotifyHint(msg, durationMs = 3500) {
    if (notifyHintTimer !== null) {
      origClearTimeout(notifyHintTimer);
      notifyHintTimer = null;
    }
    notifyHintMessage = String(msg || '');
    updateWidgetUI();
    if (notifyHintMessage && durationMs > 0) {
      notifyHintTimer = origSetTimeout(() => {
        notifyHintTimer = null;
        notifyHintMessage = '';
        updateWidgetUI();
      }, durationMs);
    }
  }

  function setNotifyMode(nextMode) {
    if (!VALID_NOTIFY_MODES.has(nextMode)) return;
    notifyMode = nextMode;
    safeSetItem(NOTIFY_MODE_KEY, notifyMode);
    if (notifyMode === 'off') {
      pendingNotifications.length = 0;
      if (notifyHintTimer !== null) {
        origClearTimeout(notifyHintTimer);
        notifyHintTimer = null;
      }
      notifyHintMessage = '';
    }
    if (domBooted) {
      updateWidgetUI();
      if (modalOpen && activeTab === 'migration') {
        updateExportSummaryLine();
      }
    }
  }

  function onSelectNotifyMode(mode) {
    if (!VALID_NOTIFY_MODES.has(mode)) return;
    setNotifyMode(mode);
    if (mode === 'off') {
      setStatus('已关闭出货桌面通知');
      return;
    }
    const perm = getNotificationPermission();
    if (perm === 'unsupported') {
      setStatus('当前浏览器不支持桌面通知');
      updateWidgetUI();
      return;
    }
    if (perm === 'denied') {
      setStatus('通知权限已被拒绝，请在站点设置中重新允许');
      updateWidgetUI();
      return;
    }
    if (perm === 'default') {
      setStatus('正在请求桌面通知权限');
      requestNotificationPermission().then(result => {
        if (result === 'granted') {
          setStatus(mode === 'ur' ? '已开启仅 UR 出货通知' : '已开启 SSR+ 出货通知');
        } else if (result === 'denied') {
          setStatus('通知权限已被拒绝，请在站点设置中重新允许');
        } else {
          showTemporaryNotifyHint('未确认通知权限，请允许通知以接收出货提醒', 4000);
          setStatus('等待浏览器通知权限确认');
        }
        updateWidgetUI();
      });
      return;
    }
    setStatus(mode === 'ur' ? '已开启仅 UR 出货通知' : '已开启 SSR+ 出货通知');
  }

  function sendTestNotification() {
    if (!isNotificationSupported()) {
      showTemporaryNotifyHint('当前浏览器不支持桌面通知', 4000);
      setStatus('当前浏览器不支持桌面通知');
      return;
    }
    requestNotificationPermission().then(perm => {
      if (perm !== 'granted') {
        if (perm === 'denied') {
          showTemporaryNotifyHint('通知权限已被拒绝，请在站点设置中重新允许', 4000);
          setStatus('通知权限已被拒绝，无法发送测试通知');
        } else {
          showTemporaryNotifyHint('未获得通知权限，请先允许浏览器通知', 4000);
          setStatus('未获得通知权限，无法发送测试通知');
        }
        updateWidgetUI();
        return;
      }
      const testTier = notifyMode === 'ur' ? 4 : 3;
      const sample =
        testTier === 4
          ? {
              seq: 0,
              tier: 4,
              rarity: 'UR',
              name: '列奥纳多·达·芬奇',
              score: 99,
              packName: '名人包',
              serial: '00000001452',
            }
          : {
              seq: 0,
              tier: 3,
              rarity: 'SSR',
              name: '玛丽·居里',
              score: 94,
              packName: '黄金包',
              serial: '00000001867',
            };
      const sent = dispatchHitNotification(sample, true);
      if (sent) {
        showTemporaryNotifyHint(testTier === 4 ? '已发送 UR 测试通知' : '已发送 SSR 测试通知', 3500);
        setStatus(testTier === 4 ? '已发送 UR 测试通知' : '已发送 SSR 测试通知');
      } else {
        showTemporaryNotifyHint('发送测试通知失败，请检查系统通知设置', 4000);
        setStatus('发送测试通知失败');
      }
    });
  }

  // ============================================================================
  // 6. Pack Catalog Discovery
  // ============================================================================
  function readPackNames() {
    if (cachedPackNames && cachedPackNames.size > 0) return cachedPackNames;
    const names = new Map();
    if (typeof document !== 'undefined' && document.scripts) {
      const sources = [...document.scripts]
        .map(script => script.textContent || '')
        .filter(Boolean);
      for (const source of sources) {
        const core = source.match(/const\s+PACK_KINDS\s*=\s*\{([\s\S]*?)\n\};/);
        if (core) {
          for (const match of core[1].matchAll(/([A-Za-z0-9_]+):\{name:'([^']+)'/g)) {
            names.set(match[1], match[2]);
          }
        }
        for (const match of source.matchAll(/PACK_KINDS\.([A-Za-z0-9_]+)=\{name:'([^']+)'/g)) {
          names.set(match[1], match[2]);
        }
        for (const match of source.matchAll(/themed\('([A-Za-z0-9_]+)','([^']+)'/g)) {
          names.set(match[1], match[2]);
        }
        for (const match of source.matchAll(/\['([A-Za-z0-9_]+)','([^']+)',(?:null|'[A-Za-z0-9_]+')\]/g)) {
          if (match[2].includes('包')) names.set(match[1], match[2]);
        }
      }
    }
    if (names.size > 0) {
      cachedPackNames = names;
    }
    return names;
  }

  function getPackName(packKind) {
    const kind = String(packKind || 'base');
    const scraped = readPackNames();
    if (scraped.has(kind)) return scraped.get(kind);
    if (Object.prototype.hasOwnProperty.call(FALLBACK_PACK_NAMES, kind)) {
      return FALLBACK_PACK_NAMES[kind];
    }
    return kind;
  }

  // ============================================================================
  // 7. Hybrid Pack Capture (Storage.prototype.setItem Hook + #personCard Backfill)
  // ============================================================================
  function fallbackFirstKey(prevSave, nextSave, rest) {
    const prevSet = new Set(Array.isArray(prevSave && prevSave.keys) ? prevSave.keys : []);
    const restSet = new Set(
      (Array.isArray(rest) ? rest : [])
        .map(c => (c && typeof c.key === 'string' ? c.key : ''))
        .filter(Boolean)
    );
    const nextKeys = Array.isArray(nextSave && nextSave.keys) ? nextSave.keys : [];
    for (let i = nextKeys.length - 1; i >= 0; i -= 1) {
      const k = nextKeys[i];
      if (typeof k === 'string' && !prevSet.has(k) && !restSet.has(k)) {
        return k;
      }
    }
    return '';
  }

  function recordPackOpen(prevSave, nextSave) {
    const pending = isPlainObject(prevSave.pending) ? prevSave.pending : null;
    const packKey = String((pending && pending.pack) || prevSave.currentPack || 'base:1');
    const packKind = packKey.split(':')[0] || 'base';
    const rest = pending && Array.isArray(pending.rest) ? pending.rest : [];
    const firstKey =
      pending && Array.isArray(pending.cards) && typeof pending.cards[0] === 'string'
        ? pending.cards[0]
        : fallbackFirstKey(prevSave, nextSave, rest);

    const prevLv = Math.max(1, Number(prevSave.level && prevSave.level.lv) || 1);
    const prevCh = Math.max(0, Number(prevSave.level && prevSave.level.charge) || 0);
    const nextLv = Math.max(1, Number(nextSave.level && nextSave.level.lv) || 1);
    const nextCh = Math.max(0, Number(nextSave.level && nextSave.level.charge) || 0);

    const tierExpCfg = getTierExpConfig();
    const tierExp = tierExpCfg.exp;
    const totalExp = (nextLv - prevLv) * 10 + (nextCh - prevCh);
    let restExp = 0;
    for (let i = 0; i < rest.length; i += 1) {
      const t = Number(rest[i] && rest[i].tier);
      if (Number.isInteger(t) && t >= 0 && t <= 4) {
        restExp += tierExp[t];
      }
    }
    const firstExp = totalExp - restExp;
    let firstTier = Object.prototype.hasOwnProperty.call(tierExpCfg.toTier, firstExp)
      ? tierExpCfg.toTier[firstExp]
      : null;
    if (
      firstTier === null &&
      !tierExpCfg.detected &&
      Object.prototype.hasOwnProperty.call(LEGACY_EXP_TO_TIER, firstExp)
    ) {
      firstTier = LEGACY_EXP_TO_TIER[firstExp];
    }

    // Fallback 1: check level.tints array
    if (firstTier === null && nextSave.level && Array.isArray(nextSave.level.tints)) {
      if (rest.length === 0 && nextSave.level.tints.length > 0) {
        const tintTier = Number(nextSave.level.tints[nextSave.level.tints.length - 1]);
        if (Number.isInteger(tintTier) && tintTier >= 0 && tintTier <= 4) {
          firstTier = tintTier;
        }
      } else {
        const idx = nextCh - 1 - rest.length;
        if (idx >= 0 && idx < nextSave.level.tints.length) {
          const tintTier = Number(nextSave.level.tints[idx]);
          if (Number.isInteger(tintTier) && tintTier >= 0 && tintTier <= 4) {
            firstTier = tintTier;
          }
        }
      }
    }
    // Fallback 2: gold pack guarantees SSR when urPity did not trigger
    if (firstTier === null && packKind === 'gold') {
      firstTier = 3;
    }

    const cards = [];
    if (firstTier !== null) {
      cards.push({ key: firstKey || '', tier: firstTier });
    }
    for (let i = 0; i < rest.length; i += 1) {
      const item = rest[i];
      const t = Number(item && item.tier);
      if (Number.isInteger(t) && t >= 0 && t <= 4) {
        cards.push({ key: String((item && item.key) || ''), tier: t });
      }
    }
    if (!cards.length) return;

    const prevKeySet = new Set(Array.isArray(prevSave.keys) ? prevSave.keys : []);
    const prevDraws = Number.isInteger(prevSave.draws) ? prevSave.draws : 0;
    const prevKeysLen = prevKeySet.size;

    let curPityOff = Boolean(prevSave.pity && prevSave.pity.off);
    const curPityBoost = Number(prevSave.pity && prevSave.pity.boost) || 0;
    let curPitySROff = Boolean(prevSave.pitySR && prevSave.pitySR.off);
    const curPitySRBoost = Number(prevSave.pitySR && prevSave.pitySR.boost) || 0;
    let curUrPity = Number.isFinite(Number(prevSave.urPity)) ? Number(prevSave.urPity) : 0;
    let curPityLv = prevLv;
    let curPityCharge = prevCh;

    const nameOverrides = isPlainObject(nextSave.nameOverrides) ? nextSave.nameOverrides : null;
    const packName = getPackName(packKind);
    const bucketKey = getPackBucketKey(packKind);
    if (!isPlainObject(stats.buckets)) {
      stats.buckets = createEmptyBuckets();
    }
    if (!stats.buckets[bucketKey]) {
      stats.buckets[bucketKey] = createEmptyBucket();
    }
    const bucket = stats.buckets[bucketKey];
    let ordBin = null;
    if (bucketKey === 'ordinary') {
      if (!isPlainObject(stats.ordinaryBins)) {
        stats.ordinaryBins = {};
      }
      const binKey = getOrdinaryLevelBinKey(prevLv);
      if (!stats.ordinaryBins[binKey]) {
        stats.ordinaryBins[binKey] = {
          cards: 0,
          counts: [0, 0, 0, 0, 0],
          expectedCounts: [0, 0, 0, 0, 0],
        };
      }
      ordBin = stats.ordinaryBins[binKey];
    }
    const nowTs = Date.now();
    let addedHigh = false;

    for (let j = 0; j < cards.length; j += 1) {
      const card = cards[j];
      const probs = computeCardExpectedProbs({
        packKind,
        lv: prevLv,
        urPityLv: curPityLv,
        cardIndex: j,
        prevDraws,
        prevKeysLen,
        pityOff: curPityOff,
        pityBoost: curPityBoost,
        pitySROff: curPitySROff,
        pitySRBoost: curPitySRBoost,
        urPity: curUrPity,
      });

      stats.totalCards += 1;
      stats.counts[card.tier] += 1;
      bucket.cards += 1;
      bucket.counts[card.tier] += 1;
      if (ordBin) {
        ordBin.cards += 1;
        ordBin.counts[card.tier] += 1;
      }
      for (let t = 0; t < 5; t += 1) {
        stats.expectedCounts[t] += probs[t];
        bucket.expectedCounts[t] += probs[t];
        if (ordBin) {
          ordBin.expectedCounts[t] += probs[t];
        }
      }
      accumulateLuck(stats.luck, probs, card.tier);
      accumulateLuck(bucket.luck, probs, card.tier);

      const isDup = Boolean(card.key && prevKeySet.has(card.key));
      if (card.key) prevKeySet.add(card.key);

      if (card.tier >= 3) {
        const parts = card.key ? card.key.split(':') : ['', ''];
        const id = parts[0] || '';
        const ageNum = parts[1] !== '' && parts[1] !== undefined ? Number(parts[1]) : null;
        // Pre-fill ONLY from nameOverrides (NEVER from pending.name)
        const overrideName =
          nameOverrides && card.key && typeof nameOverrides[card.key] === 'string'
            ? nameOverrides[card.key].trim()
            : '';
        const recSeq = stats.nextRecordSeq++;
        const serial = formatSerial(id);

        stats.highRecords.unshift({
          seq: recSeq,
          ts: nowTs,
          tier: card.tier,
          rarity: RARITY_KEYS[card.tier],
          cardKey: card.key,
          id,
          serial,
          age: Number.isFinite(ageNum) ? ageNum : null,
          name: overrideName,
          score: null,
          packKey,
          packKind,
          packName,
          lv: prevLv,
          prob: probs[card.tier],
          isDuplicate: isDup,
        });
        if (stats.highRecords.length > MAX_HIGH_RECORDS) {
          stats.highRecords.length = MAX_HIGH_RECORDS;
        }
        if (shouldNotifyTier(card.tier)) {
          pendingNotifications.push({
            seq: recSeq,
            id,
            normId: normId(id),
            cardKey: card.key,
            tier: card.tier,
            rarity: RARITY_KEYS[card.tier],
            name: overrideName,
            score: null,
            packName,
            serial,
          });
        }
        addedHigh = true;
      }

      // Advance per-card pity & progress level inside multi-card packs (matches advancePackPity)
      if (card.tier >= 1) curPityOff = true;
      if (card.tier >= 2) curPitySROff = true;
      if (!FAMOUS_PROBS[packKind] && packKind !== 'past') {
        if (card.tier === 4) {
          curUrPity = -1;
        } else if (curPityLv >= 100 && curUrPity >= 0) {
          curUrPity = Math.min(500, curUrPity + 1);
        }
      }
      const nextCharge = curPityCharge + (tierExp[card.tier] || 0);
      curPityLv += Math.floor(nextCharge / 10);
      curPityCharge = nextCharge % 10;
    }

    stats.totalPacks += 1;
    bucket.packs += 1;
    stats.luckAlgoVersion = LUCK_ALGO_VERSION;
    stats.updatedAt = nowTs;
    saveStats();

    // Keep active single/batch opening watchdog fresh on every card drawn
    if (openPhase === 'opening' || openPhase === 'batch-opening') {
      openActionAt = nowTs;
    }

    if (domBooted) {
      updateWidgetUI();
      if (modalOpen) {
        updateModalTabLabels();
        if (activeTab === 'stats') {
          renderModalBody();
        } else if (activeTab === 'records') {
          renderRecordsListOnly();
        }
      }
      if (addedHigh) {
        if (origRAF) {
          origRAF(tryBackfillFromPersonCard);
        }
        origSetTimeout(tryBackfillFromPersonCard, 60);
        origSetTimeout(tryBackfillFromPersonCard, 150);
      }
    }
  }

  function onGameSaveWrite(rawValue) {
    let nextSave;
    try {
      nextSave = JSON.parse(rawValue);
    } catch {
      return;
    }
    if (!isPlainObject(nextSave)) return;

    const prev = lastSave;
    if (
      prev &&
      Number.isInteger(nextSave.draws) &&
      Number.isInteger(prev.draws) &&
      nextSave.draws === prev.draws + 1
    ) {
      recordPackOpen(prev, nextSave);
    }
    lastSave = nextSave;

    if (domBooted && modalOpen && activeTab === 'migration') {
      updateExportSummaryLine();
    }
  }

  function installStorageHook() {
    if (!storageProto || !origSetItem) return;
    if (storageProto[HOOK_FLAG]) return;

    const hookedSetItem = function setItem(key, value) {
      const isLocal = isLocalStorageInstance(this);
      if (isLocal && importLock && (key === GAME_SAVE_KEY || key === GAME_LANG_KEY)) {
        return;
      }
      origSetItem.call(this, key, value);
      if (isLocal && !importLock && key === GAME_SAVE_KEY) {
        try {
          onGameSaveWrite(String(value));
        } catch {
          // Never interfere with the host site's storage writes
        }
      }
    };

    try {
      Object.defineProperty(storageProto, HOOK_FLAG, {
        value: true,
        configurable: false,
        enumerable: false,
      });
      storageProto.setItem = hookedSetItem;
    } catch {
      // Ignore if environment freezes Storage.prototype
    }
  }

  // Install hook immediately at document-start!
  installStorageHook();

  function tryBackfillFromPersonCard() {
    if (typeof document === 'undefined') return;
    if (!stats.highRecords.length && !pendingNotifications.length) return;
    const cardEl = document.getElementById('personCard');
    if (!cardEl) return;

    const nameEl = cardEl.querySelector('#personName') || document.getElementById('personName');
    const serialEl = cardEl.querySelector('.portrait-meta .serial') || cardEl.querySelector('.serial');
    if (!nameEl || !serialEl) return;

    const name = (nameEl.textContent || '').trim();
    const serialText = (serialEl.textContent || '').trim();
    if (!name || !/\d/.test(serialText)) return;

    const targetNorm = normId(serialText);
    if (!targetNorm) return;

    const scoreEl = cardEl.querySelector('.card-score');
    const scoreText = scoreEl ? (scoreEl.textContent || '').trim() : '';
    const scoreMatch = scoreText.match(/\d+(?:\.\d+)?/);
    const scoreNum = scoreMatch ? Number(scoreMatch[0]) : null;

    let changed = false;
    for (let i = 0; i < stats.highRecords.length; i += 1) {
      const rec = stats.highRecords[i];
      if (!rec.id || normId(rec.id) !== targetNorm) continue;
      if (!rec.name) {
        rec.name = name;
        changed = true;
      }
      if ((rec.score === null || rec.score === undefined) && Number.isFinite(scoreNum)) {
        rec.score = scoreNum;
        changed = true;
      }
    }

    if (changed) {
      stats.updatedAt = Date.now();
      saveStats();
      if (modalOpen && activeTab === 'records') {
        renderRecordsListOnly();
      }
    }

    // Consume at most ONE matching pendingNotification per newly rendered result card
    if (pendingNotifications.length > 0 && currentScreen() === 'result') {
      const bodyEl = cardEl.querySelector('.card-body');
      if (bodyEl && bodyEl !== lastNotifiedBodyEl) {
        const matchIdx = pendingNotifications.findIndex(
          entry => entry.normId && entry.normId === targetNorm && !notifiedSeqs.has(entry.seq)
        );
        if (matchIdx !== -1) {
          const entry = pendingNotifications.splice(matchIdx, 1)[0];
          markSeqNotified(entry.seq);
          lastNotifiedBodyEl = bodyEl;
          const finalName = entry.name || name;
          const finalScore = Number.isFinite(scoreNum) ? scoreNum : entry.score;
          if (shouldNotifyTier(entry.tier)) {
            dispatchHitNotification({
              ...entry,
              name: finalName,
              score: finalScore,
            });
          }
        }
      }
    }
  }

  // ============================================================================
  // 8. Save Export & Safe Import Migration
  // ============================================================================
  function summarizeGameSave(save, lang) {
    const s = isPlainObject(save) ? save : {};
    const lv = Math.max(1, Number(s.level && s.level.lv) || 1);
    const draws = Number.isFinite(Number(s.draws)) ? Math.max(0, Math.floor(Number(s.draws))) : 0;
    const ownedCards = Array.isArray(s.keys) ? s.keys.length : 0;
    const namesakeCount = isPlainObject(s.nameOverrides) ? Object.keys(s.nameOverrides).length : 0;
    const pastCount = isPlainObject(s.pastLives) ? Object.keys(s.pastLives).length : 0;
    let totalPacks = 0;
    if (isPlainObject(s.packs)) {
      for (const val of Object.values(s.packs)) {
        const n = Number(val);
        if (Number.isFinite(n) && n > 0) totalPacks += Math.floor(n);
      }
    }
    const chests = Number.isFinite(Number(s.chests)) ? Math.max(0, Math.floor(Number(s.chests))) : 0;
    return {
      lv,
      draws,
      ownedCards,
      namesakeCount,
      pastCount,
      totalPacks,
      chests,
      lang: typeof lang === 'string' ? lang : '',
    };
  }

  function summarizeScriptState(statsObj, rateVal, notifyVal) {
    const hasStats = isPlainObject(statsObj);
    const totalCards = hasStats ? statsObj.totalCards : 0;
    const totalPacks = hasStats ? statsObj.totalPacks : 0;
    const ssrCount = hasStats && Array.isArray(statsObj.counts) ? statsObj.counts[3] || 0 : 0;
    const urCount = hasStats && Array.isArray(statsObj.counts) ? statsObj.counts[4] || 0 : 0;
    const luck = hasStats
      ? evaluateLuck(statsObj.luck)
      : { score: null, z: 0, nEff: 0, tier: '暂未评估' };
    const highRecordCount =
      hasStats && Array.isArray(statsObj.highRecords) ? statsObj.highRecords.length : 0;
    const parsedRate =
      rateVal !== null && rateVal !== undefined && SPEED_RATES.includes(Number(rateVal))
        ? Number(rateVal)
        : null;
    const parsedNotify = VALID_NOTIFY_MODES.has(notifyVal) ? notifyVal : null;
    return {
      hasStats,
      totalCards,
      totalPacks,
      ssrCount,
      urCount,
      luckScore: luck.score,
      luckTier: luck.tier,
      highRecordCount,
      speedRate: parsedRate,
      notifyMode: parsedNotify,
    };
  }

  function buildExportBundle(includeScript) {
    const save = readGameSave() || {
      keys: [],
      packs: {},
      draws: 0,
      level: { lv: 1, charge: 0 },
      chests: 0,
      baseLimited: true,
    };
    const lang = safeGetItem(GAME_LANG_KEY);
    const baseSummary = summarizeGameSave(save, lang);

    const scriptPayload = includeScript
      ? {
          [CLAIM_ENABLED_KEY]: String(autoClaimEnabled),
          [OPEN_ENABLED_KEY]: String(autoOpenEnabled),
          [AUTO_OPEN_KINDS_KEY]: JSON.stringify([...selectedKinds()]),
          [STATS_KEY]: deepClone(stats),
          [UI_COLLAPSED_KEY]: String(uiCollapsed),
          [SPEED_RATE_KEY]: String(speedRate),
          [NOTIFY_MODE_KEY]: notifyMode,
        }
      : null;

    return {
      format: '100bcards-save-bundle',
      version: 1,
      exportedAt: new Date().toISOString(),
      origin:
        typeof window !== 'undefined' && window.location && window.location.origin
          ? window.location.origin
          : 'https://100bcards.com',
      scriptVersion: SCRIPT_VERSION,
      summary: {
        ...baseSummary,
        hasScriptData: Boolean(includeScript),
        trackedCards: stats.totalCards,
        highRecordCount: stats.highRecords.length,
      },
      game: {
        saveKey: GAME_SAVE_KEY,
        save: deepClone(save),
        langKey: GAME_LANG_KEY,
        lang: lang !== null ? lang : null,
      },
      script: scriptPayload,
    };
  }

  function validateScriptPayload(rawScript) {
    if (!isPlainObject(rawScript)) return { ok: true, script: null, scriptSummary: null };
    const clean = {};
    let count = 0;
    let parsedStats = null;
    let parsedSpeed = null;
    let parsedNotify = null;

    for (const key of SCRIPT_EXPORT_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(rawScript, key)) continue;
      const val = rawScript[key];
      if (val === undefined || val === null) continue;

      if (key === CLAIM_ENABLED_KEY || key === OPEN_ENABLED_KEY || key === UI_COLLAPSED_KEY) {
        if (typeof val === 'boolean') {
          clean[key] = String(val);
          count += 1;
        } else if (val === 'true' || val === 'false') {
          clean[key] = val;
          count += 1;
        } else {
          return { ok: false, error: `插件开关字段 ${key} 格式无效。` };
        }
      } else if (key === AUTO_OPEN_KINDS_KEY) {
        let arr = val;
        if (typeof val === 'string') {
          try {
            arr = JSON.parse(val);
          } catch {
            return { ok: false, error: '插件自动开包类型列表 JSON 格式无效。' };
          }
        }
        if (!Array.isArray(arr) || !arr.every(item => typeof item === 'string')) {
          return { ok: false, error: '插件自动开包类型列表必须为字符串数组。' };
        }
        clean[key] = JSON.stringify(arr.filter(k => !MANUAL_ONLY_KINDS.has(k)));
        count += 1;
      } else if (key === STATS_KEY) {
        let obj = val;
        if (typeof val === 'string') {
          try {
            obj = JSON.parse(val);
          } catch {
            return { ok: false, error: '插件统计数据 JSON 格式无效。' };
          }
        }
        const normalized = validateAndNormalizeStats(obj);
        if (!normalized) {
          return { ok: false, error: '插件统计数据结构校验失败。' };
        }
        parsedStats = normalized;
        clean[key] = JSON.stringify(normalized);
        count += 1;
      } else if (key === SPEED_RATE_KEY) {
        let rateNum = null;
        if (typeof val === 'number' && SPEED_RATES.includes(val)) {
          rateNum = val;
        } else if (typeof val === 'string' && /^(1|2|4|8)$/.test(val.trim())) {
          rateNum = Number(val.trim());
        }
        if (rateNum === null) {
          return { ok: false, error: '插件开包倍速配置格式无效（仅支持 1 / 2 / 4 / 8）。' };
        }
        parsedSpeed = rateNum;
        clean[key] = String(rateNum);
        count += 1;
      } else if (key === NOTIFY_MODE_KEY) {
        if (typeof val !== 'string' || !VALID_NOTIFY_MODES.has(val)) {
          return { ok: false, error: '插件出货通知配置格式无效（仅支持 off / ssr / ur）。' };
        }
        parsedNotify = val;
        clean[key] = val;
        count += 1;
      }
    }

    return {
      ok: true,
      script: count > 0 ? clean : null,
      scriptSummary: count > 0 ? summarizeScriptState(parsedStats, parsedSpeed, parsedNotify) : null,
    };
  }

  function parseAndValidateImport(rawText, declaredBytes) {
    const text = String(rawText || '').trim();
    if (!text) {
      return { ok: false, error: '输入内容为空，请先选择文件或粘贴存档 JSON。' };
    }
    const size = Number.isFinite(declaredBytes) ? declaredBytes : byteLengthOf(text);
    if (size > MAX_IMPORT_BYTES) {
      return { ok: false, error: '文件体积超过 20MB 上限，已拒绝导入。' };
    }

    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, error: 'JSON 解析失败，请确认文件完整且未被截断。' };
    }
    if (!isPlainObject(parsed)) {
      return { ok: false, error: '存档根节点必须为 JSON 对象。' };
    }

    let saveObj = null;
    let lang = null;
    let rawScript = null;
    let exportedAt = null;
    let sourceFormat = '';

    if (parsed.format === '100bcards-save-bundle') {
      if (parsed.version !== 1) {
        return { ok: false, error: `不支持的存档包版本：${String(parsed.version)}（仅支持 v1）。` };
      }
      if (!isPlainObject(parsed.game) || !isPlainObject(parsed.game.save)) {
        return { ok: false, error: '存档包缺少有效的 game.save 对象。' };
      }
      saveObj = deepClone(parsed.game.save);
      lang = parsed.game.lang !== undefined ? parsed.game.lang : null;
      rawScript = parsed.script !== undefined ? parsed.script : null;
      exportedAt = typeof parsed.exportedAt === 'string' ? parsed.exportedAt : null;
      sourceFormat = 'bundle';
    } else if (Array.isArray(parsed.keys) && isPlainObject(parsed.packs)) {
      saveObj = deepClone(parsed);
      sourceFormat = 'raw';
    } else {
      return { ok: false, error: '无法识别为 100bcards 存档包或原始游戏存档 JSON。' };
    }

    // Strict game save validation
    if (!Array.isArray(saveObj.keys)) {
      return { ok: false, error: '游戏存档缺少有效的 keys 卡牌数组。' };
    }
    for (let i = 0; i < saveObj.keys.length; i += 1) {
      const k = saveObj.keys[i];
      if (typeof k !== 'string' || !CARD_KEY_RE.test(k)) {
        return { ok: false, error: `游戏存档 keys[${i}] 格式无效（需为 id:age）。` };
      }
    }

    if (saveObj.nameOverrides !== undefined) {
      if (!isPlainObject(saveObj.nameOverrides)) {
        return { ok: false, error: '游戏存档 nameOverrides 字段必须为对象。' };
      }
      for (const [k, v] of Object.entries(saveObj.nameOverrides)) {
        if (!CARD_KEY_RE.test(k)) {
          return { ok: false, error: `游戏存档 nameOverrides["${k}"] 卡牌键格式无效（需为 id:age）。` };
        }
        if (typeof v !== 'string') {
          return { ok: false, error: `游戏存档 nameOverrides["${k}"] 自定义名称必须为字符串。` };
        }
      }
    }

    if (saveObj.pastLives !== undefined) {
      if (!isPlainObject(saveObj.pastLives)) {
        return { ok: false, error: '游戏存档 pastLives 字段必须为对象。' };
      }
      for (const [k, v] of Object.entries(saveObj.pastLives)) {
        if (!CARD_KEY_RE.test(k)) {
          return { ok: false, error: `游戏存档 pastLives["${k}"] 卡牌键格式无效（需为 id:age）。` };
        }
        if (typeof v !== 'string') {
          return { ok: false, error: `游戏存档 pastLives["${k}"] 前世名称必须为字符串。` };
        }
      }
    }

    if (saveObj.packs !== undefined) {
      if (!isPlainObject(saveObj.packs)) {
        return { ok: false, error: '游戏存档 packs 字段必须为对象。' };
      }
      for (const [pk, count] of Object.entries(saveObj.packs)) {
        if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) {
          return { ok: false, error: `游戏存档卡包库存 packs["${pk}"] 必须为非负数字。` };
        }
      }
    }

    if (saveObj.draws !== undefined) {
      if (!Number.isInteger(saveObj.draws) || saveObj.draws < 0) {
        return { ok: false, error: '游戏存档 draws 字段必须为非负整数。' };
      }
    }

    if (saveObj.level !== undefined) {
      if (
        !isPlainObject(saveObj.level) ||
        !Number.isInteger(saveObj.level.lv) ||
        saveObj.level.lv < 1 ||
        typeof saveObj.level.charge !== 'number' ||
        !Number.isFinite(saveObj.level.charge) ||
        saveObj.level.charge < 0
      ) {
        return { ok: false, error: '游戏存档 level 字段格式无效（需包含有效 lv 与 charge）。' };
      }
    }

    if (saveObj.chests !== undefined) {
      if (typeof saveObj.chests !== 'number' || !Number.isFinite(saveObj.chests) || saveObj.chests < 0) {
        return { ok: false, error: '游戏存档 chests 字段必须为非负数字。' };
      }
    }

    if (lang !== null && lang !== undefined) {
      if (typeof lang !== 'string' || lang.length > 16) {
        return { ok: false, error: '游戏语言字段 lang 格式无效。' };
      }
    }

    // baseLimited: true safeguard
    let baseLimitedPatched = false;
    if (isPlainObject(saveObj.packs) && saveObj.baseLimited !== true) {
      saveObj.baseLimited = true;
      baseLimitedPatched = true;
    }

    // Script allowlist validation
    const scriptCheck = validateScriptPayload(rawScript);
    if (!scriptCheck.ok) {
      return { ok: false, error: scriptCheck.error };
    }

    return {
      ok: true,
      sourceFormat,
      exportedAt,
      baseLimitedPatched,
      save: saveObj,
      lang: typeof lang === 'string' && lang ? lang : null,
      script: scriptCheck.script,
      scriptSummary: scriptCheck.scriptSummary,
      summary: summarizeGameSave(saveObj, lang || ''),
    };
  }

  function readImportBackup() {
    try {
      const raw = safeGetItem(IMPORT_BACKUP_KEY);
      if (!raw) return null;
      const checked = parseAndValidateImport(raw, byteLengthOf(raw));
      if (!checked.ok) return null;
      return { raw, parsed: checked };
    } catch {
      return null;
    }
  }

  function commitImport(validated, applyScript) {
    if (!validated || !validated.ok) return false;

    // 1. Engage importLock immediately to drop stale timer writes and pause automation
    importLock = true;
    clearAutomationTimers();
    if (pollTimer !== null) {
      origClearInterval(pollTimer);
      pollTimer = null;
    }

    // 2. Auto-backup current localStorage before overwriting
    try {
      const backupBundle = buildExportBundle(true);
      const ok = safeSetItem(IMPORT_BACKUP_KEY, JSON.stringify(backupBundle));
      if (!ok && backupBundle.script && backupBundle.script[STATS_KEY]) {
        // Quota fallback: backup without highRecords list
        backupBundle.script[STATS_KEY].highRecords = [];
        safeSetItem(IMPORT_BACKUP_KEY, JSON.stringify(backupBundle));
      }
    } catch {
      // Proceed even if backup hits quota
    }

    // 3. Write imported keys strictly through origSetItem
    const wroteSave = safeSetItem(GAME_SAVE_KEY, JSON.stringify(validated.save));
    if (!wroteSave) {
      importLock = false;
      if (domBooted) restartPollTimer();
      importError = '写入本地存档失败，可能是浏览器存储空间不足。';
      renderModalBody();
      return false;
    }

    if (validated.lang) {
      safeSetItem(GAME_LANG_KEY, validated.lang);
    }

    if (applyScript && validated.script) {
      for (const key of SCRIPT_EXPORT_KEYS) {
        if (!Object.prototype.hasOwnProperty.call(validated.script, key)) continue;
        const wrote = safeSetItem(key, validated.script[key]);
        if (!wrote && key === STATS_KEY) {
          // Quota fallback: trim older highRecords to TRIM_HIGH_RECORDS (500)
          try {
            const parsedStats = JSON.parse(validated.script[key]);
            if (
              isPlainObject(parsedStats) &&
              Array.isArray(parsedStats.highRecords) &&
              parsedStats.highRecords.length > TRIM_HIGH_RECORDS
            ) {
              parsedStats.highRecords = parsedStats.highRecords.slice(0, TRIM_HIGH_RECORDS);
              safeSetItem(key, JSON.stringify(parsedStats));
            }
          } catch {
            // Ignore quota fallback error
          }
        }
      }
    }

    // 4. Keep importLock = true and immediately reload so game boots cleanly from new save
    try {
      window.location.reload();
    } catch {
      // Ignore reload errors in non-browser harnesses
    }
    return true;
  }

  function downloadJsonText(filename, text) {
    const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    origSetTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore
      }
    }, 1000);
  }

  async function copyTextToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'readonly');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return Boolean(ok);
  }

  // ============================================================================
  // 9. Automation Engine (Independent Auto-Claim & Auto-Open)
  // ============================================================================
  function currentScreen() {
    return (document.body && document.body.dataset && document.body.dataset.screen) || '';
  }

  function visible(element) {
    if (!element || element.hidden) return false;
    if (typeof element.getClientRects === 'function') {
      return element.getClientRects().length > 0;
    }
    return true;
  }

  function isLevelDialogVisible() {
    const el = document.getElementById('levelDialog');
    return Boolean(el && !el.hidden);
  }

  function hasNativeOpenDialog() {
    return Boolean(document.querySelector('dialog[open]'));
  }

  function hasBlockingModal() {
    return hasNativeOpenDialog() || isLevelDialogVisible();
  }

  function nextGoldLevel(claimedLevel) {
    const cur = Number.isFinite(Number(claimedLevel)) && Number(claimedLevel) > 0
      ? Math.floor(Number(claimedLevel))
      : 0;
    return (Math.floor(cur / 10) + 1) * 10;
  }

  function hasMarketClaimable(save, now, marketBtn) {
    if (!marketBtn || marketBtn.hidden || !visible(marketBtn)) return false;
    if (marketBtn.classList.contains('nudge')) return true;
    if (now < emptyMarketCooldownUntil) return false;

    const lv = Math.max(1, Number(save && save.level && save.level.lv) || 1);
    if (lv < 2) return false;

    const m = save && save.market;
    const slot = `15m#${Math.floor(now / 900000)}`;
    if (!isPlainObject(m)) return true;
    if (m.slot !== slot) return true;
    if (!Array.isArray(m.claimed) || m.claimed.length < 6) return true;
    if (now >= (Number(m.baseAt) || 0) + 300000) return true;
    if (lv >= nextGoldLevel(m.goldClaimLevel || 0)) return true;
    return false;
  }

  function availableClaims() {
    const market = document.getElementById('marketView');
    if (!visible(market)) return [];
    return [...market.querySelectorAll('button[data-base], button[data-claim], button[data-free]')]
      .filter(button => !button.disabled && visible(button));
  }

  function clearAutomationTimers() {
    if (claimTimer !== null) {
      origClearTimeout(claimTimer);
      claimTimer = null;
    }
    if (returnTimer !== null) {
      origClearTimeout(returnTimer);
      returnTimer = null;
    }
    pendingReturnHome = false;
    returnScheduled = false;
  }

  function restartPollTimer() {
    if (pollTimer !== null) {
      origClearInterval(pollTimer);
      pollTimer = null;
    }
    if (!domBooted || importLock) return;
    pollTimer = origSetInterval(checkAutomation, scaledMs(POLL_INTERVAL_MS, 180));
  }

  function setStatus(msg) {
    if (typeof msg === 'string' && msg) {
      statusMessage = msg;
    }
    const el = document.querySelector('#bc-helper-widget .bc-status-line');
    if (el) {
      el.textContent = statusMessage;
      el.title = statusMessage;
    }
  }

  function claimMarketPacks() {
    if (!autoClaimEnabled || importLock) return false;
    const buttons = availableClaims();
    if (!buttons.length) {
      if (!claimedAnyInMarketVisit) {
        emptyMarketCooldownUntil = Date.now() + EMPTY_MARKET_COOLDOWN_MS;
      }
      setStatus('市场已检查，暂无可领取卡包');
      if (pendingReturnHome && !returnScheduled) {
        returnScheduled = true;
        returnTimer = origSetTimeout(() => {
          returnTimer = null;
          if (!autoClaimEnabled || importLock) {
            pendingReturnHome = false;
            returnScheduled = false;
            return;
          }
          const homeButton = document.getElementById('homeButton');
          if (currentScreen() === 'market' && homeButton && !homeButton.hidden) {
            homeButton.click();
          }
          pendingReturnHome = false;
          returnScheduled = false;
          setStatus('领取完成，已返回主页');
        }, scaledMs(RETURN_DELAY_MS, 150));
      }
      return false;
    }

    const button = buttons[0];
    button.click();
    claimedAnyInMarketVisit = true;
    lastClaimAt = Date.now();
    setStatus('正在领取可用卡包');
    claimTimer = origSetTimeout(() => {
      claimTimer = null;
      claimMarketPacks();
    }, scaledMs(CLAIM_DELAY_MS, 120));
    return true;
  }

  function availableSelectedPack(save) {
    if (!isPlainObject(save) || !isPlainObject(save.packs)) return null;
    const selected = selectedKinds();
    if (!selected.size) return null;

    const current = String(save.currentPack || '');
    const owned = Object.keys(save.packs).filter(key => Number(save.packs[key]) > 0);
    const currentKind = current.split(':')[0];
    if (
      current &&
      owned.includes(current) &&
      !MANUAL_ONLY_KINDS.has(currentKind) &&
      selected.has(currentKind)
    ) {
      return { key: current, kind: currentKind };
    }
    for (let i = 0; i < owned.length; i += 1) {
      const key = owned[i];
      const kind = key.split(':')[0];
      if (!MANUAL_ONLY_KINDS.has(kind) && selected.has(kind)) {
        return { key, kind };
      }
    }
    return null;
  }

  function tickActiveOpening(now, screen) {
    if (!autoOpenEnabled || (openPhase !== 'opening' && openPhase !== 'batch-opening')) return false;
    const isBatch = openPhase === 'batch-opening';
    const openWaitMs = scaledMs(OPEN_WAIT_MS, 120);
    const openTimeoutMs = scaledMs(OPEN_TIMEOUT_MS, 8000);
    const batchWatchdogMs = Math.max(openTimeoutMs, 15000);

    if (screen === 'home') {
      const pouch = document.getElementById('pouch');
      const baseBatchBtn = isBatch ? document.getElementById('baseBatchButton') : null;
      const pouchBusy = Boolean(pouch && pouch.getAttribute('aria-busy') === 'true');
      const batchBtnBusy = Boolean(baseBatchBtn && baseBatchBtn.disabled);
      if (pouchBusy || batchBtnBusy) {
        if (now - openActionAt > (isBatch ? batchWatchdogMs : openTimeoutMs)) {
          openPhase = '';
          return false;
        }
        return true;
      }
      if (now - openActionAt >= openWaitMs) {
        openPhase = '';
        return false;
      }
      return true;
    }

    if (screen === 'result') {
      const cardStage = document.getElementById('cardStage');
      const advancing = Boolean(cardStage && cardStage.classList.contains('advancing'));
      const againButton = document.getElementById('againButton');
      const againVisible = visible(againButton);

      // During official base-pack batch opening, .cta-row (#againButton) stays hidden until the final card
      if (isBatch && !againVisible) {
        if (now - openActionAt > batchWatchdogMs) {
          openPhase = '';
          return false;
        }
        const left = Number(lastSave && lastSave.packs && lastSave.packs[BASIC_PACK_KEY]) || 0;
        setStatus(left > 0 ? `基础包连抽中（剩余 ${left} 包）` : '基础包连抽收尾中');
        return true;
      }

      const clickWaitMs = isBatch ? scaledMs(450, 80) : openWaitMs;
      if (
        !advancing &&
        againVisible &&
        !againButton.disabled &&
        !againButton.closest('.waiting') &&
        now - openActionAt >= clickWaitMs
      ) {
        againButton.click();
        openActionAt = now;
        if (isBatch) {
          openPhase = 'opening';
          setStatus('基础包连抽完成，正在返回主页');
        } else {
          setStatus('正在推进开包结果');
        }
      } else if (now - openActionAt > (isBatch ? batchWatchdogMs : openTimeoutMs)) {
        openPhase = '';
        return false;
      }
      return true;
    }

    if (now - openActionAt > (isBatch ? batchWatchdogMs : openTimeoutMs)) {
      openPhase = '';
      return false;
    }
    return true;
  }

  function tickAutoOpenHome(now) {
    if (!autoOpenEnabled) return;
    if (hasBlockingModal()) return;
    if (document.body.classList.contains('chest-collecting')) return;

    const stage = document.getElementById('stage');
    const swapping = Boolean(stage && stage.classList.contains('swapping'));
    if (openPhase === 'switching') {
      const save = readGameSave() || {};
      const target = availableSelectedPack(save);
      if (!swapping && (!target || save.currentPack === target.key)) {
        openPhase = '';
      } else if (now - openActionAt < scaledMs(SWITCH_TIMEOUT_MS, 1500)) {
        return;
      } else {
        openPhase = '';
      }
    }

    if (swapping || (stage && stage.classList.contains('no-packs'))) return;

    const kinds = selectedKinds();
    if (!kinds.size) {
      setStatus('自动开包已开，请先勾选开包类型');
      return;
    }

    const save = readGameSave() || {};
    const target = availableSelectedPack(save);
    if (!target) return;

    const current = String(save.currentPack || '');
    if (current !== target.key) {
      const trayPack = [...document.querySelectorAll('#tray [data-pack]')].find(
        item => item.dataset.pack === target.key
      );
      if (!trayPack) return;
      trayPack.click();
      openActionAt = now;
      openPhase = 'switching';
      setStatus(`正在切换卡包：${getPackName(target.kind)}`);
      return;
    }

    const pouch = document.getElementById('pouch');
    if (pouch && pouch.getAttribute('aria-busy') === 'true') return;

    // Prefer official base-pack batch open (#baseBatchButton, unlocked at Lv 20) for base:1
    if (target.key === BASIC_PACK_KEY) {
      const baseBatchBtn = document.getElementById('baseBatchButton');
      if (visible(baseBatchBtn) && !baseBatchBtn.disabled) {
        baseBatchBtn.click();
        openPhase = 'batch-opening';
        openActionAt = now;
        const cnt = Number(save.packs && save.packs[BASIC_PACK_KEY]) || 0;
        setStatus(cnt > 1 ? `正在基础包连抽（${cnt} 包）` : '正在基础包连抽');
        return;
      }
    }

    if (!visible(pouch)) return;
    pouch.click();
    openPhase = 'opening';
    openActionAt = now;
    setStatus(`正在自动开包：${getPackName(target.kind)}`);
  }

  function checkAutomation() {
    if (!domBooted) return;
    ensurePersonCardObserver();
    renderPackOptions();

    if (importLock) return;
    if (document.visibilityState !== 'visible') return;

    if (!autoClaimEnabled && !autoOpenEnabled) {
      clearAutomationTimers();
      openPhase = '';
      levelDialogSeenAt = 0;
      return;
    }

    const now = Date.now();
    const claimDelayMs = scaledMs(CLAIM_DELAY_MS, 120);

    // Handle #levelDialog (<div role="dialog" id="levelDialog">) with scaled grace
    if (isLevelDialogVisible()) {
      if (!levelDialogSeenAt) {
        levelDialogSeenAt = now;
      } else if (now - levelDialogSeenAt >= scaledMs(LEVEL_DIALOG_DELAY_MS, 200)) {
        const okBtn = document.getElementById('levelDialogOk');
        if (okBtn && !okBtn.disabled) {
          okBtn.click();
          levelDialogSeenAt = 0;
          setStatus('已自动确认升级提示');
        }
      }
      return;
    }
    levelDialogSeenAt = 0;

    // Never auto-dismiss native <dialog open> (past/namesake input, gift, settings)
    if (hasNativeOpenDialog()) return;

    const screen = currentScreen();

    // Market screen handling (Auto-Claim only)
    if (screen === 'market') {
      if (autoClaimEnabled && !claimTimer && (!lastClaimAt || now - lastClaimAt >= claimDelayMs)) {
        claimMarketPacks();
      }
      return;
    }

    // Active opening sequence takes precedence over switching away to market
    if (tickActiveOpening(now, screen)) {
      return;
    }

    if (screen !== 'home') return;
    if (document.body.classList.contains('chest-collecting')) return;

    // Auto-Claim Priority 1: #levelChest
    if (autoClaimEnabled) {
      const levelChest = document.getElementById('levelChest');
      if (
        levelChest &&
        levelChest.classList.contains('has') &&
        levelChest.getAttribute('aria-busy') !== 'true' &&
        now - lastChestClickAt > scaledMs(CHEST_WAIT_MS, 1000)
      ) {
        levelChest.click();
        lastChestClickAt = now;
        setStatus('正在领取经验宝箱');
        return;
      }
    }

    // Auto-Claim Priority 2: Market entry
    if (autoClaimEnabled && !pendingReturnHome) {
      const save = readGameSave() || {};
      const marketButton = document.getElementById('marketButton');
      if (hasMarketClaimable(save, now, marketButton)) {
        pendingReturnHome = true;
        claimedAnyInMarketVisit = false;
        setStatus('发现可领卡包，正在打开市场');
        marketButton.click();
        claimTimer = origSetTimeout(() => {
          claimTimer = null;
          if (!autoClaimEnabled || importLock) {
            pendingReturnHome = false;
            return;
          }
          if (currentScreen() !== 'market') {
            pendingReturnHome = false;
            setStatus('市场暂不可用');
            return;
          }
          claimMarketPacks();
        }, claimDelayMs);
        return;
      }
    }

    // Auto-Open Priority 3: Pack switch & tear
    if (autoOpenEnabled) {
      tickAutoOpenHome(now);
    }
  }

  // ============================================================================
  // 10. UI Styling (100bcards.com Native Plum-Lacquer + Warm Ivory Parchment)
  // ============================================================================
  function injectStyles() {
    if (document.getElementById('bc-helper-style')) return;
    const style = document.createElement('style');
    style.id = 'bc-helper-style';
    style.textContent = `
      /* ===== Compact Floating Widget: Deep Plum-Lacquer (#sharedDock / .lu-panel) ===== */
      #bc-helper-widget {
        --bc-sans: var(--sans, system-ui, "PingFang SC", "Microsoft YaHei", sans-serif);
        --bc-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        --bc-ease: var(--ease, cubic-bezier(.2, .8, .2, 1));
        position: fixed;
        z-index: 999999;
        right: 16px;
        bottom: 16px;
        width: 252px;
        max-width: calc(100vw - 24px);
        max-height: calc(100vh - 32px);
        overflow-y: auto;
        box-sizing: border-box;
        font-family: var(--bc-sans);
        font-size: 13px;
        line-height: 1.4;
        color: #f3ead6;
        background: linear-gradient(180deg, #3a3152, #1f1933);
        border: 1px solid #e6c27a8c;
        border-radius: 14px;
        box-shadow: 0 10px 28px rgba(18, 12, 30, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.08);
        padding: 10px 12px;
        text-align: left;
        font-variant-numeric: tabular-nums;
      }
      #bc-helper-widget *,
      #bc-modal-overlay * {
        box-sizing: border-box;
      }
      #bc-helper-widget button,
      #bc-helper-widget input,
      #bc-modal-overlay button,
      #bc-modal-overlay input,
      #bc-modal-overlay textarea {
        font-family: inherit;
      }
      #bc-helper-widget :focus-visible,
      #bc-modal-overlay :focus-visible {
        outline: 2px solid #e6c27a;
        outline-offset: 2px;
      }

      /* Collapsed Pill Mode */
      #bc-helper-widget.is-collapsed {
        width: auto;
        padding: 4px 6px 4px 10px;
        border-radius: 999px;
      }
      #bc-helper-widget .bc-pill-bar {
        display: none;
        align-items: center;
        gap: 8px;
        min-height: 28px;
      }
      #bc-helper-widget.is-collapsed .bc-pill-bar {
        display: flex;
      }
      #bc-helper-widget.is-collapsed .bc-expanded-body {
        display: none;
      }
      #bc-helper-widget .bc-dots {
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }
      #bc-helper-widget .bc-dot {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: #6f677d;
        transition: background-color 160ms var(--bc-ease);
      }
      #bc-helper-widget .bc-dot.is-claim-on {
        background: #e6c27a;
      }
      #bc-helper-widget .bc-dot.is-open-on {
        background: #78db73;
      }
      #bc-helper-widget .bc-pill-label {
        font-size: 12px;
        font-weight: 600;
        color: #f3ead6;
      }
      #bc-helper-widget .bc-pill-speed {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        height: 18px;
        padding: 0 6px;
        border-radius: 999px;
        background: linear-gradient(180deg, #ffefb0, #f0b83c);
        color: #3a2206;
        font-size: 10px;
        font-weight: 700;
        line-height: 1;
        letter-spacing: 0.01em;
      }
      #bc-helper-widget .bc-pill-speed[hidden] {
        display: none !important;
      }
      #bc-helper-widget .bc-pill-btn {
        border: 1px solid rgba(230, 194, 122, 0.34);
        background: rgba(255, 255, 255, 0.08);
        color: #f3ead6;
        border-radius: 999px;
        height: 24px;
        padding: 0 9px;
        font-size: 11px;
        font-weight: 500;
        cursor: pointer;
        transition: background-color 150ms var(--bc-ease), border-color 150ms var(--bc-ease);
      }
      #bc-helper-widget .bc-pill-btn:hover {
        background: rgba(230, 194, 122, 0.18);
        border-color: rgba(230, 194, 122, 0.6);
      }

      /* Expanded Widget Header */
      #bc-helper-widget .bc-w-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        height: 28px;
        margin-bottom: 8px;
      }
      #bc-helper-widget .bc-w-title-group {
        display: flex;
        align-items: baseline;
        gap: 6px;
      }
      #bc-helper-widget .bc-w-title {
        font-size: 13px;
        font-weight: 600;
        color: #f8f1e1;
        letter-spacing: 0.01em;
      }
      #bc-helper-widget .bc-w-ver {
        font-size: 11px;
        font-weight: 500;
        color: #c7bdcf;
      }
      #bc-helper-widget .bc-icon-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 28px;
        height: 28px;
        padding: 0;
        border: 1px solid transparent;
        border-radius: 8px;
        background: transparent;
        color: #c7bdcf;
        cursor: pointer;
        transition: background-color 150ms var(--bc-ease), color 150ms var(--bc-ease), border-color 150ms var(--bc-ease);
      }
      #bc-helper-widget .bc-icon-btn:hover {
        background: rgba(255, 255, 255, 0.08);
        color: #f3ead6;
        border-color: rgba(230, 194, 122, 0.28);
      }

      /* Switch Rows */
      #bc-helper-widget .bc-switch-list {
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      #bc-helper-widget .bc-switch-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        min-height: 32px;
        padding: 4px 8px;
        border-radius: 8px;
        background: rgba(255, 255, 255, 0.05);
        box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.07);
      }
      #bc-helper-widget .bc-switch-meta {
        display: flex;
        flex-direction: column;
        min-width: 0;
      }
      #bc-helper-widget .bc-switch-label {
        font-size: 12px;
        font-weight: 600;
        color: #f3ead6;
        line-height: 1.25;
      }
      #bc-helper-widget .bc-switch-sub {
        font-size: 10px;
        color: #b4a9c0;
        line-height: 1.2;
      }
      #bc-helper-widget .bc-switch {
        position: relative;
        flex: 0 0 auto;
        width: 36px;
        height: 20px;
        padding: 0;
        border: 1px solid rgba(255, 255, 255, 0.14);
        border-radius: 999px;
        background: #483f5b;
        cursor: pointer;
        transition: background-color 160ms var(--bc-ease), border-color 160ms var(--bc-ease);
      }
      #bc-helper-widget .bc-switch::after {
        content: "";
        position: absolute;
        top: 2px;
        left: 2px;
        width: 14px;
        height: 14px;
        border-radius: 50%;
        background: #e9e2f0;
        transition: transform 160ms var(--bc-ease), background-color 160ms var(--bc-ease);
      }
      #bc-helper-widget .bc-switch[aria-checked="true"]::after {
        transform: translateX(16px);
      }
      #bc-helper-widget .bc-switch.bc-switch-claim[aria-checked="true"] {
        background: linear-gradient(180deg, #ffefb0, #f0b83c);
        border-color: #e6c27a;
      }
      #bc-helper-widget .bc-switch.bc-switch-claim[aria-checked="true"]::after {
        background: #3a2206;
      }
      #bc-helper-widget .bc-switch.bc-switch-open[aria-checked="true"] {
        background: linear-gradient(180deg, #8fe07a, #35b04f);
        border-color: #8ff08a;
      }
      #bc-helper-widget .bc-switch.bc-switch-open[aria-checked="true"]::after {
        background: #172b1b;
      }

      /* Shared Segmented Pill Controls (Speed & Notification) */
      #bc-helper-widget .bc-seg-pill {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        padding: 2px;
        border-radius: 7px;
        background: rgba(18, 13, 30, 0.52);
        border: 1px solid rgba(255, 255, 255, 0.08);
      }
      #bc-helper-widget .bc-seg-pill-full {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        width: 100%;
      }
      #bc-helper-widget .bc-seg-opt {
        height: 22px;
        min-width: 28px;
        padding: 0 6px;
        border: 0;
        border-radius: 5px;
        background: transparent;
        color: #c7bdcf;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
        transition: background-color 140ms var(--bc-ease), color 140ms var(--bc-ease);
      }
      #bc-helper-widget .bc-seg-opt:hover {
        color: #f8f1e1;
        background: rgba(255, 255, 255, 0.07);
      }
      #bc-helper-widget .bc-seg-opt[aria-checked="true"] {
        background: linear-gradient(180deg, #ffefb0, #f0b83c);
        color: #3a2206;
        box-shadow: 0 1px 2px rgba(18, 12, 30, 0.3);
      }
      #bc-helper-widget .bc-speed-row {
        min-height: 34px;
        gap: 8px;
      }
      #bc-helper-widget .bc-notify-row {
        flex-direction: column;
        align-items: stretch;
        gap: 5px;
        padding: 5px 8px 6px;
      }
      #bc-helper-widget .bc-notify-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      #bc-helper-widget .bc-notify-test-btn {
        height: 20px;
        padding: 0 7px;
        border: 1px solid rgba(230, 194, 122, 0.34);
        border-radius: 5px;
        background: rgba(255, 255, 255, 0.06);
        color: #e6c27a;
        font-size: 10px;
        font-weight: 500;
        cursor: pointer;
        transition: background-color 140ms var(--bc-ease), border-color 140ms var(--bc-ease), color 140ms var(--bc-ease);
      }
      #bc-helper-widget .bc-notify-test-btn:hover {
        background: rgba(230, 194, 122, 0.16);
        border-color: rgba(230, 194, 122, 0.65);
        color: #ffefb0;
      }
      #bc-helper-widget .bc-notify-hint {
        font-size: 10px;
        line-height: 1.3;
        color: #e6c27a;
      }
      #bc-helper-widget .bc-notify-hint.is-warn {
        color: #f3a6a6;
      }
      #bc-helper-widget .bc-notify-hint[hidden] {
        display: none !important;
      }

      /* Status Line */
      #bc-helper-widget .bc-status-line {
        margin-top: 8px;
        padding: 0 2px;
        min-height: 16px;
        font-size: 11px;
        color: #c7bdcf;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      /* Pack Selector Details */
      #bc-helper-widget .bc-packs-details {
        margin-top: 8px;
        padding-top: 8px;
        border-top: 1px solid rgba(230, 194, 122, 0.22);
      }
      #bc-helper-widget .bc-packs-summary {
        display: flex;
        align-items: center;
        justify-content: space-between;
        list-style: none;
        cursor: pointer;
        font-size: 12px;
        font-weight: 600;
        color: #f3ead6;
        padding: 2px 0;
        user-select: none;
      }
      #bc-helper-widget .bc-packs-summary::-webkit-details-marker {
        display: none;
      }
      #bc-helper-widget .bc-packs-title {
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }
      #bc-helper-widget .bc-packs-chevron {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: #c7bdcf;
        transition: transform 160ms var(--bc-ease), color 160ms var(--bc-ease);
      }
      #bc-helper-widget .bc-packs-details[open] .bc-packs-chevron {
        transform: rotate(90deg);
        color: #e6c27a;
      }
      #bc-helper-widget .bc-packs-count {
        font-size: 11px;
        font-weight: 500;
        color: #e6c27a;
      }
      #bc-helper-widget .bc-packs-controls {
        display: flex;
        align-items: center;
        gap: 6px;
        margin-top: 8px;
      }
      #bc-helper-widget .bc-pack-search {
        flex: 1 1 auto;
        min-width: 0;
        height: 28px;
        padding: 0 8px;
        border: 1px solid rgba(230, 194, 122, 0.28);
        border-radius: 8px;
        background: rgba(18, 13, 30, 0.5);
        color: #f3ead6;
        font-size: 11px;
      }
      #bc-helper-widget .bc-pack-search::placeholder {
        color: #9388a1;
      }
      #bc-helper-widget .bc-packs-actions {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin: 6px 0;
        gap: 6px;
      }
      #bc-helper-widget .bc-quiet-btn {
        flex: 1 1 0;
        height: 24px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        border-radius: 6px;
        background: rgba(255, 255, 255, 0.05);
        color: #d8cfe0;
        font-size: 11px;
        cursor: pointer;
        transition: background-color 140ms var(--bc-ease), border-color 140ms var(--bc-ease);
      }
      #bc-helper-widget .bc-quiet-btn:hover {
        background: rgba(230, 194, 122, 0.14);
        border-color: rgba(230, 194, 122, 0.45);
        color: #f8f1e1;
      }
      #bc-helper-widget .bc-pack-list {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 4px 6px;
        max-height: 168px;
        overflow-y: auto;
        padding-right: 2px;
      }
      #bc-helper-widget .bc-pack-option {
        display: flex;
        align-items: center;
        gap: 5px;
        min-width: 0;
        font-size: 11px;
        color: #e9e0cf;
        cursor: pointer;
        padding: 2px 3px;
        border-radius: 6px;
      }
      #bc-helper-widget .bc-pack-option:hover:not(.is-disabled) {
        background: rgba(255, 255, 255, 0.07);
      }
      #bc-helper-widget .bc-pack-option.is-disabled {
        opacity: 0.56;
        cursor: not-allowed;
      }
      #bc-helper-widget .bc-pack-option input {
        margin: 0;
        flex: 0 0 auto;
        accent-color: #e6c27a;
      }
      #bc-helper-widget .bc-pack-name {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      #bc-helper-widget .bc-manual-tag {
        flex: 0 0 auto;
        font-size: 9px;
        padding: 0 4px;
        border-radius: 4px;
        background: rgba(255, 255, 255, 0.1);
        color: #c7bdcf;
      }
      #bc-helper-widget .bc-pack-empty {
        grid-column: 1 / -1;
        padding: 8px 4px;
        text-align: center;
        font-size: 11px;
        color: #9388a1;
      }

      /* Widget Footer CTA */
      #bc-helper-widget .bc-w-footer {
        margin-top: 8px;
        padding-top: 8px;
        border-top: 1px solid rgba(230, 194, 122, 0.22);
      }
      #bc-helper-widget .bc-open-modal-btn {
        display: flex;
        align-items: center;
        justify-content: space-between;
        width: 100%;
        height: 32px;
        padding: 0 10px;
        border: 1px solid rgba(230, 194, 122, 0.45);
        border-radius: 8px;
        background: linear-gradient(180deg, rgba(230, 194, 122, 0.16), rgba(230, 194, 122, 0.08));
        color: #f8f1e1;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        transition: background-color 150ms var(--bc-ease), border-color 150ms var(--bc-ease);
      }
      #bc-helper-widget .bc-open-modal-btn:hover {
        background: linear-gradient(180deg, rgba(230, 194, 122, 0.25), rgba(230, 194, 122, 0.13));
        border-color: #e6c27a;
      }
      #bc-helper-widget .bc-open-modal-meta {
        font-size: 11px;
        font-weight: 500;
        color: #e6c27a;
      }

      /* ===== Expandable Modal: Warm Ivory Parchment (Cards / Binder / Dialogs) ===== */
      #bc-modal-overlay {
        --bc-sans: var(--sans, system-ui, "PingFang SC", "Microsoft YaHei", sans-serif);
        --bc-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        --bc-ease: var(--ease, cubic-bezier(.2, .8, .2, 1));
        --bc-ink: var(--ink, #221b25);
        --bc-dim: var(--dim, #7b7384);
        --bc-gold: var(--gold, #a7772f);
        --bc-gold2: var(--gold2, #8a5a1c);
        position: fixed;
        inset: 0;
        z-index: 1000000;
        display: none;
        align-items: center;
        justify-content: center;
        padding: 16px;
        background: rgba(22, 16, 32, 0.56);
        backdrop-filter: blur(2px);
        font-family: var(--bc-sans);
        color: var(--bc-ink);
        font-variant-numeric: tabular-nums;
      }
      #bc-modal-overlay.is-open {
        display: flex;
      }
      #bc-modal-overlay .bc-modal-sheet {
        display: flex;
        flex-direction: column;
        width: 100%;
        max-width: 640px;
        max-height: 86vh;
        background: linear-gradient(180deg, #ffffff, #f6f3ec);
        border: 1px solid #e1d6c2;
        border-radius: 16px;
        box-shadow: 0 18px 48px rgba(34, 27, 37, 0.26);
        text-align: left;
        overflow: hidden;
      }
      #bc-modal-overlay .bc-modal-header {
        flex: 0 0 auto;
        display: flex;
        flex-direction: column;
        gap: 12px;
        padding: 16px 20px 12px;
        border-bottom: 1px solid #e4dccb;
        background: linear-gradient(180deg, #ffffff, #faf6ee);
      }
      #bc-modal-overlay .bc-modal-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
      }
      #bc-modal-overlay .bc-modal-title {
        margin: 0;
        font-size: 16px;
        font-weight: 600;
        color: var(--bc-ink);
      }
      #bc-modal-overlay .bc-modal-close {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 32px;
        height: 32px;
        padding: 0;
        border: 1px solid #e1d6c2;
        border-radius: 8px;
        background: #faf7f0;
        color: #5c5263;
        cursor: pointer;
        transition: background-color 140ms var(--bc-ease), color 140ms var(--bc-ease), border-color 140ms var(--bc-ease);
      }
      #bc-modal-overlay .bc-modal-close:hover {
        background: #f1e7d3;
        color: var(--bc-ink);
        border-color: #d2c1a2;
      }

      /* Segmented Tabs */
      #bc-modal-overlay .bc-tabs {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 4px;
        padding: 4px;
        background: #f1ebdf;
        border: 1px solid #e4dccb;
        border-radius: 10px;
      }
      #bc-modal-overlay .bc-tab-btn {
        height: 32px;
        padding: 0 10px;
        border: 1px solid transparent;
        border-radius: 7px;
        background: transparent;
        color: #5c5263;
        font-size: 13px;
        font-weight: 500;
        cursor: pointer;
        transition: background-color 150ms var(--bc-ease), color 150ms var(--bc-ease), border-color 150ms var(--bc-ease);
      }
      #bc-modal-overlay .bc-tab-btn:hover {
        color: var(--bc-ink);
      }
      #bc-modal-overlay .bc-tab-btn[aria-selected="true"] {
        background: #ffffff;
        color: var(--bc-ink);
        font-weight: 600;
        border-color: #dfd3bd;
        box-shadow: 0 1px 3px rgba(34, 27, 37, 0.08);
      }

      /* Modal Scrollable Body */
      #bc-modal-overlay .bc-modal-body {
        flex: 1 1 auto;
        overflow-y: auto;
        padding: 16px 20px 20px;
      }

      /* Cards inside Modal */
      #bc-modal-overlay .bc-card {
        background: linear-gradient(180deg, #fbf6ea, #f1e7d3);
        border: 1px solid #e1d6c2;
        border-radius: 12px;
        padding: 16px;
      }
      #bc-modal-overlay .bc-card-plain {
        background: #fffdf8;
        border: 1px solid #e4dccb;
        border-radius: 12px;
        padding: 14px 16px;
      }
      #bc-modal-overlay .bc-stack {
        display: flex;
        flex-direction: column;
        gap: 12px;
      }

      /* Hero Luck Card */
      #bc-modal-overlay .bc-luck-hero {
        border-top: 2px solid #c99b42;
        display: grid;
        grid-template-columns: minmax(150px, auto) 1fr;
        gap: 16px;
        align-items: center;
      }
      #bc-modal-overlay .bc-luck-score-col {
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      #bc-modal-overlay .bc-luck-kicker {
        font-size: 11px;
        font-weight: 500;
        color: var(--bc-dim);
      }
      #bc-modal-overlay .bc-luck-number-row {
        display: flex;
        align-items: baseline;
        gap: 4px;
      }
      #bc-modal-overlay .bc-luck-number {
        font-size: 32px;
        font-weight: 600;
        line-height: 1.05;
        color: var(--bc-ink);
      }
      #bc-modal-overlay .bc-luck-denom {
        font-size: 13px;
        color: var(--bc-dim);
      }
      #bc-modal-overlay .bc-luck-tier {
        display: inline-flex;
        align-items: center;
        width: fit-content;
        margin-top: 2px;
        padding: 2px 8px;
        border-radius: 6px;
        font-size: 12px;
        font-weight: 600;
        background: #efe4cc;
        color: var(--bc-gold2);
        border: 1px solid #dfd0b0;
      }
      #bc-modal-overlay .bc-gauge-col {
        display: flex;
        flex-direction: column;
        gap: 8px;
        min-width: 0;
      }
      #bc-modal-overlay .bc-gauge-track {
        position: relative;
        height: 10px;
        border-radius: 999px;
        background: #e4dccb;
        overflow: hidden;
      }
      #bc-modal-overlay .bc-gauge-midtick {
        position: absolute;
        left: 50%;
        top: 0;
        bottom: 0;
        width: 1px;
        background: rgba(34, 27, 37, 0.35);
        z-index: 2;
      }
      #bc-modal-overlay .bc-gauge-fill {
        position: absolute;
        top: 0;
        bottom: 0;
        border-radius: 999px;
        transition: left 200ms var(--bc-ease), width 200ms var(--bc-ease);
      }
      #bc-modal-overlay .bc-gauge-fill.is-lucky {
        background: linear-gradient(90deg, #c99b42, #a7772f);
      }
      #bc-modal-overlay .bc-gauge-fill.is-unlucky {
        background: linear-gradient(90deg, #746489, #8d7ea1);
      }
      #bc-modal-overlay .bc-gauge-scale {
        display: flex;
        justify-content: space-between;
        font-size: 11px;
        color: var(--bc-dim);
      }
      #bc-modal-overlay .bc-luck-note {
        margin: 0;
        font-size: 12px;
        color: #5c5263;
        line-height: 1.45;
      }

      /* 3 KPI Tiles */
      #bc-modal-overlay .bc-kpi-grid {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 10px;
      }
      #bc-modal-overlay .bc-kpi-tile {
        background: #fffdf8;
        border: 1px solid #e4dccb;
        border-radius: 12px;
        padding: 12px;
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      #bc-modal-overlay .bc-kpi-label {
        font-size: 11px;
        color: var(--bc-dim);
      }
      #bc-modal-overlay .bc-kpi-value {
        font-size: 20px;
        font-weight: 600;
        color: var(--bc-ink);
        line-height: 1.15;
      }
      #bc-modal-overlay .bc-kpi-sub {
        font-size: 11px;
        color: #5c5263;
      }

      /* 5-Tier Table & Authentic Rarity Chips */
      #bc-modal-overlay .bc-tier-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 12px;
      }
      #bc-modal-overlay .bc-tier-table th {
        text-align: left;
        font-size: 11px;
        font-weight: 500;
        color: var(--bc-dim);
        padding: 0 6px 8px;
        border-bottom: 1px solid #e4dccb;
      }
      #bc-modal-overlay .bc-tier-table th.is-num,
      #bc-modal-overlay .bc-tier-table td.is-num {
        text-align: right;
      }
      #bc-modal-overlay .bc-tier-table td {
        padding: 8px 6px;
        border-bottom: 1px solid #efe7d9;
        vertical-align: middle;
      }
      #bc-modal-overlay .bc-tier-table tr:last-child td {
        border-bottom: none;
      }
      #bc-modal-overlay .bc-rarity-chip {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 40px;
        height: 22px;
        padding: 0 7px;
        border-radius: 6px;
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.02em;
      }
      #bc-modal-overlay .bc-rarity-N {
        background: #e4dccd;
        color: #6a6256;
      }
      #bc-modal-overlay .bc-rarity-R {
        background: linear-gradient(120deg, #1d4590, #3f78d6 55%, #1d4590);
        color: #eef6ff;
      }
      #bc-modal-overlay .bc-rarity-SR {
        background: linear-gradient(120deg, #4f2796, #8d5fe0 55%, #4f2796);
        color: #f8efff;
      }
      #bc-modal-overlay .bc-rarity-SSR {
        background: linear-gradient(120deg, #a86c0d, #f3cf68 50%, #a86c0d);
        color: #3a2500;
      }
      #bc-modal-overlay .bc-rarity-UR {
        background: var(--holo, linear-gradient(110deg, #ff3d7f, #ff9f0a, #f5c400, #18c98f, #2f9bff, #a855f7, #ff3d7f));
        background-size: 200% 100%;
        color: #ffffff;
        text-shadow: 0 1px 1.5px rgba(0, 0, 0, 0.5);
      }
      #bc-modal-overlay .bc-bar-cell {
        width: 110px;
      }
      #bc-modal-overlay .bc-bar-track {
        height: 6px;
        border-radius: 999px;
        background: #ede5d6;
        overflow: hidden;
      }
      #bc-modal-overlay .bc-bar-fill {
        height: 100%;
        border-radius: 999px;
      }
      #bc-modal-overlay .bc-bar-N { background: #a89f8f; }
      #bc-modal-overlay .bc-bar-R { background: #3772d1; }
      #bc-modal-overlay .bc-bar-SR { background: #7f53d6; }
      #bc-modal-overlay .bc-bar-SSR { background: #d4961f; }
      #bc-modal-overlay .bc-bar-UR { background: #d6338a; }

      /* Stats Pool Filter Strip */
      #bc-modal-overlay .bc-pool-wrap {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      #bc-modal-overlay .bc-pool-bar {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
      #bc-modal-overlay .bc-pool-pill {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 28px;
        padding: 0 10px;
        border: 1px solid #e1d6c2;
        border-radius: 999px;
        background: #f3ede1;
        color: #5c5263;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
        transition: background-color 140ms var(--bc-ease), border-color 140ms var(--bc-ease), color 140ms var(--bc-ease);
      }
      #bc-modal-overlay .bc-pool-pill:hover {
        background: #ebe2d0;
        color: var(--bc-ink);
      }
      #bc-modal-overlay .bc-pool-pill[aria-pressed="true"] {
        background: #ffffff;
        border-color: #c99b42;
        color: var(--bc-ink);
        font-weight: 600;
        box-shadow: 0 1px 3px rgba(34, 27, 37, 0.08);
      }
      #bc-modal-overlay .bc-pool-count {
        font-size: 11px;
        color: #7b7384;
      }
      #bc-modal-overlay .bc-pool-pill[aria-pressed="true"] .bc-pool-count {
        color: #8a5a1c;
      }
      #bc-modal-overlay .bc-pool-hint {
        margin: 0;
        font-size: 11px;
        color: var(--bc-dim);
      }
      #bc-modal-overlay .bc-tier-na {
        color: #a198a8;
      }

      /* Stats Footer & Inline 2-step Confirm */
      #bc-modal-overlay .bc-stats-footer {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding-top: 4px;
      }
      #bc-modal-overlay .bc-stats-footer-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
      }
      #bc-modal-overlay .bc-muted-note {
        flex: 1 1 260px;
        font-size: 11px;
        color: var(--bc-dim);
      }
      #bc-modal-overlay .bc-inline-confirm {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
      }
      #bc-modal-overlay .bc-confirm-banner {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
        padding: 10px 12px;
        border: 1px solid #dfc896;
        border-radius: 10px;
        background: #fbf4e4;
      }
      #bc-modal-overlay .bc-confirm-banner.is-danger {
        border-color: #e4bdb8;
        background: #fdf2f0;
      }
      #bc-modal-overlay .bc-confirm-text {
        flex: 1 1 260px;
        margin: 0;
        font-size: 12px;
        color: #4a4050;
      }
      #bc-modal-overlay .bc-confirm-banner.is-danger .bc-confirm-text {
        color: #7c2d28;
      }
      #bc-modal-overlay .bc-btn-quiet-danger {
        border-color: #e2c5c0;
        background: #fcf6f5;
        color: #8f3834;
      }
      #bc-modal-overlay .bc-btn-quiet-danger:hover {
        background: #f8e8e5;
        border-color: #d6a49d;
      }

      /* Buttons inside Modal */
      #bc-modal-overlay .bc-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        height: 32px;
        padding: 0 12px;
        border: 1px solid #d7c9af;
        border-radius: 8px;
        background: #faf6ee;
        color: var(--bc-ink);
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
        transition: background-color 150ms var(--bc-ease), border-color 150ms var(--bc-ease);
      }
      #bc-modal-overlay .bc-btn:hover {
        background: #f1e7d3;
        border-color: #c5b18c;
      }
      #bc-modal-overlay .bc-btn-primary {
        border-color: #3a3152;
        background: linear-gradient(180deg, #3a3152, #231c34);
        color: #f8f1e1;
        font-weight: 600;
      }
      #bc-modal-overlay .bc-btn-primary:hover {
        background: linear-gradient(180deg, #483d65, #2b2340);
        border-color: #231c34;
      }
      #bc-modal-overlay .bc-btn-gold {
        border-color: #c79a3b;
        background: linear-gradient(180deg, #ffefb0, #f0b83c);
        color: #3a2206;
        font-weight: 600;
      }
      #bc-modal-overlay .bc-btn-gold:hover {
        background: linear-gradient(180deg, #fff3c2, #f4c14e);
      }
      #bc-modal-overlay .bc-btn-danger {
        border-color: #d99b9b;
        background: #fff5f5;
        color: #9e2a2b;
      }
      #bc-modal-overlay .bc-btn-danger:hover {
        background: #fbe6e6;
        border-color: #c77676;
      }
      #bc-modal-overlay .bc-btn-sm {
        height: 28px;
        padding: 0 10px;
        font-size: 11px;
      }

      /* Tab 2: High-Rarity Records Ledger */
      #bc-modal-overlay .bc-records-toolbar {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        margin-bottom: 12px;
      }
      #bc-modal-overlay .bc-seg-group {
        display: inline-flex;
        padding: 3px;
        border-radius: 8px;
        background: #f1ebdf;
        border: 1px solid #e4dccb;
        gap: 2px;
      }
      #bc-modal-overlay .bc-seg-btn {
        height: 26px;
        padding: 0 10px;
        border: 0;
        border-radius: 6px;
        background: transparent;
        color: #5c5263;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
      }
      #bc-modal-overlay .bc-seg-btn.is-active {
        background: #ffffff;
        color: var(--bc-ink);
        font-weight: 600;
        box-shadow: 0 1px 2px rgba(34, 27, 37, 0.08);
      }
      #bc-modal-overlay .bc-search-input {
        flex: 1 1 180px;
        height: 32px;
        padding: 0 10px;
        border: 1px solid #dfd3bd;
        border-radius: 8px;
        background: #fffdf8;
        color: var(--bc-ink);
        font-size: 12px;
      }
      #bc-modal-overlay .bc-records-list {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      #bc-modal-overlay .bc-record-row {
        display: grid;
        grid-template-columns: auto 1fr auto;
        align-items: center;
        gap: 10px;
        padding: 10px 12px;
        border-radius: 10px;
        background: linear-gradient(180deg, #fdfbf6, #f4efe5);
        border: 1px solid #e4dccb;
      }
      #bc-modal-overlay .bc-record-main {
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      #bc-modal-overlay .bc-record-name-line {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
      }
      #bc-modal-overlay .bc-record-name {
        font-size: 13px;
        font-weight: 600;
        color: var(--bc-ink);
      }
      #bc-modal-overlay .bc-record-name.is-pending {
        color: var(--bc-dim);
        font-weight: 500;
      }
      #bc-modal-overlay .bc-tag {
        display: inline-flex;
        align-items: center;
        height: 18px;
        padding: 0 6px;
        border-radius: 5px;
        font-size: 10px;
        font-weight: 500;
        background: #ebe3d3;
        color: #5c5263;
      }
      #bc-modal-overlay .bc-mono {
        font-family: var(--bc-mono);
        font-size: 11px;
        color: var(--bc-dim);
      }
      #bc-modal-overlay .bc-record-meta {
        text-align: right;
        display: flex;
        flex-direction: column;
        gap: 2px;
        align-items: flex-end;
      }
      #bc-modal-overlay .bc-record-pack {
        font-size: 12px;
        font-weight: 500;
        color: #4a4050;
      }
      #bc-modal-overlay .bc-empty-box {
        padding: 28px 16px;
        text-align: center;
        border-radius: 12px;
        background: #faf6ee;
        border: 1px dashed #d8cbb3;
        color: var(--bc-dim);
        font-size: 12px;
      }

      /* Tab 3: Save Migration */
      #bc-modal-overlay .bc-section-title {
        margin: 0 0 6px;
        font-size: 14px;
        font-weight: 600;
        color: var(--bc-ink);
      }
      #bc-modal-overlay .bc-summary-line {
        margin: 0 0 10px;
        font-size: 12px;
        color: #5c5263;
      }
      #bc-modal-overlay .bc-export-summary {
        margin-bottom: 4px;
      }
      #bc-modal-overlay .bc-export-script-summary {
        margin: 0 0 10px;
        font-size: 11px;
        line-height: 1.5;
        color: var(--bc-dim);
      }
      #bc-modal-overlay .bc-check-row {
        display: flex;
        align-items: center;
        gap: 8px;
        margin: 8px 0 12px;
        font-size: 12px;
        color: #4a4050;
        cursor: pointer;
      }
      #bc-modal-overlay .bc-check-row input {
        margin: 0;
        accent-color: #a7772f;
      }
      #bc-modal-overlay .bc-btn-row {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
      }
      #bc-modal-overlay .bc-feedback {
        margin-top: 8px;
        font-size: 12px;
        color: var(--bc-gold2);
      }
      #bc-modal-overlay .bc-error-box {
        margin-top: 10px;
        padding: 10px 12px;
        border-radius: 8px;
        background: #fff3f3;
        border: 1px solid #e2b4b4;
        color: #8f2424;
        font-size: 12px;
      }
      #bc-modal-overlay .bc-warn-box {
        margin: 10px 0;
        padding: 10px 12px;
        border-radius: 8px;
        background: #fdf6e6;
        border: 1px solid #e2c789;
        color: #6e4e15;
        font-size: 12px;
        line-height: 1.45;
      }
      #bc-modal-overlay .bc-paste-box {
        margin-top: 10px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      #bc-modal-overlay .bc-textarea {
        width: 100%;
        min-height: 96px;
        padding: 10px;
        border: 1px solid #dfd3bd;
        border-radius: 8px;
        background: #fffdf8;
        color: var(--bc-ink);
        font-family: var(--bc-mono);
        font-size: 11px;
        resize: vertical;
      }
      #bc-modal-overlay .bc-preview-box {
        margin-top: 12px;
        padding: 12px;
        border-radius: 10px;
        background: #faf6ee;
        border: 1px solid #dfd3bd;
      }
      #bc-modal-overlay .bc-compare-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 12px;
        margin-bottom: 10px;
      }
      #bc-modal-overlay .bc-compare-table th,
      #bc-modal-overlay .bc-compare-table td {
        padding: 6px 8px;
        border-bottom: 1px solid #e7decb;
        text-align: left;
      }
      #bc-modal-overlay .bc-compare-table th {
        font-size: 11px;
        color: var(--bc-dim);
        font-weight: 500;
      }
      #bc-modal-overlay .bc-compare-table tr.bc-compare-section-start td {
        border-top: 2px solid #dfd3bd;
      }
      #bc-modal-overlay .bc-compare-table tr:last-child td {
        border-bottom: none;
      }
      #bc-modal-overlay .bc-backup-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
        padding: 12px 14px;
        border-radius: 12px;
        background: #f3ede1;
        border: 1px solid #e1d6c2;
      }
      #bc-modal-overlay .bc-backup-info {
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      #bc-modal-overlay .bc-backup-title {
        font-size: 12px;
        font-weight: 600;
        color: var(--bc-ink);
      }

      /* Mobile Clearance above #sharedDock (~112px tall) */
      @media (max-width: 720px) {
        #bc-helper-widget {
          right: 12px;
          bottom: calc(120px + env(safe-area-inset-bottom, 0px));
          width: min(252px, calc(100vw - 24px));
          max-height: calc(100vh - 136px - env(safe-area-inset-bottom, 0px));
        }
        #bc-modal-overlay {
          padding: 8px;
        }
        #bc-modal-overlay .bc-modal-sheet {
          max-height: 88vh;
          border-radius: 14px;
        }
        #bc-modal-overlay .bc-modal-header {
          padding: 12px 14px 10px;
        }
        #bc-modal-overlay .bc-modal-body {
          padding: 12px 14px 16px;
        }
        #bc-modal-overlay .bc-luck-hero {
          grid-template-columns: 1fr;
          gap: 12px;
        }
        #bc-modal-overlay .bc-kpi-grid {
          grid-template-columns: 1fr;
        }
        #bc-modal-overlay .bc-record-row {
          grid-template-columns: auto 1fr;
        }
        #bc-modal-overlay .bc-record-meta {
          grid-column: 1 / -1;
          flex-direction: row;
          justify-content: space-between;
          align-items: center;
          text-align: left;
        }
      }
    `;
    document.head.appendChild(style);
  }

  function injectSpeedStyles() {
    if (document.getElementById('bc-speed-style')) return;
    const style = document.createElement('style');
    style.id = 'bc-speed-style';
    // Layer 4: Targeted CSS duration/delay scaling strictly under html[data-bc-speed]:not([data-bc-speed="1"])
    // Only scales finite pack/ceremony/level/chest/market/trophy animations; ambient infinite loops stay calm,
    // and animations are NEVER disabled so animationend (tray-pack-in / tray-landed) always fires.
    style.textContent = `
      html[data-bc-speed]:not([data-bc-speed="1"]) .stage.opening #pack3d {
        animation-duration: calc(500ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .stage.opening .mouth {
        transition-duration: calc(200ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .stage.opening .pile,
      html[data-bc-speed]:not([data-bc-speed="1"]) .stage.opening .pile-count,
      html[data-bc-speed]:not([data-bc-speed="1"]) .stage.swapping .pile-count {
        transition-duration: calc(250ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .pile img {
        animation-duration: calc(550ms / var(--bc-speed));
        animation-delay: calc(var(--i, 0) * 55ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .pile img.lift {
        animation-duration: calc(420ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .flash.go {
        animation-duration: calc(1100ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .dim {
        transition-duration: calc(900ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .cta-row {
        transition-duration: calc(450ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .card.reveal {
        animation-duration: calc(220ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .card.batch-flip .card-body {
        animation-duration: calc(160ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .card[class*="reveal-"] {
        animation-duration: calc(500ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .card.reveal .card-body {
        animation-duration: calc(1050ms / var(--bc-speed)), 9s;
        animation-delay: 0s, calc(1050ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .card.reveal-0 .card-body {
        animation-duration: calc(600ms / var(--bc-speed)), 9s;
        animation-delay: 0s, calc(600ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .card.reveal-1 .card-body {
        animation-duration: calc(1150ms / var(--bc-speed)), 9s;
        animation-delay: 0s, calc(1150ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .card.reveal-2 .card-body {
        animation-duration: calc(1500ms / var(--bc-speed)), 9s;
        animation-delay: 0s, calc(1500ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .card.reveal-3 .card-body {
        animation-duration: calc(1800ms / var(--bc-speed)), 9s;
        animation-delay: 0s, calc(1800ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .card.reveal-4 .card-body {
        animation-duration: calc(1100ms / var(--bc-speed)), 9s;
        animation-delay: 0s, calc(1100ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .card[class*="reveal-"] .radar-shape,
      html[data-bc-speed]:not([data-bc-speed="1"]) .card.reveal .radar-shape {
        animation-duration: calc(800ms / var(--bc-speed));
        animation-delay: calc(var(--radar-delay, 1s) / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .card-stage.lit.SR .rays {
        animation-duration: calc(2600ms / var(--bc-speed)), 40s;
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .card-stage.lit.SSR .rays,
      html[data-bc-speed]:not([data-bc-speed="1"]) .card-stage.lit.UR .rays {
        animation-duration: calc(1200ms / var(--bc-speed)), 26s;
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .card-stage.charge .pillar {
        animation-duration: calc(1500ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .aura {
        transition-duration: calc(500ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .ur-rays {
        transition-duration: calc(1200ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .frame.shake-1 {
        animation-duration: calc(320ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .frame.shake-2 {
        animation-duration: calc(450ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .frame.shake-3 {
        animation-duration: calc(700ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .ur-splash.go i {
        animation-duration: calc(2150ms / var(--bc-speed)), 4s;
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .ur-splash.go b {
        animation-duration: calc(2100ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .ur-splash.ur.go u {
        animation-duration: calc(1300ms / var(--bc-speed));
        animation-delay: calc(320ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .beat-pulse.go {
        animation-duration: calc(450ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .card.dissolve .foil-skin {
        animation-duration: 1.6s, calc(1300ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .stack-sheet {
        transition-duration: calc(220ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) #personCard.swipe-reset {
        transition-duration: calc(180ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .tray-pack.tray-new {
        animation-duration: calc(600ms / var(--bc-speed));
        animation-delay: calc(var(--i, 0) * 70ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .tray-pack.landed {
        animation-duration: calc(450ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .level-chest.got {
        animation-duration: calc(600ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .level-chest .ch-lid {
        transition-duration: calc(250ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .level-splash.go {
        animation-duration: calc(1500ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .level-row.up .level-num,
      html[data-bc-speed]:not([data-bc-speed="1"]) .level-row.up .level-bar {
        animation-duration: calc(900ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .level-bar i.pop {
        animation-duration: calc(320ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .level-dialog {
        transition-duration: calc(280ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .lu-panel {
        transition-duration: calc(450ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .lu-new {
        animation-duration: calc(700ms / var(--bc-speed));
        animation-delay: calc(150ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .lu-row {
        animation-duration: calc(500ms / var(--bc-speed));
        animation-delay: calc((350ms + var(--i, 0) * 80ms) / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .exp-tag {
        transition-duration: calc(550ms / var(--bc-speed)), calc(280ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .exp-tag.out {
        transition-duration: calc(450ms / var(--bc-speed)), calc(400ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .exp-tag.drain {
        transition-duration: calc(900ms / var(--bc-speed)), calc(280ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .trophy-banner {
        transition-duration: calc(420ms / var(--bc-speed)), calc(300ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .trophy-banner.in:after {
        animation-duration: calc(1600ms / var(--bc-speed));
        animation-delay: calc(300ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .offer.claiming .offer-pack {
        animation-duration: calc(550ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .offer:not(.taken) {
        animation-duration: calc(550ms / var(--bc-speed));
        animation-delay: calc(var(--i, 0) * 50ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) .entry.unlock {
        animation-duration: calc(700ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) #frame > main > section {
        animation-duration: calc(450ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) dialog[open] {
        animation-duration: calc(420ms / var(--bc-speed));
      }
      html[data-bc-speed]:not([data-bc-speed="1"]) dialog::backdrop {
        animation-duration: calc(300ms / var(--bc-speed));
      }
    `;
    document.head.appendChild(style);
  }

  // ============================================================================
  // 11. Functional Inline SVG Icons (16px, stroke-width 1.5, zero emojis)
  // ============================================================================
  function svgChevronDown() {
    return '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>';
  }

  function svgChevronUp() {
    return '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10l4-4 4 4"/></svg>';
  }

  function svgChevronRight() {
    return '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 4l4 4-4 4"/></svg>';
  }

  function svgClose() {
    return '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
  }

  function svgDownload() {
    return '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.5v7.5M5 7.5L8 10.5l3-3M3 13h10"/></svg>';
  }

  function svgUpload() {
    return '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 10.5V3M5 5.5L8 2.5l3 3M3 13h10"/></svg>';
  }

  // ============================================================================
  // 12. Floating Widget DOM & Interactions
  // ============================================================================
  function mountWidget() {
    if (document.getElementById('bc-helper-widget')) return;

    const widget = document.createElement('section');
    widget.id = 'bc-helper-widget';
    widget.setAttribute('aria-label', '1000亿分之一卡包助手');
    widget.innerHTML = `
      <div class="bc-pill-bar">
        <span class="bc-dots" aria-hidden="true">
          <span class="bc-dot bc-dot-claim"></span>
          <span class="bc-dot bc-dot-open"></span>
        </span>
        <span class="bc-pill-label">助手</span>
        <span class="bc-pill-speed" hidden>1x</span>
        <button type="button" class="bc-pill-btn bc-pill-modal">面板</button>
        <button type="button" class="bc-icon-btn bc-expand-btn" aria-label="展开助手">${svgChevronUp()}</button>
      </div>
      <div class="bc-expanded-body">
        <div class="bc-w-head">
          <div class="bc-w-title-group">
            <span class="bc-w-title">卡包助手</span>
            <span class="bc-w-ver">v${SCRIPT_VERSION}</span>
          </div>
          <button type="button" class="bc-icon-btn bc-collapse-btn" aria-label="收起助手">${svgChevronDown()}</button>
        </div>
        <div class="bc-switch-list">
          <div class="bc-switch-row">
            <div class="bc-switch-meta">
              <span class="bc-switch-label">自动领包</span>
              <span class="bc-switch-sub">市场与宝箱</span>
            </div>
            <button type="button" role="switch" class="bc-switch bc-switch-claim" aria-label="自动领包" aria-checked="true"></button>
          </div>
          <div class="bc-switch-row">
            <div class="bc-switch-meta">
              <span class="bc-switch-label">自动开包</span>
              <span class="bc-switch-sub">勾选库存包</span>
            </div>
            <button type="button" role="switch" class="bc-switch bc-switch-open" aria-label="自动开包" aria-checked="false"></button>
          </div>
          <div class="bc-switch-row bc-speed-row">
            <span class="bc-switch-label">开包倍速</span>
            <div class="bc-seg-pill bc-speed-seg" role="radiogroup" aria-label="开包倍速">
              <button type="button" role="radio" class="bc-seg-opt" data-speed="1" aria-checked="true">1x</button>
              <button type="button" role="radio" class="bc-seg-opt" data-speed="2" aria-checked="false">2x</button>
              <button type="button" role="radio" class="bc-seg-opt" data-speed="4" aria-checked="false">4x</button>
              <button type="button" role="radio" class="bc-seg-opt" data-speed="8" aria-checked="false">8x</button>
            </div>
          </div>
          <div class="bc-switch-row bc-notify-row">
            <div class="bc-notify-head">
              <span class="bc-switch-label">出货通知</span>
              <button type="button" class="bc-notify-test-btn">测试通知</button>
            </div>
            <div class="bc-seg-pill bc-seg-pill-full bc-notify-seg" role="radiogroup" aria-label="出货通知">
              <button type="button" role="radio" class="bc-seg-opt" data-notify="off" aria-checked="true">关闭</button>
              <button type="button" role="radio" class="bc-seg-opt" data-notify="ssr" aria-checked="false">SSR+</button>
              <button type="button" role="radio" class="bc-seg-opt" data-notify="ur" aria-checked="false">仅UR</button>
            </div>
            <div class="bc-notify-hint" hidden></div>
          </div>
        </div>
        <div class="bc-status-line" role="status" aria-live="polite"></div>
        <details class="bc-packs-details">
          <summary class="bc-packs-summary">
            <span class="bc-packs-title">
              <span class="bc-packs-chevron" aria-hidden="true">${svgChevronRight()}</span>
              <span>开包类型</span>
            </span>
            <span class="bc-packs-count">已选 0 项</span>
          </summary>
          <div class="bc-packs-controls">
            <input type="search" class="bc-pack-search" placeholder="筛选卡包" aria-label="筛选卡包">
          </div>
          <div class="bc-packs-actions">
            <button type="button" class="bc-quiet-btn bc-select-all">全选可用</button>
            <button type="button" class="bc-quiet-btn bc-clear-all">清空</button>
          </div>
          <div class="bc-pack-list"></div>
        </details>
        <div class="bc-w-footer">
          <button type="button" class="bc-open-modal-btn">
            <span>统计与存档</span>
            <span class="bc-open-modal-meta">0抽</span>
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(widget);

    widget.querySelector('.bc-collapse-btn').addEventListener('click', () => {
      uiCollapsed = true;
      safeSetItem(UI_COLLAPSED_KEY, 'true');
      updateWidgetUI();
    });
    widget.querySelector('.bc-expand-btn').addEventListener('click', () => {
      uiCollapsed = false;
      safeSetItem(UI_COLLAPSED_KEY, 'false');
      updateWidgetUI();
    });
    widget.querySelector('.bc-pill-modal').addEventListener('click', () => openModal());
    widget.querySelector('.bc-open-modal-btn').addEventListener('click', () => openModal());

    widget.querySelector('.bc-switch-claim').addEventListener('click', () => {
      autoClaimEnabled = !autoClaimEnabled;
      safeSetItem(CLAIM_ENABLED_KEY, String(autoClaimEnabled));
      if (!autoClaimEnabled) {
        clearAutomationTimers();
      }
      setStatus(autoClaimEnabled ? '已开启自动领包' : '已暂停自动领包');
      updateWidgetUI();
    });

    widget.querySelector('.bc-switch-open').addEventListener('click', () => {
      autoOpenEnabled = !autoOpenEnabled;
      safeSetItem(OPEN_ENABLED_KEY, String(autoOpenEnabled));
      if (!autoOpenEnabled) {
        openPhase = '';
        openActionAt = 0;
        setStatus('已暂停自动开包');
      } else {
        const count = selectedKinds().size;
        setStatus(count ? '已开启自动开包' : '自动开包已开，请先勾选开包类型');
      }
      updateWidgetUI();
    });

    widget.querySelectorAll('.bc-speed-seg .bc-seg-opt').forEach(btn => {
      btn.addEventListener('click', () => {
        const rate = Number(btn.dataset.speed);
        if (SPEED_RATES.includes(rate)) {
          setSpeedRate(rate);
        }
      });
    });

    widget.querySelectorAll('.bc-notify-seg .bc-seg-opt').forEach(btn => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.notify;
        if (VALID_NOTIFY_MODES.has(mode)) {
          onSelectNotifyMode(mode);
        }
      });
    });

    widget.querySelector('.bc-notify-test-btn').addEventListener('click', () => {
      sendTestNotification();
    });

    const searchInput = widget.querySelector('.bc-pack-search');
    searchInput.addEventListener('input', event => {
      packFilterQuery = String(event.target.value || '').trim().toLowerCase();
      applyPackFilter();
    });

    widget.querySelector('.bc-select-all').addEventListener('click', () => {
      const names = readPackNames();
      const kinds = [...names.keys()].filter(k => !MANUAL_ONLY_KINDS.has(k));
      safeSetItem(AUTO_OPEN_KINDS_KEY, JSON.stringify(kinds));
      knownPackSignature = '';
      renderPackOptions();
      setStatus(`已全选 ${kinds.length} 种可用卡包`);
    });

    widget.querySelector('.bc-clear-all').addEventListener('click', () => {
      safeSetItem(AUTO_OPEN_KINDS_KEY, '[]');
      knownPackSignature = '';
      renderPackOptions();
      setStatus('已清空自动开包类型');
    });

    widget.querySelector('.bc-pack-list').addEventListener('change', () => {
      const checked = [...widget.querySelectorAll('.bc-pack-option input:checked')]
        .map(input => input.value)
        .filter(k => !MANUAL_ONLY_KINDS.has(k));
      safeSetItem(AUTO_OPEN_KINDS_KEY, JSON.stringify(checked));
      updatePackCountLabel(checked.length);
      setStatus(checked.length ? `已选 ${checked.length} 种自动开包` : '自动开包未选择类型');
    });

    renderPackOptions();
    updateWidgetUI();
    setStatus(
      autoClaimEnabled || autoOpenEnabled
        ? '助手运行中，等待触发'
        : '全部自动功能已暂停'
    );
  }

  function updatePackCountLabel(count) {
    const el = document.querySelector('#bc-helper-widget .bc-packs-count');
    if (el) el.textContent = `已选 ${count} 项`;
  }

  function applyPackFilter() {
    const list = document.querySelector('#bc-helper-widget .bc-pack-list');
    if (!list) return;
    let shown = 0;
    const labels = list.querySelectorAll('.bc-pack-option');
    for (let i = 0; i < labels.length; i += 1) {
      const label = labels[i];
      const hay = label.dataset.search || '';
      const matched = !packFilterQuery || hay.includes(packFilterQuery);
      label.hidden = !matched;
      if (matched) shown += 1;
    }
    let emptyEl = list.querySelector('.bc-pack-empty');
    if (shown === 0 && labels.length > 0) {
      if (!emptyEl) {
        emptyEl = document.createElement('div');
        emptyEl.className = 'bc-pack-empty';
        emptyEl.textContent = '未找到匹配的卡包类型';
        list.appendChild(emptyEl);
      }
    } else if (emptyEl) {
      emptyEl.remove();
    }
  }

  function renderPackOptions() {
    const list = document.querySelector('#bc-helper-widget .bc-pack-list');
    if (!list) return;

    const names = readPackNames();
    const signature = [...names].map(([k, n]) => `${k}:${n}`).join('|');
    if (!signature || signature === knownPackSignature) {
      updatePackCountLabel(selectedKinds().size);
      return;
    }
    knownPackSignature = signature;

    const selected = selectedKinds();
    const frag = document.createDocumentFragment();
    for (const [key, name] of names) {
      const isManualOnly = MANUAL_ONLY_KINDS.has(key);
      const label = document.createElement('label');
      label.className = `bc-pack-option${isManualOnly ? ' is-disabled' : ''}`;
      label.dataset.search = `${key} ${name}`.toLowerCase();

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = key;
      checkbox.checked = !isManualOnly && selected.has(key);
      checkbox.disabled = isManualOnly;

      const text = document.createElement('span');
      text.className = 'bc-pack-name';
      text.textContent = name;
      text.title = isManualOnly ? `${name}（需手动输入名字）` : name;

      label.append(checkbox, text);
      if (isManualOnly) {
        const tag = document.createElement('span');
        tag.className = 'bc-manual-tag';
        tag.textContent = '需手动';
        label.appendChild(tag);
      }
      frag.appendChild(label);
    }

    list.replaceChildren(frag);
    updatePackCountLabel(selected.size);
    applyPackFilter();
  }

  function updateWidgetUI() {
    const widget = document.getElementById('bc-helper-widget');
    if (!widget) return;

    widget.classList.toggle('is-collapsed', uiCollapsed);

    const claimSwitch = widget.querySelector('.bc-switch-claim');
    const openSwitch = widget.querySelector('.bc-switch-open');
    if (claimSwitch) claimSwitch.setAttribute('aria-checked', String(autoClaimEnabled));
    if (openSwitch) openSwitch.setAttribute('aria-checked', String(autoOpenEnabled));

    const claimDot = widget.querySelector('.bc-dot-claim');
    const openDot = widget.querySelector('.bc-dot-open');
    if (claimDot) claimDot.classList.toggle('is-claim-on', autoClaimEnabled);
    if (openDot) openDot.classList.toggle('is-open-on', autoOpenEnabled);

    const pillSpeed = widget.querySelector('.bc-pill-speed');
    if (pillSpeed) {
      pillSpeed.textContent = `${speedRate}x`;
      pillSpeed.hidden = speedRate <= 1;
    }

    widget.querySelectorAll('.bc-speed-seg .bc-seg-opt').forEach(btn => {
      const rate = Number(btn.dataset.speed);
      btn.setAttribute('aria-checked', String(rate === speedRate));
    });

    widget.querySelectorAll('.bc-notify-seg .bc-seg-opt').forEach(btn => {
      btn.setAttribute('aria-checked', String(btn.dataset.notify === notifyMode));
    });

    const hintEl = widget.querySelector('.bc-notify-hint');
    if (hintEl) {
      const perm = getNotificationPermission();
      let text = '';
      let isWarn = false;
      if (perm === 'unsupported' && (notifyMode !== 'off' || notifyHintMessage)) {
        text = '当前浏览器不支持桌面通知';
        isWarn = true;
      } else if (perm === 'denied' && (notifyMode !== 'off' || notifyHintMessage)) {
        text = '通知权限已被拒绝，请在站点设置中重新允许';
        isWarn = true;
      } else if (notifyHintMessage) {
        text = notifyHintMessage;
        isWarn = false;
      }
      hintEl.textContent = text;
      hintEl.classList.toggle('is-warn', isWarn);
      hintEl.hidden = !text;
    }

    const metaEl = widget.querySelector('.bc-open-modal-meta');
    if (metaEl) {
      const luck = evaluateLuck(stats.luck);
      if (stats.totalCards > 0 && luck.score !== null) {
        metaEl.textContent = `${stats.totalCards}抽 · ${luck.score.toFixed(1)}分`;
      } else {
        metaEl.textContent = `${stats.totalCards}抽`;
      }
    }
  }

  // ============================================================================
  // 13. Expandable Modal (Stats & Luck / SSR-UR Records / Save Migration)
  // ============================================================================
  function ensureModal() {
    let overlay = document.getElementById('bc-modal-overlay');
    if (overlay) return overlay;

    overlay = document.createElement('div');
    overlay.id = 'bc-modal-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', '开包统计与存档管理');
    overlay.innerHTML = `
      <div class="bc-modal-sheet">
        <div class="bc-modal-header">
          <div class="bc-modal-top">
            <h2 class="bc-modal-title">开包统计与存档管理</h2>
            <button type="button" class="bc-modal-close" aria-label="关闭窗口">${svgClose()}</button>
          </div>
          <div class="bc-tabs" role="tablist">
            <button type="button" role="tab" class="bc-tab-btn" data-tab="stats" aria-selected="true">统计与欧非</button>
            <button type="button" role="tab" class="bc-tab-btn" data-tab="records" aria-selected="false">高稀记录 (0)</button>
            <button type="button" role="tab" class="bc-tab-btn" data-tab="migration" aria-selected="false">存档迁移</button>
          </div>
        </div>
        <div class="bc-modal-body"></div>
      </div>
    `;
    document.body.appendChild(overlay);

    overlay.addEventListener('click', event => {
      if (event.target === overlay && !importLock) {
        closeModal();
      }
    });
    overlay.querySelector('.bc-modal-close').addEventListener('click', () => {
      if (!importLock) closeModal();
    });
    overlay.querySelectorAll('.bc-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const nextTab = btn.dataset.tab;
        if (!nextTab || nextTab === activeTab) return;
        activeTab = nextTab;
        resetConfirmMode = '';
        updateModalTabLabels();
        renderModalBody();
      });
    });

    return overlay;
  }

  function openModal(tab) {
    const overlay = ensureModal();
    if (tab) activeTab = tab;
    modalOpen = true;
    resetConfirmMode = '';
    exportFeedback = '';
    overlay.classList.add('is-open');
    updateModalTabLabels();
    renderModalBody();
  }

  function closeModal() {
    if (importLock) return;
    modalOpen = false;
    resetConfirmMode = '';
    const overlay = document.getElementById('bc-modal-overlay');
    if (overlay) overlay.classList.remove('is-open');
  }

  function onGlobalKeyDown(event) {
    if (event.key === 'Escape' && modalOpen && !importLock) {
      closeModal();
    }
  }

  function updateModalTabLabels() {
    const overlay = document.getElementById('bc-modal-overlay');
    if (!overlay) return;
    overlay.querySelectorAll('.bc-tab-btn').forEach(btn => {
      const tab = btn.dataset.tab;
      btn.setAttribute('aria-selected', String(tab === activeTab));
      if (tab === 'records') {
        btn.textContent = `高稀记录 (${stats.highRecords.length})`;
      }
    });
  }

  function renderModalBody() {
    const body = document.querySelector('#bc-modal-overlay .bc-modal-body');
    if (!body) return;
    if (activeTab === 'stats') {
      renderStatsTab(body);
    } else if (activeTab === 'records') {
      renderRecordsTab(body);
    } else {
      renderMigrationTab(body);
    }
  }

  // ----- Tab 1: Stats & Luck -----
  function renderStatsTab(container) {
    const wrap = document.createElement('div');
    wrap.className = 'bc-stack';

    const buckets = isPlainObject(stats.buckets) ? stats.buckets : createEmptyBuckets();
    const activeBuckets = PACK_BUCKETS.filter(
      item => buckets[item.key] && Number(buckets[item.key].cards) > 0
    );
    const coveredCards = activeBuckets.reduce((sum, item) => sum + (Number(buckets[item.key].cards) || 0), 0);

    if (
      statsPoolFilter !== 'all' &&
      (!buckets[statsPoolFilter] || !(Number(buckets[statsPoolFilter].cards) > 0))
    ) {
      statsPoolFilter = 'all';
    }

    const isPoolView = statsPoolFilter !== 'all';
    const activePoolMeta = isPoolView ? PACK_BUCKET_MAP[statsPoolFilter] : null;
    const activePool = isPoolView ? buckets[statsPoolFilter] : null;

    const viewPacks = isPoolView ? activePool.packs : stats.totalPacks;
    const viewCards = isPoolView ? activePool.cards : stats.totalCards;
    const viewCounts = isPoolView ? activePool.counts : stats.counts;
    const viewExpected = isPoolView ? activePool.expectedCounts : stats.expectedCounts;
    const viewLuckState = isPoolView ? activePool.luck : stats.luck;
    const luck = evaluateLuck(viewLuckState);

    // 0. Per-Pack-Pool Filter Strip
    if (activeBuckets.length > 0 || stats.totalCards > 0) {
      const poolWrap = document.createElement('div');
      poolWrap.className = 'bc-pool-wrap';

      if (activeBuckets.length > 0) {
        const poolBar = document.createElement('div');
        poolBar.className = 'bc-pool-bar';
        poolBar.setAttribute('role', 'group');
        poolBar.setAttribute('aria-label', '按卡包池筛选统计');

        const poolChoices = [
          { key: 'all', label: '全部卡池', count: stats.totalCards, title: '全部已记录卡包汇总' },
          ...activeBuckets.map(item => ({
            key: item.key,
            label: item.label,
            count: buckets[item.key].cards,
            title: item.hint,
          })),
        ];

        for (const choice of poolChoices) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'bc-pool-pill';
          btn.setAttribute('aria-pressed', String(statsPoolFilter === choice.key));
          btn.title = choice.title;
          const lbl = document.createElement('span');
          lbl.textContent = choice.label;
          const cnt = document.createElement('span');
          cnt.className = 'bc-pool-count';
          cnt.textContent = String(choice.count);
          btn.append(lbl, cnt);
          btn.addEventListener('click', () => {
            if (statsPoolFilter === choice.key) return;
            statsPoolFilter = choice.key;
            renderStatsTab(container);
          });
          poolBar.appendChild(btn);
        }
        poolWrap.appendChild(poolBar);
      }

      if (isPoolView && activePoolMeta) {
        const hint = document.createElement('p');
        hint.className = 'bc-pool-hint';
        hint.textContent = `${activePoolMeta.label}规则：${activePoolMeta.hint}`;
        poolWrap.appendChild(hint);
      } else if (stats.totalCards > 0 && coveredCards < stats.totalCards) {
        const hint = document.createElement('p');
        hint.className = 'bc-pool-hint';
        hint.textContent =
          coveredCards === 0
            ? '分卡池明细自 v1.3 起自动记录；可点下方「重置评分统计」保留高稀记录并重新统计。'
            : `分卡池明细自 v1.3 起累计（当前覆盖 ${coveredCards} / ${stats.totalCards} 张），重置评分统计后可对齐全部口径。`;
        poolWrap.appendChild(hint);
      }

      if (poolWrap.childNodes.length > 0) {
        wrap.appendChild(poolWrap);
      }
    }

    // 1. Hero Luck Card
    const hero = document.createElement('div');
    hero.className = 'bc-card bc-luck-hero';

    const scoreCol = document.createElement('div');
    scoreCol.className = 'bc-luck-score-col';

    const kicker = document.createElement('span');
    kicker.className = 'bc-luck-kicker';
    kicker.textContent = isPoolView && activePoolMeta ? `${activePoolMeta.label} · 欧非指数` : '综合欧非指数';

    const numRow = document.createElement('div');
    numRow.className = 'bc-luck-number-row';
    const numEl = document.createElement('span');
    numEl.className = 'bc-luck-number';
    numEl.textContent = luck.score === null ? '--' : luck.score.toFixed(1);
    const denomEl = document.createElement('span');
    denomEl.className = 'bc-luck-denom';
    denomEl.textContent = '/ 100';
    numRow.append(numEl, denomEl);

    const tierBadge = document.createElement('span');
    tierBadge.className = 'bc-luck-tier';
    tierBadge.textContent = luck.tier;

    scoreCol.append(kicker, numRow, tierBadge);

    const gaugeCol = document.createElement('div');
    gaugeCol.className = 'bc-gauge-col';

    const track = document.createElement('div');
    track.className = 'bc-gauge-track';
    const midtick = document.createElement('span');
    midtick.className = 'bc-gauge-midtick';
    track.appendChild(midtick);

    if (luck.score !== null) {
      const fill = document.createElement('span');
      const isLucky = luck.score >= 50;
      fill.className = `bc-gauge-fill ${isLucky ? 'is-lucky' : 'is-unlucky'}`;
      if (isLucky) {
        fill.style.left = '50%';
        fill.style.width = `${Math.max(0.8, luck.score - 50)}%`;
      } else {
        const w = Math.max(0.8, 50 - luck.score);
        fill.style.left = `${50 - w}%`;
        fill.style.width = `${w}%`;
      }
      track.appendChild(fill);
    }

    const scale = document.createElement('div');
    scale.className = 'bc-gauge-scale';
    for (const label of ['0 极非', '50 期望中位', '100 极欧']) {
      const s = document.createElement('span');
      s.textContent = label;
      scale.appendChild(s);
    }

    const note = document.createElement('p');
    note.className = 'bc-luck-note';
    if (luck.nEff === 0) {
      note.textContent =
        viewCards > 0
          ? isPoolView && statsPoolFilter === 'gold'
            ? '普通黄金包固定产出 100% SSR（无保底 UR 加成时方差为 0），不计入欧非波动。'
            : '当前仅含保底或零方差抽卡，开启普通/稀有/名人包后自动生成欧非评分。'
          : '开启卡包后自动按卡包类型、当前等级与保底状态精确计算欧非评分。';
    } else {
      const sign = luck.z >= 0 ? '+' : '';
      const baseText = `基于 ${luck.nEff} 次有效随机抽卡，标准化偏差 ${sign}${luck.z.toFixed(2)}σ。`;
      note.textContent =
        luck.nEff < 20
          ? `${baseText}当前样本较少，已做向中位数平滑收缩。`
          : baseText;
    }

    gaugeCol.append(track, scale, note);
    hero.append(scoreCol, gaugeCol);
    wrap.appendChild(hero);

    // 2. Three KPI Tiles
    const kpiGrid = document.createElement('div');
    kpiGrid.className = 'bc-kpi-grid';

    const total = viewCards;
    const ssrActual = total > 0 ? viewCounts[3] / total : 0;
    const ssrExp = total > 0 ? viewExpected[3] / total : 0;
    const urActual = total > 0 ? viewCounts[4] / total : 0;
    const urExp = total > 0 ? viewExpected[4] / total : 0;

    const kpis = [
      {
        label: isPoolView && activePoolMeta ? `${activePoolMeta.label}抽数` : '统计抽卡数',
        value: `${total} 张`,
        sub: `共 ${viewPacks} 包`,
      },
      {
        label: 'SSR 抽出',
        value: `${viewCounts[3]} 张`,
        sub: `实际 ${formatPct(ssrActual)} · 期望 ${formatPct(ssrExp)}`,
      },
      {
        label: 'UR 抽出',
        value: `${viewCounts[4]} 张`,
        sub: `实际 ${formatPct(urActual)} · 期望 ${formatPct(urExp)}`,
      },
    ];

    for (const item of kpis) {
      const tile = document.createElement('div');
      tile.className = 'bc-kpi-tile';
      const l = document.createElement('span');
      l.className = 'bc-kpi-label';
      l.textContent = item.label;
      const v = document.createElement('span');
      v.className = 'bc-kpi-value';
      v.textContent = item.value;
      const s = document.createElement('span');
      s.className = 'bc-kpi-sub';
      s.textContent = item.sub;
      tile.append(l, v, s);
      kpiGrid.appendChild(tile);
    }
    wrap.appendChild(kpiGrid);

    // 3. 5-Tier Probability Table
    const tableCard = document.createElement('div');
    tableCard.className = 'bc-card-plain';

    const table = document.createElement('table');
    table.className = 'bc-tier-table';

    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    const headers = [
      { text: '稀有度', num: false },
      { text: '抽出数', num: true },
      { text: '实际概率', num: true },
      {
        text: isPoolView ? '池内期望' : '加权期望',
        num: true,
        title: '按每次开包时的卡包类型、玩家等级与保底动态加权计算的理论期望',
      },
      { text: '占比', num: false },
    ];
    for (const h of headers) {
      const th = document.createElement('th');
      if (h.num) th.className = 'is-num';
      th.textContent = h.text;
      if (h.title) th.title = h.title;
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    for (let i = 0; i < 5; i += 1) {
      const tr = document.createElement('tr');

      const tdChip = document.createElement('td');
      const chip = document.createElement('span');
      chip.className = `bc-rarity-chip bc-rarity-${RARITY_KEYS[i]}`;
      chip.textContent = RARITY_KEYS[i];
      chip.title = RARITY_LABELS[i];
      tdChip.appendChild(chip);

      const tierNotInPool = isPoolView && total > 0 && viewExpected[i] === 0 && viewCounts[i] === 0;

      const tdCount = document.createElement('td');
      tdCount.className = tierNotInPool ? 'is-num bc-tier-na' : 'is-num';
      tdCount.textContent = tierNotInPool ? '—' : String(viewCounts[i]);

      const actualRate = total > 0 ? viewCounts[i] / total : 0;
      const expRate = total > 0 ? viewExpected[i] / total : 0;

      const tdActual = document.createElement('td');
      tdActual.className = tierNotInPool ? 'is-num bc-tier-na' : 'is-num';
      tdActual.textContent = tierNotInPool ? '不出' : formatPct(actualRate);

      const tdExp = document.createElement('td');
      tdExp.className = tierNotInPool ? 'is-num bc-tier-na' : 'is-num';
      tdExp.textContent = tierNotInPool ? '0.00%' : formatPct(expRate);

      const tdBar = document.createElement('td');
      tdBar.className = 'bc-bar-cell';
      const barTrack = document.createElement('div');
      barTrack.className = 'bc-bar-track';
      const barFill = document.createElement('div');
      barFill.className = `bc-bar-fill bc-bar-${RARITY_KEYS[i]}`;
      barFill.style.width = `${clamp(actualRate * 100, 0, 100)}%`;
      if (viewCounts[i] > 0) {
        barFill.style.minWidth = '6px';
      }
      barTrack.appendChild(barFill);
      tdBar.appendChild(barTrack);

      tr.append(tdChip, tdCount, tdActual, tdExp, tdBar);
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    tableCard.appendChild(table);
    wrap.appendChild(tableCard);

    // 4. Footer with split inline 2-step reset confirm (Keep SSR/UR vs Full Clear)
    const footer = document.createElement('div');
    footer.className = 'bc-stats-footer';

    const footerRow = document.createElement('div');
    footerRow.className = 'bc-stats-footer-row';

    const footNote = document.createElement('span');
    footNote.className = 'bc-muted-note';
    footNote.textContent =
      '已按每抽时的卡包类型、玩家等级与保底动态计算期望（含无 N 高级包与黄金名人包 5% UR；普通黄金包等固定产出不计入波动），不含礼物与宝箱。';

    const actionBox = document.createElement('div');
    actionBox.className = 'bc-inline-confirm';
    if (!resetConfirmMode) {
      const resetMetricsBtn = document.createElement('button');
      resetMetricsBtn.type = 'button';
      resetMetricsBtn.className = 'bc-btn bc-btn-sm bc-reset-metrics-btn';
      resetMetricsBtn.textContent = '重置评分统计';
      resetMetricsBtn.title = '归零抽数、概率、分卡池统计与欧非分，保留全部 SSR/UR 高稀记录';
      resetMetricsBtn.addEventListener('click', () => {
        resetConfirmMode = 'metrics';
        renderStatsTab(container);
        container.scrollTop = container.scrollHeight;
      });

      const clearAllBtn = document.createElement('button');
      clearAllBtn.type = 'button';
      clearAllBtn.className = 'bc-btn bc-btn-sm bc-btn-quiet-danger bc-clear-all-btn';
      clearAllBtn.textContent = '全部清空';
      clearAllBtn.title = '清空全部统计数据及 SSR/UR 高稀记录';
      clearAllBtn.addEventListener('click', () => {
        resetConfirmMode = 'all';
        renderStatsTab(container);
        container.scrollTop = container.scrollHeight;
      });

      actionBox.append(resetMetricsBtn, clearAllBtn);
    }

    footerRow.append(footNote, actionBox);
    footer.appendChild(footerRow);

    if (resetConfirmMode === 'metrics' || resetConfirmMode === 'all') {
      const isAll = resetConfirmMode === 'all';
      const banner = document.createElement('div');
      banner.className = isAll ? 'bc-confirm-banner is-danger' : 'bc-confirm-banner';

      const msg = document.createElement('p');
      msg.className = 'bc-confirm-text';
      const recCount = stats.highRecords.length;
      msg.textContent = isAll
        ? `确认清空全部统计数据与 ${recCount} 条 SSR/UR 高稀记录？此操作无法撤销。`
        : `将归零抽数、各卡池概率与欧非评分，并完整保留 ${recCount} 条 SSR/UR 高稀记录。`;

      const btns = document.createElement('div');
      btns.className = 'bc-inline-confirm';

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'bc-btn bc-btn-sm';
      cancelBtn.textContent = '取消';
      cancelBtn.addEventListener('click', () => {
        resetConfirmMode = '';
        renderStatsTab(container);
      });

      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = isAll ? 'bc-btn bc-btn-sm bc-btn-danger' : 'bc-btn bc-btn-sm bc-btn-primary';
      confirmBtn.textContent = isAll ? '确认全部清空' : '确认重置评分';
      confirmBtn.addEventListener('click', () => {
        if (isAll) {
          stats = createEmptyStats();
          statsPoolFilter = 'all';
          saveStats();
        } else {
          resetMetricsKeepHighRecords();
        }
        resetConfirmMode = '';
        updateWidgetUI();
        updateModalTabLabels();
        renderStatsTab(container);
      });

      btns.append(cancelBtn, confirmBtn);
      banner.append(msg, btns);
      footer.appendChild(banner);
    }

    wrap.appendChild(footer);

    container.replaceChildren(wrap);
  }

  // ----- Tab 2: High-Rarity Records -----
  function renderRecordsTab(container) {
    const wrap = document.createElement('div');

    const toolbar = document.createElement('div');
    toolbar.className = 'bc-records-toolbar';

    const seg = document.createElement('div');
    seg.className = 'bc-seg-group';
    const filters = [
      { key: 'all', label: '全部' },
      { key: 'UR', label: 'UR' },
      { key: 'SSR', label: 'SSR' },
    ];
    for (const f of filters) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `bc-seg-btn${recordFilter === f.key ? ' is-active' : ''}`;
      btn.textContent = f.label;
      btn.addEventListener('click', () => {
        recordFilter = f.key;
        seg.querySelectorAll('.bc-seg-btn').forEach(el => el.classList.remove('is-active'));
        btn.classList.add('is-active');
        renderRecordsListOnly();
      });
      seg.appendChild(btn);
    }

    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'bc-search-input';
    search.placeholder = '搜索角色名 / ID / 卡包';
    search.value = recordSearch;
    search.addEventListener('input', event => {
      recordSearch = String(event.target.value || '');
      renderRecordsListOnly();
    });

    toolbar.append(seg, search);

    const list = document.createElement('div');
    list.className = 'bc-records-list';

    wrap.append(toolbar, list);
    container.replaceChildren(wrap);
    renderRecordsListOnly();
  }

  function renderRecordsListOnly() {
    const list = document.querySelector('#bc-modal-overlay .bc-records-list');
    if (!list) return;

    const query = recordSearch.trim().toLowerCase();
    const filtered = stats.highRecords.filter(rec => {
      if (recordFilter !== 'all' && rec.rarity !== recordFilter) return false;
      if (!query) return true;
      const hay = `${rec.name || ''} ${rec.id || ''} ${rec.serial || ''} ${rec.cardKey || ''} ${rec.packName || ''} ${rec.packKind || ''}`.toLowerCase();
      return hay.includes(query);
    });

    if (!filtered.length) {
      const empty = document.createElement('div');
      empty.className = 'bc-empty-box';
      empty.textContent = stats.highRecords.length
        ? '没有符合当前筛选条件的高稀有度记录。'
        : '暂未记录到 SSR 或 UR 抽出，开出高稀卡牌后将自动记录明细。';
      list.replaceChildren(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    for (let i = 0; i < filtered.length; i += 1) {
      const rec = filtered[i];
      const row = document.createElement('div');
      row.className = 'bc-record-row';

      const chip = document.createElement('span');
      chip.className = `bc-rarity-chip bc-rarity-${rec.rarity}`;
      chip.textContent = rec.rarity;

      const main = document.createElement('div');
      main.className = 'bc-record-main';

      const nameLine = document.createElement('div');
      nameLine.className = 'bc-record-name-line';
      const nameEl = document.createElement('span');
      nameEl.className = `bc-record-name${rec.name ? '' : ' is-pending'}`;
      nameEl.textContent = rec.name || '待查看';
      nameLine.appendChild(nameEl);

      if (rec.isDuplicate) {
        const dupTag = document.createElement('span');
        dupTag.className = 'bc-tag';
        dupTag.textContent = '重复';
        nameLine.appendChild(dupTag);
      }
      if (Number.isFinite(rec.score)) {
        const scoreTag = document.createElement('span');
        scoreTag.className = 'bc-tag';
        scoreTag.textContent = `评分 ${rec.score}`;
        nameLine.appendChild(scoreTag);
      }

      const idLine = document.createElement('span');
      idLine.className = 'bc-mono';
      const serialPart = rec.serial ? `NO. ${rec.serial}` : 'NO. --';
      idLine.textContent = rec.cardKey ? `${serialPart} · ${rec.cardKey}` : serialPart;

      main.append(nameLine, idLine);

      const meta = document.createElement('div');
      meta.className = 'bc-record-meta';

      const packEl = document.createElement('span');
      packEl.className = 'bc-record-pack';
      packEl.textContent = `${rec.packName || getPackName(rec.packKind)} · Lv.${rec.lv}`;

      const timeEl = document.createElement('span');
      timeEl.className = 'bc-mono';
      timeEl.textContent = formatTimestamp(rec.ts);

      meta.append(packEl, timeEl);
      row.append(chip, main, meta);
      frag.appendChild(row);
    }

    list.replaceChildren(frag);
  }

  // ----- Tab 3: Save Migration -----
  function formatSaveSummaryText(sum) {
    return (
      `Lv.${sum.lv} · 累计 ${sum.draws} 包 · 收藏 ${sum.ownedCards} 卡 · ` +
      `同名自定义卡 ${sum.namesakeCount} 张 · 库存 ${sum.totalPacks} 包 · 宝箱 ${sum.chests} 个`
    );
  }

  function formatScriptSummaryText(scriptSum) {
    const luckText =
      scriptSum.luckScore !== null ? `${scriptSum.luckScore.toFixed(1)}分` : '暂未评估';
    const rateVal = scriptSum.speedRate !== null ? scriptSum.speedRate : speedRate;
    const notifyVal = scriptSum.notifyMode !== null ? scriptSum.notifyMode : notifyMode;
    return (
      `已记录 ${scriptSum.totalCards}抽（${scriptSum.totalPacks}包）· ` +
      `SSR ${scriptSum.ssrCount} / UR ${scriptSum.urCount} · ` +
      `欧非 ${luckText} · 高稀 ${scriptSum.highRecordCount}条 · ` +
      `倍速 ${rateVal}x · 通知\u00A0${formatNotifyModeLabel(notifyVal)}`
    );
  }

  function formatLuckCell(scriptSum) {
    if (!scriptSum || scriptSum.luckScore === null) {
      return (scriptSum && scriptSum.luckTier) || '暂未评估';
    }
    return `${scriptSum.luckScore.toFixed(1)} 分 (${scriptSum.luckTier})`;
  }

  function updateExportSummaryLine() {
    const el = document.querySelector('#bc-modal-overlay .bc-export-summary');
    if (el) {
      const sum = summarizeGameSave(readGameSave(), safeGetItem(GAME_LANG_KEY));
      el.textContent = `当前存档：${formatSaveSummaryText(sum)}`;
    }
    const scriptEl = document.querySelector('#bc-modal-overlay .bc-export-script-summary');
    if (scriptEl) {
      const curScriptSum = summarizeScriptState(stats, speedRate, notifyMode);
      scriptEl.textContent = `插件统计：${formatScriptSummaryText(curScriptSum)}`;
    }
  }

  function renderMigrationTab(container) {
    const wrap = document.createElement('div');
    wrap.className = 'bc-stack';

    const curSave = readGameSave();
    const curLang = safeGetItem(GAME_LANG_KEY);
    const curSummary = summarizeGameSave(curSave, curLang);
    const curScriptSummary = summarizeScriptState(stats, speedRate, notifyMode);

    // 1. Export Card
    const exportCard = document.createElement('div');
    exportCard.className = 'bc-card-plain';

    const expTitle = document.createElement('h3');
    expTitle.className = 'bc-section-title';
    expTitle.textContent = '导出存档';

    const expSummary = document.createElement('p');
    expSummary.className = 'bc-summary-line bc-export-summary';
    expSummary.textContent = `当前存档：${formatSaveSummaryText(curSummary)}`;

    const expScriptSummary = document.createElement('p');
    expScriptSummary.className = 'bc-summary-line bc-export-script-summary';
    expScriptSummary.textContent = `插件统计：${formatScriptSummaryText(curScriptSummary)}`;

    const expCheckLabel = document.createElement('label');
    expCheckLabel.className = 'bc-check-row';
    const expCheck = document.createElement('input');
    expCheck.type = 'checkbox';
    expCheck.checked = exportIncludeScript;
    expCheck.addEventListener('change', () => {
      exportIncludeScript = expCheck.checked;
    });
    const expCheckText = document.createElement('span');
    expCheckText.textContent = '同时包含插件统计、高稀明细与设置（倍速/通知/开关）';
    expCheckLabel.append(expCheck, expCheckText);

    const expBtnRow = document.createElement('div');
    expBtnRow.className = 'bc-btn-row';

    const downloadBtn = document.createElement('button');
    downloadBtn.type = 'button';
    downloadBtn.className = 'bc-btn bc-btn-primary';
    downloadBtn.innerHTML = `${svgDownload()}<span>下载存档文件 (.json)</span>`;
    downloadBtn.addEventListener('click', () => {
      const bundle = buildExportBundle(exportIncludeScript);
      const text = JSON.stringify(bundle, null, 2);
      const filename = `100bcards-save-${formatFileStamp()}.json`;
      downloadJsonText(filename, text);
      exportFeedback = `已生成存档文件 ${filename}`;
      renderMigrationTab(container);
    });

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'bc-btn';
    copyBtn.textContent = '复制 JSON';
    copyBtn.addEventListener('click', async () => {
      try {
        const bundle = buildExportBundle(exportIncludeScript);
        await copyTextToClipboard(JSON.stringify(bundle, null, 2));
        exportFeedback = '存档 JSON 已复制到剪贴板';
      } catch {
        exportFeedback = '复制失败，请使用下载存档文件功能';
      }
      renderMigrationTab(container);
    });

    expBtnRow.append(downloadBtn, copyBtn);
    exportCard.append(expTitle, expSummary, expScriptSummary, expCheckLabel, expBtnRow);

    if (exportFeedback) {
      const fb = document.createElement('div');
      fb.className = 'bc-feedback';
      fb.textContent = exportFeedback;
      exportCard.appendChild(fb);
    }
    wrap.appendChild(exportCard);

    // 2. Import Card
    const importCard = document.createElement('div');
    importCard.className = 'bc-card-plain';

    const impTitle = document.createElement('h3');
    impTitle.className = 'bc-section-title';
    impTitle.textContent = '导入存档';

    const impDesc = document.createElement('p');
    impDesc.className = 'bc-summary-line';
    impDesc.textContent = '支持导入本插件导出的存档包（v1）或原始 human-archive-pixel-2 游戏存档 JSON。';

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.json,application/json';
    fileInput.hidden = true;
    fileInput.addEventListener('change', () => {
      const file = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      if (!file) return;
      if (file.size > MAX_IMPORT_BYTES) {
        importError = '文件体积超过 20MB 上限，已拒绝导入。';
        pendingImport = null;
        renderMigrationTab(container);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const text = typeof reader.result === 'string' ? reader.result : '';
        const res = parseAndValidateImport(text, file.size);
        if (!res.ok) {
          importError = res.error;
          pendingImport = null;
        } else {
          importError = '';
          pendingImport = res;
          importApplyScript = Boolean(res.script);
        }
        renderMigrationTab(container);
      };
      reader.onerror = () => {
        importError = '读取文件失败，请重试。';
        pendingImport = null;
        renderMigrationTab(container);
      };
      reader.readAsText(file, 'utf-8');
    });

    const impBtnRow = document.createElement('div');
    impBtnRow.className = 'bc-btn-row';

    const pickFileBtn = document.createElement('button');
    pickFileBtn.type = 'button';
    pickFileBtn.className = 'bc-btn';
    pickFileBtn.innerHTML = `${svgUpload()}<span>选择 .json 文件</span>`;
    pickFileBtn.addEventListener('click', () => fileInput.click());

    const togglePasteBtn = document.createElement('button');
    togglePasteBtn.type = 'button';
    togglePasteBtn.className = 'bc-btn';
    togglePasteBtn.textContent = pasteAreaOpen ? '收起粘贴框' : '粘贴 JSON';
    togglePasteBtn.addEventListener('click', () => {
      pasteAreaOpen = !pasteAreaOpen;
      renderMigrationTab(container);
    });

    impBtnRow.append(pickFileBtn, togglePasteBtn, fileInput);
    importCard.append(impTitle, impDesc, impBtnRow);

    if (pasteAreaOpen) {
      const pasteBox = document.createElement('div');
      pasteBox.className = 'bc-paste-box';

      const ta = document.createElement('textarea');
      ta.className = 'bc-textarea';
      ta.placeholder = '在此粘贴导出的 JSON 内容...';
      ta.value = pasteDraftText;
      ta.addEventListener('input', () => {
        pasteDraftText = ta.value;
      });

      const parseBtnRow = document.createElement('div');
      parseBtnRow.className = 'bc-btn-row';
      const parseBtn = document.createElement('button');
      parseBtn.type = 'button';
      parseBtn.className = 'bc-btn bc-btn-sm';
      parseBtn.textContent = '校验并预览';
      parseBtn.addEventListener('click', () => {
        const res = parseAndValidateImport(pasteDraftText);
        if (!res.ok) {
          importError = res.error;
          pendingImport = null;
        } else {
          importError = '';
          pendingImport = res;
          importApplyScript = Boolean(res.script);
        }
        renderMigrationTab(container);
      });
      parseBtnRow.appendChild(parseBtn);

      pasteBox.append(ta, parseBtnRow);
      importCard.appendChild(pasteBox);
    }

    if (importError) {
      const errBox = document.createElement('div');
      errBox.className = 'bc-error-box';
      errBox.textContent = importError;
      importCard.appendChild(errBox);
    }

    if (pendingImport) {
      const preview = document.createElement('div');
      preview.className = 'bc-preview-box';

      const cmpTable = document.createElement('table');
      cmpTable.className = 'bc-compare-table';
      const cmpHead = document.createElement('thead');
      const cmpHeadRow = document.createElement('tr');
      for (const col of ['项目', '当前存档', '待导入存档']) {
        const th = document.createElement('th');
        th.textContent = col;
        cmpHeadRow.appendChild(th);
      }
      cmpHead.appendChild(cmpHeadRow);
      cmpTable.appendChild(cmpHead);

      const impSum = pendingImport.summary;
      const cmpRows = [
        { cells: ['等级', `Lv.${curSummary.lv}`, `Lv.${impSum.lv}`] },
        { cells: ['累计开包', `${curSummary.draws} 包`, `${impSum.draws} 包`] },
        { cells: ['收藏卡牌', `${curSummary.ownedCards} 张`, `${impSum.ownedCards} 张`] },
        { cells: ['同名自定义卡', `${curSummary.namesakeCount} 张`, `${impSum.namesakeCount} 张`] },
        { cells: ['库存卡包', `${curSummary.totalPacks} 包`, `${impSum.totalPacks} 包`] },
        { cells: ['经验宝箱', `${curSummary.chests} 个`, `${impSum.chests} 个`] },
        {
          cells: [
            '导出时间',
            '当前页面',
            pendingImport.exportedAt ? formatTimestamp(Date.parse(pendingImport.exportedAt)) : '原始存档无时间戳',
          ],
        },
      ];

      if (pendingImport.script && pendingImport.scriptSummary) {
        const impScriptSum = pendingImport.scriptSummary;
        const impSpeedLabel = impScriptSum.speedRate !== null ? `${impScriptSum.speedRate}x` : '沿用当前';
        const impNotifyLabel =
          impScriptSum.notifyMode !== null
            ? formatNotifyModeLabel(impScriptSum.notifyMode)
            : '沿用当前';
        cmpRows.push(
          {
            sectionStart: true,
            cells: [
              '统计抽数',
              `${curScriptSummary.totalCards} 张 / ${curScriptSummary.totalPacks} 包`,
              impScriptSum.hasStats
                ? `${impScriptSum.totalCards} 张 / ${impScriptSum.totalPacks} 包`
                : '未包含',
            ],
          },
          {
            cells: [
              'SSR / UR 抽出',
              `${curScriptSummary.ssrCount} / ${curScriptSummary.urCount}`,
              impScriptSum.hasStats
                ? `${impScriptSum.ssrCount} / ${impScriptSum.urCount}`
                : '未包含',
            ],
          },
          {
            cells: [
              '欧非评分',
              formatLuckCell(curScriptSummary),
              impScriptSum.hasStats ? formatLuckCell(impScriptSum) : '未包含',
            ],
          },
          {
            cells: [
              '高稀记录',
              `${curScriptSummary.highRecordCount} 条`,
              impScriptSum.hasStats ? `${impScriptSum.highRecordCount} 条` : '未包含',
            ],
          },
          {
            cells: [
              '倍速 / 通知',
              `${curScriptSummary.speedRate}x / ${formatNotifyModeLabel(curScriptSummary.notifyMode)}`,
              `${impSpeedLabel} / ${impNotifyLabel}`,
            ],
          }
        );
      }

      const cmpBody = document.createElement('tbody');
      for (const rowDef of cmpRows) {
        const tr = document.createElement('tr');
        if (rowDef.sectionStart) tr.className = 'bc-compare-section-start';
        for (const cellText of rowDef.cells) {
          const td = document.createElement('td');
          td.textContent = cellText;
          tr.appendChild(td);
        }
        cmpBody.appendChild(tr);
      }
      cmpTable.appendChild(cmpBody);
      preview.appendChild(cmpTable);

      if (pendingImport.baseLimitedPatched) {
        const patchNote = document.createElement('div');
        patchNote.className = 'bc-muted-note';
        patchNote.textContent = '已自动补全 baseLimited: true，防止游戏加载时重置基础卡包库存。';
        preview.appendChild(patchNote);
      }

      if (pendingImport.script) {
        const impScriptLabel = document.createElement('label');
        impScriptLabel.className = 'bc-check-row';
        const impScriptCb = document.createElement('input');
        impScriptCb.type = 'checkbox';
        impScriptCb.checked = importApplyScript;
        impScriptCb.addEventListener('change', () => {
          importApplyScript = impScriptCb.checked;
        });
        const impScriptTxt = document.createElement('span');
        impScriptTxt.textContent = '同时导入插件统计、高稀明细与设置';
        impScriptLabel.append(impScriptCb, impScriptTxt);
        preview.appendChild(impScriptLabel);
      }

      const warn = document.createElement('div');
      warn.className = 'bc-warn-box';
      warn.textContent =
        '导入前请先关闭其他已打开的 100bcards.com 标签页，避免旧页面定时写回覆盖新存档。确认导入前系统会自动备份当前存档，随后立即刷新页面生效。';
      preview.appendChild(warn);

      const confirmRow = document.createElement('div');
      confirmRow.className = 'bc-btn-row';

      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'bc-btn bc-btn-gold';
      confirmBtn.textContent = '确认导入并刷新';
      confirmBtn.addEventListener('click', () => {
        commitImport(pendingImport, importApplyScript);
      });

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'bc-btn';
      cancelBtn.textContent = '取消';
      cancelBtn.addEventListener('click', () => {
        pendingImport = null;
        importError = '';
        renderMigrationTab(container);
      });

      confirmRow.append(confirmBtn, cancelBtn);
      preview.appendChild(confirmRow);
      importCard.appendChild(preview);
    }

    wrap.appendChild(importCard);

    // 3. Auto-Backup Recovery Bar (when 100bcards:import-backup exists)
    const backup = readImportBackup();
    if (backup) {
      const bar = document.createElement('div');
      bar.className = 'bc-backup-bar';

      const info = document.createElement('div');
      info.className = 'bc-backup-info';
      const title = document.createElement('span');
      title.className = 'bc-backup-title';
      title.textContent = '上次导入前自动备份';
      const detail = document.createElement('span');
      detail.className = 'bc-mono';
      const tsStr = backup.parsed.exportedAt
        ? formatTimestamp(Date.parse(backup.parsed.exportedAt))
        : '--';
      const statsSuffix =
        backup.parsed.scriptSummary && backup.parsed.scriptSummary.hasStats
          ? ` · 统计 ${backup.parsed.scriptSummary.totalCards}抽`
          : '';
      detail.textContent = `${tsStr} · Lv.${backup.parsed.summary.lv} · ${backup.parsed.summary.draws}包 · ${backup.parsed.summary.ownedCards}卡${statsSuffix}`;
      info.append(title, detail);

      const actions = document.createElement('div');
      actions.className = 'bc-btn-row';

      const restoreBtn = document.createElement('button');
      restoreBtn.type = 'button';
      restoreBtn.className = 'bc-btn bc-btn-sm';
      restoreBtn.textContent = '恢复上次导入前备份';
      restoreBtn.addEventListener('click', () => {
        importError = '';
        pendingImport = backup.parsed;
        importApplyScript = Boolean(backup.parsed.script);
        renderMigrationTab(container);
      });

      const dlBackupBtn = document.createElement('button');
      dlBackupBtn.type = 'button';
      dlBackupBtn.className = 'bc-btn bc-btn-sm';
      dlBackupBtn.textContent = '下载备份';
      dlBackupBtn.addEventListener('click', () => {
        downloadJsonText(`100bcards-backup-${formatFileStamp()}.json`, backup.raw);
      });

      actions.append(restoreBtn, dlBackupBtn);
      bar.append(info, actions);
      wrap.appendChild(bar);
    }

    container.replaceChildren(wrap);
  }

  // ============================================================================
  // 14. Observers & Deferred DOM Boot (document-start safe)
  // ============================================================================
  function ensurePersonCardObserver() {
    if (personCardObserved || typeof MutationObserver === 'undefined') return;
    const cardEl = document.getElementById('personCard');
    if (!cardEl) return;
    personCardObserved = true;
    const observer = new MutationObserver(() => {
      tryBackfillFromPersonCard();
    });
    observer.observe(cardEl, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    tryBackfillFromPersonCard();
  }

  function observeScreenAndCard() {
    lastObservedScreen = currentScreen();
    if (typeof MutationObserver !== 'undefined' && document.body) {
      const screenObserver = new MutationObserver(() => {
        const nextScreen = currentScreen();
        const prevScreen = lastObservedScreen;
        lastObservedScreen = nextScreen;
        if (pendingReturnHome && nextScreen !== 'market') {
          pendingReturnHome = false;
          returnScheduled = false;
          if (returnTimer !== null) {
            origClearTimeout(returnTimer);
            returnTimer = null;
          }
          setStatus('领取完成');
        }
        if (nextScreen === 'result' || nextScreen === 'binder') {
          tryBackfillFromPersonCard();
        }
        if (prevScreen === 'result' && nextScreen === 'home' && pendingNotifications.length > 0) {
          flushPendingNotifications();
        }
      });
      screenObserver.observe(document.body, {
        attributes: true,
        attributeFilter: ['data-screen'],
      });
    }
    ensurePersonCardObserver();
  }

  function bootDOM() {
    if (domBooted) return;
    if (typeof document === 'undefined' || !document.head || !document.body) return;
    domBooted = true;

    syncSpeedCssVars();
    injectSpeedStyles();
    injectStyles();
    mountWidget();
    observeScreenAndCard();
    checkAutomation();

    restartPollTimer();
    document.addEventListener('visibilitychange', checkAutomation);
    window.addEventListener('keydown', onGlobalKeyDown);
  }

  if (
    typeof document !== 'undefined' &&
    (document.readyState === 'loading' || !document.head || !document.body)
  ) {
    document.addEventListener('DOMContentLoaded', bootDOM, { once: true });
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('load', bootDOM, { once: true });
    }
  } else {
    bootDOM();
  }
})();
