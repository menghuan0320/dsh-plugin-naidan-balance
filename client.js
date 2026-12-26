/**
 * dsh-plugin-naidan-balance — Browser half (Client side).
 *
 * Packaged in DSH's `window.__ModuleLoader__.load` factory format with zero
 * build step required. Renders a draggable pure-round Naidan desktop pet in
 * `shell.overlay` with a live DeepSeek balance speech bubble, spending/recharge
 * animations, floating delta popups, and expandable balance details.
 */
window.__ModuleLoader__.load({
  id: 'dsh-plugin-naidan-balance',
  factory: function (require) {
    var module = { exports: {} };
    var exports = module.exports;
    var React = require('react');
    var h = React.createElement;
    var useState = React.useState;
    var useEffect = React.useEffect;
    var useRef = React.useRef;
    var useCallback = React.useCallback;

    var inject = ['slots'];
    var PLUGIN_ID = 'dsh-plugin-naidan-balance';
    var STORAGE_KEY = 'dsh-naidan-balance:v1';
    var API_URL = '/naidan-balance/api/balance';
    var DESKTOP_API_URL = '/naidan-balance/api/desktop';
    var NAIDAN_IMG = '/naidan-balance/assets/naidan.png';
    var TOPUP_URL = 'https://platform.deepseek.com/top_up';
    var POLL_MS = 30000;

    var SIZE_MAP = { sm: 84, md: 108, lg: 136 };

    var LINES = {
      idle: [
        '稳如老蛋，放心造~',
        '蛋蛋帮你盯着余额呢',
        '戳我可以立刻刷新余额',
        '点气泡可以看明细哦',
      ],
      low: [
        '余额告急，快喂蛋充值！',
        '蛋快饿扁了，余额偏低~',
        '省着点用，蛋有点慌！',
      ],
      depleted: [
        '余额耗尽啦！快去充点吧',
        '一滴不剩了，蛋已石化…',
      ],
      spend: [
        '哎呀，又花了一点点！',
        'Token 燃烧中，蛋微微一抖',
        '刚扣费啦，正在努力干活~',
      ],
      recharge: [
        '哇！余额变多了，蛋复活了！',
        '感谢老板投喂，满血开工！',
      ],
      click: [
        '弹一下~ 帮你查最新余额！',
        'duang！刷新中…',
        '别戳啦，蛋要滚走了~',
      ],
      error: [
        '查余额失败，点我重试',
        '请检查 DEEPSEEK_API_KEY 配置',
      ],
    };

    var CSS = [
      '.ndb-root{position:fixed;z-index:9600;user-select:none;-webkit-user-select:none;font-family:var(--dsw-font-sans,-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif);pointer-events:none;}',
      '.ndb-root *{box-sizing:border-box;}',
      '.ndb-stage{position:relative;display:flex;flex-direction:column;align-items:center;pointer-events:auto;}',

      /* Speech Bubble */
      '.ndb-bubble-wrap{position:relative;margin-bottom:8px;max-width:252px;min-width:154px;transition:transform .22s cubic-bezier(.22,1,.36,1),opacity .2s ease;}',
      '.ndb-bubble{position:relative;padding:9px 12px;border-radius:16px;background:var(--dsw-alias-bg-elevated,rgba(255,255,255,0.94));color:var(--dsw-alias-label-primary,#1c212b);border:1px solid var(--dsw-alias-border-subtle,rgba(28,33,43,0.10));box-shadow:0 10px 28px rgba(15,23,42,0.14),0 2px 6px rgba(15,23,42,0.06);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);cursor:pointer;transition:border-color .2s,box-shadow .2s,transform .15s;}',
      '.ndb-bubble:hover{box-shadow:0 12px 32px rgba(15,23,42,0.18),0 2px 8px rgba(15,23,42,0.08);}',
      '.ndb-root[data-theme="dark"] .ndb-bubble{background:var(--dsw-alias-bg-elevated,rgba(28,31,38,0.94));color:var(--dsw-alias-label-primary,#f3f5f8);border-color:var(--dsw-alias-border-subtle,rgba(255,255,255,0.13));box-shadow:0 12px 32px rgba(0,0,0,0.45);}',
      '.ndb-bubble[data-state="warning"]{border-color:rgba(245,158,11,0.58);}',
      '.ndb-bubble[data-state="error"]{border-color:rgba(239,68,68,0.58);}',
      '.ndb-bubble[data-state="spend"]{border-color:rgba(244,63,94,0.65);}',
      '.ndb-bubble[data-state="recharge"]{border-color:rgba(16,185,129,0.65);}',
      '.ndb-bubble::after{content:"";position:absolute;left:50%;bottom:-6px;width:11px;height:11px;background:inherit;border-right:1px solid;border-bottom:1px solid;border-color:inherit;transform:translateX(-50%) rotate(45deg);border-radius:0 0 2px 0;}',

      '.ndb-b-head{display:flex;align-items:center;justify-content:space-between;gap:8px;}',
      '.ndb-b-left{display:flex;align-items:center;gap:6px;min-width:0;}',
      '.ndb-dot{width:8px;height:8px;border-radius:50%;flex:none;background:#10b981;box-shadow:0 0 0 3px rgba(16,185,129,0.18);}',
      '.ndb-dot[data-state="loading"]{background:#38bdf8;box-shadow:0 0 0 3px rgba(56,189,248,0.22);animation:ndb-pulse 1.1s ease-in-out infinite;}',
      '.ndb-dot[data-state="warning"]{background:#f59e0b;box-shadow:0 0 0 3px rgba(245,158,11,0.22);}',
      '.ndb-dot[data-state="error"]{background:#ef4444;box-shadow:0 0 0 3px rgba(239,68,68,0.22);}',
      '.ndb-amount{font-size:16px;font-weight:700;letter-spacing:-0.01em;font-variant-numeric:tabular-nums;white-space:nowrap;line-height:1.2;}',
      '.ndb-tag{font-size:10px;font-weight:600;padding:1px 6px;border-radius:999px;background:rgba(245,197,66,0.22);color:#9a6700;white-space:nowrap;}',
      '.ndb-root[data-theme="dark"] .ndb-tag{background:rgba(245,197,66,0.18);color:#fde047;}',
      '.ndb-mood{margin-top:4px;font-size:11.5px;line-height:1.4;opacity:0.74;word-break:break-word;}',

      /* Expanded Detail Drawer */
      '.ndb-details{margin-top:8px;padding-top:8px;border-top:1px solid rgba(127,127,127,0.18);font-size:11.5px;display:flex;flex-direction:column;gap:4px;cursor:default;}',
      '.ndb-row{display:flex;justify-content:space-between;align-items:center;gap:12px;}',
      '.ndb-row-k{opacity:0.65;}',
      '.ndb-row-v{font-weight:600;font-variant-numeric:tabular-nums;}',
      '.ndb-err-box{font-size:11px;line-height:1.45;color:#ef4444;background:rgba(239,68,68,0.08);padding:6px 8px;border-radius:8px;word-break:break-word;}',
      '.ndb-actions{display:flex;align-items:center;gap:6px;margin-top:6px;}',
      '.ndb-btn{flex:1;appearance:none;border:1px solid rgba(127,127,127,0.22);background:rgba(127,127,127,0.08);color:inherit;font:inherit;font-size:11px;font-weight:600;padding:5px 8px;border-radius:8px;cursor:pointer;text-align:center;text-decoration:none;transition:background .15s,border-color .15s;white-space:nowrap;}',
      '.ndb-btn:hover{background:rgba(245,197,66,0.22);border-color:rgba(217,155,30,0.45);}',
      '.ndb-btn-primary{background:rgba(245,197,66,0.28);border-color:rgba(217,155,30,0.5);}',
      '.ndb-settings{margin-top:6px;padding-top:6px;border-top:1px dashed rgba(127,127,127,0.2);display:flex;flex-direction:column;gap:6px;}',
      '.ndb-seg{display:flex;gap:4px;}',
      '.ndb-seg button{flex:1;appearance:none;border:1px solid rgba(127,127,127,0.22);background:transparent;color:inherit;font:inherit;font-size:10.5px;padding:3px 6px;border-radius:6px;cursor:pointer;}',
      '.ndb-seg button[data-active="true"]{background:rgba(245,197,66,0.32);border-color:rgba(217,155,30,0.65);font-weight:700;}',

      /* Pet Body */
      '.ndb-pet-box{position:relative;display:flex;align-items:center;justify-content:center;cursor:grab;touch-action:none;}',
      '.ndb-pet-box[data-dragging="true"]{cursor:grabbing;}',
      '.ndb-shadow{position:absolute;bottom:3px;width:62%;height:12px;border-radius:50%;background:radial-gradient(ellipse at center,rgba(15,23,42,0.22) 0%,rgba(15,23,42,0) 72%);pointer-events:none;transition:transform .2s ease,opacity .2s ease;}',
      '.ndb-pet-wrap{position:relative;display:block;transform-origin:50% 88%;will-change:transform,filter;}',
      '.ndb-pet-img{display:block;width:100%;height:100%;object-fit:contain;pointer-events:none;-webkit-user-drag:none;filter:drop-shadow(0 6px 12px rgba(15,23,42,0.16));}',
      '.ndb-pet-wrap[data-anim="idle"]{animation:ndb-breathe 3.4s ease-in-out infinite;}',
      '.ndb-pet-wrap[data-anim="bounce"]{animation:ndb-jelly .56s cubic-bezier(.22,1,.36,1);}',
      '.ndb-pet-wrap[data-anim="hurt"]{animation:ndb-hurt .58s ease-in-out;}',
      '.ndb-pet-wrap[data-anim="recharge"]{animation:ndb-celebrate .76s cubic-bezier(.22,1,.36,1);}',
      '.ndb-pet-wrap[data-anim="low"]{animation:ndb-wobble 2.8s ease-in-out infinite;}',

      /* Cute Overlays on Pet */
      '.ndb-sweat{position:absolute;top:16%;right:14%;width:16px;height:20px;pointer-events:none;animation:ndb-sweat-drop 1.4s ease-in-out infinite;}',
      '.ndb-blush{position:absolute;top:36%;left:0;right:0;height:14px;pointer-events:none;display:flex;justify-content:space-between;padding:0 18%;opacity:0;transition:opacity .2s;}',
      '.ndb-blush[data-show="true"]{opacity:0.88;}',
      '.ndb-blush span{width:18px;height:10px;border-radius:50%;background:radial-gradient(circle,rgba(255,120,145,0.72) 0%,rgba(255,120,145,0) 72%);}',
      '.ndb-sparkle{position:absolute;top:2%;left:8%;right:8%;height:26px;pointer-events:none;display:flex;justify-content:space-between;animation:ndb-sparkle-pop .85s ease-out forwards;}',

      /* Floating Delta Text (-¥0.01 / +¥20.00) */
      '.ndb-float{position:absolute;top:4px;left:50%;transform:translateX(-50%);font-size:15px;font-weight:800;font-variant-numeric:tabular-nums;white-space:nowrap;pointer-events:none;text-shadow:0 2px 6px rgba(0,0,0,0.22);animation:ndb-float-up 1.45s cubic-bezier(.16,1,.3,1) forwards;z-index:10;}',
      '.ndb-float[data-kind="spend"]{color:#f43f5e;}',
      '.ndb-float[data-kind="recharge"]{color:#10b981;}',

      /* Hover Mini Bar */
      '.ndb-dock{margin-top:4px;display:flex;align-items:center;gap:4px;padding:3px 6px;border-radius:999px;background:var(--dsw-alias-bg-elevated,rgba(255,255,255,0.88));color:var(--dsw-alias-label-secondary,#475569);border:1px solid var(--dsw-alias-border-subtle,rgba(15,23,42,0.10));box-shadow:0 4px 12px rgba(15,23,42,0.10);backdrop-filter:blur(8px);opacity:0;transform:translateY(-3px);transition:opacity .18s ease,transform .18s ease;}',
      '.ndb-root[data-theme="dark"] .ndb-dock{background:var(--dsw-alias-bg-elevated,rgba(28,31,38,0.88));color:#cbd5e1;border-color:rgba(255,255,255,0.12);}',
      '.ndb-stage:hover .ndb-dock,.ndb-stage:focus-within .ndb-dock{opacity:1;transform:translateY(0);}',
      '.ndb-dock button{appearance:none;border:0;background:transparent;color:inherit;font:inherit;font-size:11px;padding:2px 6px;border-radius:999px;cursor:pointer;white-space:nowrap;}',
      '.ndb-dock button:hover{background:rgba(245,197,66,0.25);color:var(--dsw-alias-label-primary,inherit);}',

      /* Collapsed Pill */
      '.ndb-pill{pointer-events:auto;display:inline-flex;align-items:center;gap:7px;padding:6px 12px;border-radius:999px;background:var(--dsw-alias-bg-elevated,rgba(255,255,255,0.94));color:var(--dsw-alias-label-primary,#1c212b);border:1px solid var(--dsw-alias-border-subtle,rgba(28,33,43,0.12));box-shadow:0 8px 22px rgba(15,23,42,0.16);backdrop-filter:blur(10px);cursor:pointer;font-size:13px;font-weight:700;font-variant-numeric:tabular-nums;transition:transform .16s ease;}',
      '.ndb-root[data-theme="dark"] .ndb-pill{background:rgba(28,31,38,0.94);color:#f3f5f8;border-color:rgba(255,255,255,0.14);}',
      '.ndb-pill:hover{transform:translateY(-2px);}',
      '.ndb-pill img{width:20px;height:20px;object-fit:contain;}',

      /* Keyframes */
      '@keyframes ndb-pulse{0%,100%{opacity:1;transform:scale(1);}50%{opacity:.45;transform:scale(.82);}}',
      '@keyframes ndb-breathe{0%,100%{transform:translateY(0) scale(1,1);}50%{transform:translateY(-3px) scale(1.022,0.982);}}',
      '@keyframes ndb-jelly{0%{transform:scale(1,1);}22%{transform:scale(1.16,0.84) translateY(5px);}48%{transform:scale(0.90,1.12) translateY(-10px);}72%{transform:scale(1.05,0.95) translateY(1px);}100%{transform:scale(1,1) translateY(0);}}',
      '@keyframes ndb-hurt{0%{transform:translateX(0) rotate(0);filter:none;}15%{transform:translateX(-6px) rotate(-5deg);filter:drop-shadow(0 0 10px rgba(244,63,94,0.75)) saturate(1.25);}35%{transform:translateX(6px) rotate(5deg);filter:drop-shadow(0 0 12px rgba(244,63,94,0.75));}55%{transform:translateX(-4px) rotate(-3deg);}75%{transform:translateX(4px) rotate(2deg);}100%{transform:translateX(0) rotate(0);filter:none;}}',
      '@keyframes ndb-celebrate{0%{transform:translateY(0) scale(1,1);}20%{transform:translateY(4px) scale(1.12,0.88);}45%{transform:translateY(-18px) scale(0.94,1.08) rotate(-4deg);}65%{transform:translateY(2px) scale(1.08,0.92);}82%{transform:translateY(-9px) scale(0.97,1.04) rotate(3deg);}100%{transform:translateY(0) scale(1,1);}}',
      '@keyframes ndb-wobble{0%,100%{transform:rotate(0deg) translateY(0);}25%{transform:rotate(-2.5deg) translateY(1px);}75%{transform:rotate(2.5deg) translateY(1px);}}',
      '@keyframes ndb-float-up{0%{opacity:0;transform:translate(-50%,6px) scale(0.85);}18%{opacity:1;transform:translate(-50%,-10px) scale(1.08);}100%{opacity:0;transform:translate(-50%,-46px) scale(0.98);}}',
      '@keyframes ndb-sweat-drop{0%,100%{transform:translateY(0);opacity:0.95;}60%{transform:translateY(5px);opacity:0.65;}}',
      '@keyframes ndb-sparkle-pop{0%{opacity:0;transform:scale(0.5) translateY(6px);}35%{opacity:1;transform:scale(1.1) translateY(-2px);}100%{opacity:0;transform:scale(1.25) translateY(-14px);}}',
    ].join('\n');

    function ensureStyles() {
      if (typeof document === 'undefined') return;
      if (document.querySelector('style[data-plugin-css="' + PLUGIN_ID + '"]')) return;
      var style = document.createElement('style');
      style.dataset.plugin = PLUGIN_ID;
      style.dataset.pluginCss = PLUGIN_ID;
      style.textContent = CSS;
      document.head.appendChild(style);
    }

    function currencySymbol(currency) {
      if (currency === 'CNY') return '\u00A5';
      if (currency === 'USD') return '$';
      return currency ? currency + ' ' : '\u00A5';
    }

    function formatMoney(val, currency) {
      var n = Number(val);
      if (!Number.isFinite(n)) return '--';
      return currencySymbol(currency) + n.toFixed(2);
    }

    function pickLine(kind) {
      var list = LINES[kind] || LINES.idle;
      return list[Math.floor(Math.random() * list.length)];
    }

    function detectDarkTheme() {
      if (typeof document === 'undefined') return false;
      var root = document.documentElement;
      var body = document.body;
      var dt = (root && root.getAttribute('data-theme')) || (body && body.getAttribute('data-theme')) || '';
      if (/dark/i.test(dt)) return true;
      if (/light/i.test(dt)) return false;
      if ((root && root.classList.contains('dark')) || (body && body.classList.contains('dark'))) return true;
      if (typeof window !== 'undefined' && window.matchMedia) {
        return window.matchMedia('(prefers-color-scheme: dark)').matches;
      }
      return false;
    }

    function loadPrefs() {
      var fallback = {
        right: 28,
        bottom: 24,
        size: 'md',
        showBubble: true,
        collapsed: false,
        sound: true,
        lowThreshold: 5,
      };
      try {
        var raw = window.localStorage && window.localStorage.getItem(STORAGE_KEY);
        if (!raw) return fallback;
        var parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return fallback;
        return {
          right: Number.isFinite(parsed.right) ? parsed.right : fallback.right,
          bottom: Number.isFinite(parsed.bottom) ? parsed.bottom : fallback.bottom,
          size: SIZE_MAP[parsed.size] ? parsed.size : fallback.size,
          showBubble: typeof parsed.showBubble === 'boolean' ? parsed.showBubble : fallback.showBubble,
          collapsed: typeof parsed.collapsed === 'boolean' ? parsed.collapsed : fallback.collapsed,
          sound: typeof parsed.sound === 'boolean' ? parsed.sound : fallback.sound,
          lowThreshold: Number.isFinite(parsed.lowThreshold) && parsed.lowThreshold >= 0
            ? parsed.lowThreshold
            : fallback.lowThreshold,
        };
      } catch (e) {
        return fallback;
      }
    }

    function savePrefs(prefs) {
      try {
        if (window.localStorage) {
          window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
        }
      } catch (e) {
        // ignore storage quota errors
      }
    }

    function playTone(kind) {
      try {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        var ctx = new AC();
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        var now = ctx.currentTime;
        if (kind === 'bounce') {
          osc.type = 'sine';
          osc.frequency.setValueAtTime(340, now);
          osc.frequency.exponentialRampToValueAtTime(620, now + 0.09);
          osc.frequency.exponentialRampToValueAtTime(420, now + 0.16);
          gain.gain.setValueAtTime(0.08, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
          osc.start(now);
          osc.stop(now + 0.19);
        } else if (kind === 'spend') {
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(310, now);
          osc.frequency.exponentialRampToValueAtTime(175, now + 0.14);
          gain.gain.setValueAtTime(0.08, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
          osc.start(now);
          osc.stop(now + 0.17);
        } else if (kind === 'recharge') {
          osc.type = 'sine';
          osc.frequency.setValueAtTime(440, now);
          osc.frequency.setValueAtTime(554, now + 0.07);
          osc.frequency.setValueAtTime(659, now + 0.14);
          gain.gain.setValueAtTime(0.09, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
          osc.start(now);
          osc.stop(now + 0.3);
        }
        setTimeout(function () {
          try { ctx.close(); } catch (e) { /* ignore */ }
        }, 450);
      } catch (e) {
        // audio blocked or unavailable
      }
    }

    function SweatIcon() {
      return h('svg', { className: 'ndb-sweat', viewBox: '0 0 24 30', fill: 'none' },
        h('path', {
          d: 'M12 2 C12 2 21 13.2 21 19.2 C21 24.1 17 28 12 28 C7 28 3 24.1 3 19.2 C3 13.2 12 2 12 2 Z',
          fill: '#60a5fa',
          stroke: '#eff6ff',
          strokeWidth: '2',
        }),
        h('ellipse', { cx: '8.5', cy: '18', rx: '2', ry: '3.5', fill: 'rgba(255,255,255,0.65)' })
      );
    }

    function SparklesIcon() {
      return h('div', { className: 'ndb-sparkle', 'aria-hidden': 'true' },
        h('span', { style: { fontSize: '15px' } }, '\u2728'),
        h('span', { style: { fontSize: '13px', marginTop: '4px' } }, '\u2B50')
      );
    }

    function NaidanBalanceOverlay() {
      var prefsTuple = useState(loadPrefs);
      var prefs = prefsTuple[0];
      var setPrefs = prefsTuple[1];

      var snapTuple = useState({
        status: 'loading',
        balance: null,
        primary: null,
        error: null,
        fetchedAt: 0,
        sessionSpent: 0,
        lastDelta: 0,
        deltaSeq: 0,
        lowBalanceThreshold: 5,
      });
      var snap = snapTuple[0];
      var setSnap = snapTuple[1];

      var expandedTuple = useState(false);
      var expanded = expandedTuple[0];
      var setExpanded = expandedTuple[1];

      var showSettingsTuple = useState(false);
      var showSettings = showSettingsTuple[0];
      var setShowSettings = showSettingsTuple[1];

      var animTuple = useState('idle');
      var anim = animTuple[0];
      var setAnim = animTuple[1];

      var moodTuple = useState(function () { return pickLine('idle'); });
      var mood = moodTuple[0];
      var setMood = moodTuple[1];

      var blushTuple = useState(false);
      var blush = blushTuple[0];
      var setBlush = blushTuple[1];

      var floatsTuple = useState([]);
      var floats = floatsTuple[0];
      var setFloats = floatsTuple[1];

      var darkTuple = useState(detectDarkTheme);
      var dark = darkTuple[0];
      var setDark = darkTuple[1];

      var draggingTuple = useState(false);
      var dragging = draggingTuple[0];
      var setDragging = draggingTuple[1];

      var tiltTuple = useState(0);
      var tilt = tiltTuple[0];
      var setTilt = tiltTuple[1];

      var lastDeltaSeqRef = useRef(0);
      var animTimerRef = useRef(null);
      var prefsRef = useRef(prefs);
      prefsRef.current = prefs;

      var updatePrefs = useCallback(function (patch) {
        setPrefs(function (prev) {
          var next = Object.assign({}, prev, patch);
          savePrefs(next);
          return next;
        });
      }, []);

      var triggerTransientAnim = useCallback(function (kind, durationMs) {
        if (animTimerRef.current) clearTimeout(animTimerRef.current);
        setAnim(kind);
        animTimerRef.current = setTimeout(function () {
          setAnim('idle');
          setBlush(false);
        }, durationMs || 700);
      }, []);

      var pushFloat = useCallback(function (text, kind) {
        var id = Date.now() + '-' + Math.random().toString(36).slice(2, 6);
        setFloats(function (prev) { return prev.concat([{ id: id, text: text, kind: kind }]); });
        setTimeout(function () {
          setFloats(function (prev) { return prev.filter(function (f) { return f.id !== id; }); });
        }, 1500);
      }, []);

      var applySnapshot = useCallback(function (data) {
        setSnap(data);
        if (!data || typeof data !== 'object') return;
        var primary = data.primary;
        var threshold = prefsRef.current.lowThreshold;

        if (data.deltaSeq && data.deltaSeq > lastDeltaSeqRef.current) {
          lastDeltaSeqRef.current = data.deltaSeq;
          var delta = Number(data.lastDelta || 0);
          var cur = primary ? primary.currency : 'CNY';
          if (delta < 0) {
            var spentStr = '-' + formatMoney(Math.abs(delta), cur);
            pushFloat(spentStr, 'spend');
            setMood('\u521A\u82B1\u4E86 ' + formatMoney(Math.abs(delta), cur) + '\uFF0C' + pickLine('spend'));
            triggerTransientAnim('hurt', 750);
            if (prefsRef.current.sound) playTone('spend');
            return;
          } else if (delta > 0) {
            var addStr = '+' + formatMoney(delta, cur);
            pushFloat(addStr, 'recharge');
            setMood('\u5145\u503C ' + addStr + '\uFF01' + pickLine('recharge'));
            setBlush(true);
            triggerTransientAnim('recharge', 950);
            if (prefsRef.current.sound) playTone('recharge');
            return;
          }
        }

        if (data.status === 'error') {
          setMood(pickLine('error'));
        } else if (data.status === 'ok' && primary) {
          if (data.balance && !data.balance.is_available) {
            setMood(pickLine('depleted'));
          } else if (primary.total <= threshold) {
            setMood(pickLine('low'));
          } else {
            setMood(function (curMood) { return curMood || pickLine('idle'); });
          }
        }
      }, [pushFloat, triggerTransientAnim]);

      var fetchBalance = useCallback(function (force) {
        var url = API_URL + (force ? '?refresh=1' : '');
        return fetch(url, { headers: { Accept: 'application/json' } })
          .then(function (res) {
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return res.json();
          })
          .then(function (data) {
            applySnapshot(data);
          })
          .catch(function (err) {
            setSnap(function (prev) {
              return Object.assign({}, prev, {
                status: 'error',
                error: String((err && err.message) || err),
                fetchedAt: Date.now(),
              });
            });
            setMood(pickLine('error'));
          });
      }, [applySnapshot]);

      // Initial fetch + polling
      useEffect(function () {
        ensureStyles();
        fetchBalance(true);
        var timer = setInterval(function () { fetchBalance(false); }, POLL_MS);
        return function () {
          clearInterval(timer);
          if (animTimerRef.current) clearTimeout(animTimerRef.current);
        };
      }, [fetchBalance]);

      // Watch theme changes
      useEffect(function () {
        if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
        var observer = new MutationObserver(function () { setDark(detectDarkTheme()); });
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] });
        if (document.body) {
          observer.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-theme'] });
        }
        return function () { observer.disconnect(); };
      }, []);

      // Clamp position on window resize
      useEffect(function () {
        function onResize() {
          var vw = window.innerWidth || 1280;
          var vh = window.innerHeight || 720;
          setPrefs(function (prev) {
            var nextRight = Math.max(8, Math.min(vw - 120, prev.right));
            var nextBottom = Math.max(8, Math.min(vh - 140, prev.bottom));
            if (nextRight === prev.right && nextBottom === prev.bottom) return prev;
            var next = Object.assign({}, prev, { right: nextRight, bottom: nextBottom });
            savePrefs(next);
            return next;
          });
        }
        window.addEventListener('resize', onResize);
        return function () { window.removeEventListener('resize', onResize); };
      }, []);

      // Drag handling on Naidan
      var dragRef = useRef({ active: false, moved: false, startX: 0, startY: 0, startRight: 0, startBottom: 0, lastX: 0 });

      var onPetPointerDown = useCallback(function (ev) {
        if (ev.button !== 0) return;
        ev.preventDefault();
        try { ev.currentTarget.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
        dragRef.current = {
          active: true,
          moved: false,
          startX: ev.clientX,
          startY: ev.clientY,
          lastX: ev.clientX,
          startRight: prefsRef.current.right,
          startBottom: prefsRef.current.bottom,
        };
        setDragging(true);
      }, []);

      var onPetPointerMove = useCallback(function (ev) {
        var d = dragRef.current;
        if (!d.active) return;
        var dx = ev.clientX - d.startX;
        var dy = ev.clientY - d.startY;
        if (Math.abs(dx) > 4 || Math.abs(dy) > 4) d.moved = true;
        if (!d.moved) return;
        var vx = ev.clientX - d.lastX;
        d.lastX = ev.clientX;
        setTilt(Math.max(-14, Math.min(14, vx * 1.15)));
        var vw = window.innerWidth || 1280;
        var vh = window.innerHeight || 720;
        var nextRight = Math.max(8, Math.min(vw - 100, d.startRight - dx));
        var nextBottom = Math.max(8, Math.min(vh - 110, d.startBottom - dy));
        setPrefs(function (prev) {
          return Object.assign({}, prev, { right: nextRight, bottom: nextBottom });
        });
      }, []);

      var onPetPointerUp = useCallback(function (ev) {
        var d = dragRef.current;
        if (!d.active) return;
        d.active = false;
        setDragging(false);
        setTilt(0);
        try { ev.currentTarget.releasePointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
        if (d.moved) {
          savePrefs(prefsRef.current);
          triggerTransientAnim('bounce', 560);
        } else {
          // Click interaction: bounce + blush + refresh balance
          setBlush(true);
          setMood(pickLine('click'));
          triggerTransientAnim('bounce', 620);
          if (prefsRef.current.sound) playTone('bounce');
          fetchBalance(true).then(function () {
            setTimeout(function () {
              setMood(function (m) {
                return LINES.click.indexOf(m) >= 0 ? pickLine('idle') : m;
              });
            }, 1400);
          });
        }
      }, [fetchBalance, triggerTransientAnim]);

      // Derived display state
      var primary = snap.primary;
      var available = !!(snap.balance && snap.balance.is_available);
      var isLow = snap.status === 'ok' && primary && (!available || primary.total <= prefs.lowThreshold);
      var dotState = snap.status === 'loading'
        ? 'loading'
        : snap.status === 'error'
          ? 'error'
          : isLow ? 'warning' : 'ok';

      var bubbleState = anim === 'hurt'
        ? 'spend'
        : anim === 'recharge'
          ? 'recharge'
          : dotState;

      var displayAmount = snap.status === 'loading' && !primary
        ? '\u67E5\u8BE2\u4E2D\u2026'
        : snap.status === 'error' && !primary
          ? '\u4F59\u989D\u4E0D\u53EF\u7528'
          : primary
            ? formatMoney(primary.total, primary.currency)
            : '\u6682\u65E0\u4F59\u989D';

      var petPx = SIZE_MAP[prefs.size] || SIZE_MAP.md;
      var effectiveAnim = anim !== 'idle' ? anim : (isLow ? 'low' : 'idle');

      // When the native Windows desktop floating window is already active,
      // skip rendering a duplicate Naidan inside the DSH window.
      if (snap.desktopFloat && snap.desktopFloat.active) {
        return null;
      }

      // Collapsed corner pill
      if (prefs.collapsed) {
        return h('div', {
          className: 'ndb-root',
          'data-theme': dark ? 'dark' : 'light',
          style: { right: prefs.right + 'px', bottom: prefs.bottom + 'px' },
        },
        h('button', {
          type: 'button',
          className: 'ndb-pill',
          title: '\u53EC\u5524\u5976\u86CB\u684C\u5BA0',
          onClick: function () { updatePrefs({ collapsed: false }); },
        },
        h('img', { src: NAIDAN_IMG, alt: '\u5976\u86CB' }),
        h('span', { className: 'ndb-dot', 'data-state': dotState }),
        h('span', null, displayAmount)));
      }

      var cur = primary ? primary.currency : 'CNY';

      return h('div', {
        className: 'ndb-root',
        'data-theme': dark ? 'dark' : 'light',
        style: { right: prefs.right + 'px', bottom: prefs.bottom + 'px' },
      },
      h('div', { className: 'ndb-stage' },
        // Balance speech bubble
        prefs.showBubble && h('div', { className: 'ndb-bubble-wrap' },
          h('div', {
            className: 'ndb-bubble',
            'data-state': bubbleState,
            role: 'button',
            tabIndex: 0,
            'aria-expanded': expanded,
            onClick: function () { setExpanded(function (v) { return !v; }); },
            onKeyDown: function (e) {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setExpanded(function (v) { return !v; });
              }
            },
          },
          h('div', { className: 'ndb-b-head' },
            h('div', { className: 'ndb-b-left' },
              h('span', { className: 'ndb-dot', 'data-state': dotState }),
              h('span', { className: 'ndb-amount' }, displayAmount)),
            h('span', { className: 'ndb-tag' }, expanded ? '\u6536\u8D77' : 'DS \u4F59\u989D')),
          h('div', { className: 'ndb-mood' }, mood),

          expanded && h('div', {
            className: 'ndb-details',
            onClick: function (e) { e.stopPropagation(); },
          },
            snap.status === 'error' && snap.error && h('div', { className: 'ndb-err-box' }, snap.error),
            primary && h(React.Fragment, null,
              h('div', { className: 'ndb-row' },
                h('span', { className: 'ndb-row-k' }, '\u5145\u503C\u4F59\u989D'),
                h('span', { className: 'ndb-row-v' }, formatMoney(primary.toppedUp, cur))),
              h('div', { className: 'ndb-row' },
                h('span', { className: 'ndb-row-k' }, '\u8D60\u9001\u4F59\u989D'),
                h('span', { className: 'ndb-row-v' }, formatMoney(primary.granted, cur))),
              h('div', { className: 'ndb-row' },
                h('span', { className: 'ndb-row-k' }, '\u672C\u6B21\u5DF2\u82B1'),
                h('span', { className: 'ndb-row-v' }, formatMoney(snap.sessionSpent || 0, cur)))),
            snap.fetchedAt > 0 && h('div', { className: 'ndb-row' },
              h('span', { className: 'ndb-row-k' }, '\u66F4\u65B0\u4E8E'),
              h('span', { className: 'ndb-row-v' }, new Date(snap.fetchedAt).toLocaleTimeString())),

            h('div', { className: 'ndb-actions' },
              h('button', {
                type: 'button',
                className: 'ndb-btn ndb-btn-primary',
                onClick: function () { fetchBalance(true); },
              }, '\u5237\u65B0'),
              h('a', {
                className: 'ndb-btn',
                href: TOPUP_URL,
                target: '_blank',
                rel: 'noopener noreferrer',
              }, '\u53BB\u5145\u503C'),
              h('button', {
                type: 'button',
                className: 'ndb-btn',
                onClick: function () { setShowSettings(function (v) { return !v; }); },
              }, '\u8BBE\u7F6E')),

            showSettings && h('div', { className: 'ndb-settings' },
              h('div', { className: 'ndb-row' },
                h('span', { className: 'ndb-row-k' }, '\u5976\u86CB\u5927\u5C0F'),
                h('div', { className: 'ndb-seg' },
                  [['sm', '\u5C0F'], ['md', '\u4E2D'], ['lg', '\u5927']].map(function (item) {
                    return h('button', {
                      key: item[0],
                      type: 'button',
                      'data-active': String(prefs.size === item[0]),
                      onClick: function () { updatePrefs({ size: item[0] }); },
                    }, item[1]);
                  }))),
              h('div', { className: 'ndb-row' },
                h('span', { className: 'ndb-row-k' }, '\u4F4E\u4F59\u989D\u63D0\u9192'),
                h('div', { className: 'ndb-seg' },
                  [2, 5, 10, 20].map(function (v) {
                    return h('button', {
                      key: v,
                      type: 'button',
                      'data-active': String(prefs.lowThreshold === v),
                      onClick: function () { updatePrefs({ lowThreshold: v }); },
                    }, '\u00A5' + v);
                  }))),
              h('div', { className: 'ndb-actions' },
                h('button', {
                  type: 'button',
                  className: 'ndb-btn',
                  onClick: function () { updatePrefs({ sound: !prefs.sound }); },
                }, prefs.sound ? '\u97F3\u6548\uFF1A\u5F00' : '\u97F3\u6548\uFF1A\u5173'),
                h('button', {
                  type: 'button',
                  className: 'ndb-btn',
                  onClick: function () { updatePrefs({ right: 28, bottom: 24 }); },
                }, '\u91CD\u7F6E\u4F4D\u7F6E')),
              snap.desktopFloat && snap.desktopFloat.supported && h('div', { className: 'ndb-actions' },
                h('button', {
                  type: 'button',
                  className: 'ndb-btn ndb-btn-primary',
                  onClick: function () {
                    fetch(DESKTOP_API_URL, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ enabled: true }),
                    }).then(function () { fetchBalance(false); }).catch(function () {});
                  },
                }, '\u5207\u56DE\u684C\u9762\u5E38\u9A7B\u60AC\u6D6E')))))),

        // Pure round Naidan pet body
        h('div', {
          className: 'ndb-pet-box',
          'data-dragging': String(dragging),
          style: { width: petPx + 'px', height: petPx + 'px' },
          onPointerDown: onPetPointerDown,
          onPointerMove: onPetPointerMove,
          onPointerUp: onPetPointerUp,
          onPointerCancel: onPetPointerUp,
          title: '\u62D6\u62FD\u79FB\u52A8 \u00B7 \u70B9\u51FB\u5237\u65B0\u4F59\u989D',
        },
          floats.map(function (f) {
            return h('span', { key: f.id, className: 'ndb-float', 'data-kind': f.kind }, f.text);
          }),
          h('div', { className: 'ndb-shadow' }),
          h('div', {
            className: 'ndb-pet-wrap',
            'data-anim': dragging ? 'none' : effectiveAnim,
            style: {
              width: petPx + 'px',
              height: petPx + 'px',
              transform: dragging ? 'rotate(' + tilt.toFixed(1) + 'deg) scale(1.04, 0.96)' : undefined,
            },
          },
            h('img', {
              className: 'ndb-pet-img',
              src: NAIDAN_IMG,
              alt: '\u5976\u86CB\u684C\u5BA0',
              draggable: false,
            }),
            h('div', { className: 'ndb-blush', 'data-show': String(blush) }, h('span'), h('span')),
            (isLow || anim === 'hurt') && h(SweatIcon),
            anim === 'recharge' && h(SparklesIcon))),

        // Hover quick dock
        h('div', { className: 'ndb-dock', role: 'toolbar', 'aria-label': '\u5976\u86CB\u5FEB\u6377\u680F' },
          h('button', {
            type: 'button',
            onClick: function () { fetchBalance(true); },
          }, '\u5237\u65B0'),
          h('button', {
            type: 'button',
            onClick: function () { updatePrefs({ showBubble: !prefs.showBubble }); },
          }, prefs.showBubble ? '\u9690\u6C14\u6CE1' : '\u663E\u6C14\u6CE1'),
          h('button', {
            type: 'button',
            onClick: function () { updatePrefs({ collapsed: true }); },
          }, '\u6536\u8D77'))));
    }

    function apply(ctx) {
      ensureStyles();
      ctx.slots.inject('shell.overlay', function () {
        return ctx.slots.register({
          name: 'shell.overlay',
          id: 'naidan-balance-pet',
          order: 52,
        }, NaidanBalanceOverlay);
      });
    }

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  },
});
