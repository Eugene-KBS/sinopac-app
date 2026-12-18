import { b64u, parseSetup, decryptEnvelope } from './crypto.js';

const VERSION = '1.1.0';
const LS = { setup: 'sp.setup', token: 'sp.token', env: 'sp.env', dev: 'sp.dev', vapid: 'sp.vapid', pend: 'sp.pend' };
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } },
  del: (k) => { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } },
};
const LOCAL = new URLSearchParams(location.search).get('local') === '1';
const root = document.getElementById('app');
const S = { data: null, demo: false, seg: 0, open: {}, err: '', busy: false, fetched: '' };

/* ---------- tiny DOM helper: text only, never innerHTML ---------- */
function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
}
const fmt = (n) => (n < 0 ? '-' : '') + Math.abs(n).toLocaleString('en-US');
const md = (d) => (d || '').slice(5).replace('-', '/');
const ymd = (d) => (d || '').replace(/-/g, '/');
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const srcLbl = (a) => (a.balanceAsOf ? `${md(a.balanceAsOf)} ${a.balanceSrc === 'manual' ? '手動' : '銀行'}` : '');
/* 手動餘額 (1.1.0): sent but not yet in the data — kept on this device until a snapshot newer than the send arrives */
function pend() { try { return JSON.parse(store.get(LS.pend) || '{}') || {}; } catch (e) { return {}; } }
function prunePend() {
  const p = pend(), gen = Date.parse(S.data?.generated_at || '') || 0;
  for (const k of Object.keys(p)) if (!(p[k] && p[k].ts > gen)) delete p[k];
  store.set(LS.pend, JSON.stringify(p));
  return p;
}
const daysTo = (iso) => { const t = new Date(); t.setHours(0, 0, 0, 0); return Math.round((new Date(iso + 'T00:00:00') - t) / 864e5); };
const svgGear = () => {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg'); s.setAttribute('viewBox', '0 0 24 24');
  for (const d of ['M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z', 'M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z']) {
    const p = document.createElementNS(ns, 'path'); p.setAttribute('d', d); s.append(p);
  }
  return s;
};

/* ---------- data ---------- */
class AppError extends Error { constructor(kind, msg) { super(msg); this.kind = kind; } }
function keys() {
  const s = store.get(LS.setup), t = store.get(LS.token);
  if (!s || !t) return null;
  try { return { setup: parseSetup(s), token: t.trim() }; } catch (e) { return null; }
}
async function openEnv(text, setup) {
  let env;
  try { env = JSON.parse(text); } catch (e) { throw new AppError('format', '資料檔格式不對。'); }
  try { return await decryptEnvelope(env, setup); }
  catch (e) { throw new AppError('key', '解密失敗：設定碼解不開這份資料（可能已換新金鑰），請到設定登出後重新貼上設定碼。'); }
}
async function fetchEnvText(k) {
  let res;
  try {
    res = await fetch(`https://api.github.com/repos/${k.setup.r}/contents/app/data.enc.json`, {
      headers: { Accept: 'application/vnd.github.raw+json', Authorization: 'Bearer ' + k.token }, cache: 'no-store' });
  } catch (e) { throw new AppError('offline', '連不上網路，顯示的是上次的資料。'); }
  if (res.status === 401) throw new AppError('auth', 'GitHub 金鑰無效或已過期（401），請到設定登出後重新輸入金鑰。');
  if (res.status === 404) throw new AppError('auth', '找不到資料檔（404）：金鑰沒有資料 repo 的 Contents 讀取權限，或資料還沒發布。');
  if (res.status === 403 || res.status === 429) throw new AppError('limit', 'GitHub 暫時拒絕讀取（403，次數上限或權限不足），稍後再試。');
  if (!res.ok) throw new AppError('http', `GitHub 回應 ${res.status}，稍後再試。`);
  return res.text();
}
async function loadLocal() {
  const [e, s] = await Promise.all([fetch('./_local/data.enc.json', { cache: 'no-store' }).then((r) => r.text()), fetch('./_local/setup.txt', { cache: 'no-store' }).then((r) => r.text())]);
  return openEnv(e, parseSetup(s));
}
async function refresh(showBusy) {
  if (S.demo) return;
  const k = keys();
  if (!k) return showSetup();
  S.busy = true; if (showBusy) render();
  try {
    const text = await fetchEnvText(k);
    S.data = await openEnv(text, k.setup);
    store.set(LS.env, text);
    S.err = ''; S.fetched = new Date().toISOString();
    setBadge(S.data.badge);
  } catch (e) {
    S.err = e.message || '更新失敗';
    if (e.kind === 'key') S.data = null;
  }
  S.busy = false;
  S.data ? render() : showSetup(S.err);
}
function setBadge(n) {
  try {
    if (!('setAppBadge' in navigator)) return;
    if (n > 0) navigator.setAppBadge(n).catch(() => {}); else navigator.clearAppBadge().catch(() => {});
  } catch (e) { /* unsupported */ }
}

/* ---------- views ---------- */
function status(st) {
  const p = st.paid || {}, n = daysTo(st.dueDate);
  if (p.status === '待入帳') return ['ok', `已繳 ${md(p.date)}・待入帳`];
  if (p.status === '已入帳' || p.amount >= st.totalDue) return ['ok', '已繳清'];
  if (p.amount > 0) return [n < 0 ? 'bad' : 'warn', `已繳 ${fmt(p.amount)}・尚欠 ${fmt(st.totalDue - p.amount)}`];
  return n < 0 ? ['bad', '逾期未繳'] : ['bad', '未繳'];
}
const row = (l, v, bold) => el('div', { class: 'row' }, el('span', { class: 'lbl' }, l), el('span', { class: 'num' }, v, bold ? el('b', {}, bold) : null));
const tx = (d, m, sub, a) => el('div', { class: 'tx' }, el('span', { class: 'd', text: md(d) }), el('span', { class: 'm' }, m, sub ? el('small', { text: sub }) : null), el('span', { class: 'num', text: a }));

function acct(a, i, data, P) {
  const list = data.deposits_tx.filter((t) => t.acctLast4 === a.last4).slice().reverse().slice(0, 6);
  const cur = a.currency === 'USD' ? 'USD ' : '';
  const twd = a.currency === 'TWD', p = twd ? (P || {})[a.last4] : null;
  const det = el('div', { class: 'det' },
    list.length ? [el('h4', { text: '近期交易' }), list.map((t) => el('div', { class: 'r' }, el('span', { text: `${md(t.date)} ${t.desc}` }), el('span', { class: 'num ' + (t.amount > 0 ? 'pos' : 'neg'), text: (t.amount > 0 ? '+' : '') + fmt(t.amount) })))]
      : el('div', { class: 'lbl', text: '近期無交易' }),
    twd ? el('button', { class: 'btn alt sm', text: p ? '重新填寫目前餘額' : '更新目前餘額', onclick: (e) => { e.stopPropagation(); openBalance(a); } }) : null,
    a.monthEnd && a.monthEnd.length ? [el('h4', { text: '月底餘額' }), a.monthEnd.map((m) => el('div', { class: 'r' }, el('span', { text: m.month.replace('-', '/') + (m.note ? `（${m.note}）` : '') }), el('span', { class: 'num', text: fmt(m.balance) })))] : null);
  const box = el('div', { class: 'acct' + (i === 0 ? ' first' : '') + (S.open[i] ? ' open' : '') },
    el('div', { class: 'top' }, el('span', {}, a.name, el('br'), el('small', { text: '••••' + a.last4 + (p ? `・待更新：${md(p.as_of)} 手動` : twd && srcLbl(a) ? `・${srcLbl(a)}` : '') })),
      el('span', { class: 'num' + (p ? ' pend' : ''), text: cur + fmt(p ? p.balance : a.balance) })), det);
  box.addEventListener('click', () => { box.classList.toggle('open'); S.open[i] = box.classList.contains('open'); });
  return box;
}

function render() {
  const D = S.data, c = D.card, st = c.statements[0];
  const [cls, txt] = status(st), n = daysTo(st.dueDate);
  const cd = cls === 'ok' ? '' : (n < 0 ? `已逾期 ${-n} 天` : n === 0 ? '今天截止' : `還有 ${n} 天`);
  const pct = Math.max(0, Math.min(100, (c.limit - c.available) / c.limit * 100));
  const bar = el('i'); bar.style.width = pct + '%';
  const P = prunePend();
  const tw = D.accounts.filter((a) => a.currency === 'TWD');
  const tot = tw.reduce((s, a) => s + (P[a.last4] ? P[a.last4].balance : a.balance), 0);
  const hand = tw.some((a) => P[a.last4] || a.balanceSrc === 'manual');
  const segs = ['未出帳', ...c.statements.map((s) => s.period.replace('-', '/'))];
  let list, sumLbl;
  if (S.seg === 0) { list = c.recentSpends.map((x) => ({ d: x.date, m: x.desc, a: x.amount, s: x.time || '' })); sumLbl = '未出帳合計'; }
  else { const s = c.statements[S.seg - 1]; list = s.items.map((x) => ({ d: x.txDate, m: x.desc, a: x.amount, s: x.note || '' })); sumLbl = `${s.period.replace('-', '/')} 帳單新增`; }
  const sum = list.reduce((s, x) => s + x.a, 0), sel = c.statements[S.seg - 1], b = st.breakdown;
  const gen = (D.generated_at || D.updatedAt || '').slice(0, 16).replace('T', ' ');
  root.replaceChildren(...[
    el('div', { class: 'head' }, el('div', {}, el('h1', { text: '永豐帳務' }), el('div', { class: 'sub', text: `資料更新：${gen}${S.busy ? '（更新中…）' : ''}` })),
      el('button', { class: 'gear', 'aria-label': '設定', onclick: openSettings }, svgGear())),
    S.demo ? el('div', { class: 'banner', text: '示範資料（虛構），不是真實帳務。' }) : null,
    S.err ? el('div', { class: 'banner err', text: S.err }) : null,
    el('h2', { class: 'first', text: '本期信用卡' }),
    el('div', { class: 'card' },
      el('div', { class: 'lbl', text: `${st.period.replace('-', '/')} 本期應繳（${c.name} ••••${c.last4}）` }),
      el('div', { class: 'big', text: fmt(st.totalDue) }),
      el('div', {}, el('span', { class: 'pill ' + cls, text: txt })),
      el('div', { class: 'mt' },
        row('繳款截止日', ymd(st.dueDate) + (cd ? '　' : ''), cd),
        row('最低應繳', fmt(st.minDue)), row('結帳日', ymd(st.closingDate)), row('循環利率', c.revolvingRate.toFixed(2) + '%')),
      el('div', { class: 'lbl mt', text: `信用額度 ${fmt(c.limit)}・可用 ${fmt(c.available)}` }),
      el('div', { class: 'bar' }, bar),
      el('div', { class: 'note', text: `本期應繳組成：上期未繳 ${fmt(b.carriedOver)} + 新增消費 ${fmt(b.newCharges)} + 循環利息 ${fmt(b.revolvingInterest)}${b.penalty ? ` + 違約金 ${fmt(b.penalty)}` : ''}` })),
    el('h2', { text: '存款' }),
    el('div', { class: 'card' }, el('div', { class: 'lbl', text: hand ? '台幣存款合計（含手動填寫）' : '台幣存款合計' }), el('div', { class: 'big', text: fmt(tot) }),
      D.accounts.map((a, i) => acct(a, i, D, P)),
      el('div', { class: 'note', text: '每個帳戶旁邊標的是那個數字的日期：「銀行」來自對帳單或通知，「手動」是你填的；以日期較新的為準。點帳戶可以更新目前餘額。' })),
    el('h2', { text: '刷卡紀錄' }),
    el('div', { class: 'card' },
      el('div', { class: 'seg' }, segs.map((s, i) => el('button', { class: i === S.seg ? 'on' : '', onclick: () => { S.seg = i; render(); } }, s))),
      list.length ? list.map((x) => tx(x.d, x.m, x.s, fmt(x.a))) : el('div', { class: 'empty', text: '無紀錄' }),
      el('div', { class: 'total' }, el('span', { text: sumLbl }), el('span', { text: fmt(sum) })),
      sel ? el('div', { class: 'note', text: `帳單總額 ${fmt(sel.totalDue)}・結帳 ${md(sel.closingDate)}・截止 ${md(sel.dueDate)}` }) : null),
    el('h2', { text: '繳款紀錄' }),
    el('div', { class: 'card' }, c.payments.length ? c.payments.map((p) => tx(p.date, el('small', { class: 'm0', text: p.source }), '', fmt(p.amount))) : el('div', { class: 'empty', text: '無紀錄' })),
    el('h2', { text: '通知' }),
    el('div', { class: 'card' }, D.notices.length ? D.notices.map((x) => el('div', { class: 'n' }, el('b', { text: `${md(x.date)}　${x.title}` }), el('span', { text: x.summary }))) : el('div', { class: 'empty', text: '無通知' })),
    el('footer', {}, '若出帳／扣款日遇假日，順延至次一營業日；繳款約 1–3 個營業日入帳')].filter(Boolean));
}

function showSetup(err) {
  S.data = null;
  const code = el('textarea', { placeholder: 'SP1.…', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': '設定碼' });
  const tok = el('input', { type: 'password', placeholder: 'github_pat_…', autocomplete: 'off', autocapitalize: 'off', 'aria-label': 'GitHub 金鑰' });
  const msg = el('div', { class: 'banner err', hidden: !err, text: err || '' });
  msg.hidden = !err;
  const go = async () => {
    msg.hidden = true;
    try {
      const setup = parseSetup(code.value);
      const t = tok.value.trim();
      if (!t) throw new Error('請貼上 GitHub 金鑰。');
      store.set(LS.setup, code.value.replace(/\s+/g, '')); store.set(LS.token, t); store.del(LS.env);
      S.err = ''; S.data = null;
      root.replaceChildren(el('div', { class: 'empty', text: '讀取中…' }));
      const text = await fetchEnvText({ setup, token: t });
      S.data = await openEnv(text, setup);
      store.set(LS.env, text); setBadge(S.data.badge); render();
    } catch (e) {
      if (!(e instanceof AppError) || e.kind === 'auth' || e.kind === 'key') { store.del(LS.setup); store.del(LS.token); }
      showSetup(e.message);
    }
  };
  root.replaceChildren(
    el('div', { class: 'head' }, el('div', {}, el('h1', { text: '永豐帳務' }), el('div', { class: 'sub', text: '第一次使用，請輸入兩樣東西' }))),
    el('div', { class: 'card mt' },
      el('label', { class: 'f', text: '設定碼（SP1.…）' }), code,
      el('label', { class: 'f', text: 'GitHub 金鑰（fine-grained token）' }), tok,
      msg,
      el('button', { class: 'btn', onclick: go, text: '開始' }),
      el('button', { class: 'btn alt', onclick: loadDemo, text: '看示範' })),
    el('div', { class: 'note', text: '設定碼與金鑰只存在這支裝置，資料在瀏覽器內解密。示範使用虛構資料。' }));
}
async function loadDemo() {
  try { S.data = await (await fetch('demo-data.json')).json(); S.demo = true; S.err = ''; render(); }
  catch (e) { showSetup('讀不到示範資料。'); }
}

/* ---------- 手動餘額 sheet (1.1.0) ---------- */
const BAL_MAX = 2000000000, BAL_DAYS = 60;
function openBalance(a) {
  const msg = el('div', { class: 'msg', hidden: true });
  const say = (t) => { msg.textContent = t; msg.hidden = !t; };
  const min = new Date(Date.now() - BAL_DAYS * 864e5);
  const minIso = `${min.getFullYear()}-${String(min.getMonth() + 1).padStart(2, '0')}-${String(min.getDate()).padStart(2, '0')}`;
  const val = el('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', placeholder: '照永豐 App 上的數字填，整數', 'aria-label': '目前餘額（元）' });
  const day = el('input', { type: 'date', value: todayIso(), min: minIso, max: todayIso(), 'aria-label': '餘額日期' });
  const close = () => shade.remove();
  const send = el('button', { class: 'btn', text: '送出' });
  send.onclick = async () => {
    const t = String(val.value || '').normalize('NFKC').replace(/[,\s]/g, '');
    if (!t) return say('請填入目前餘額（元）。');
    if (!/^\d{1,10}$/.test(t) || +t > BAL_MAX) return say('餘額請填 0 到 20 億之間的整數，不要有小數、單位或文字。');
    const d = day.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d > todayIso() || d < minIso) return say(`日期要在今天或 ${BAL_DAYS} 天內。`);
    if (S.demo) return say('示範模式不會送出。');
    send.disabled = true; say('送出中…');
    try {
      await postIssue('sp-bal', { last4: a.last4, balance: +t, as_of: d, ts: Math.floor(Date.now() / 1000), dev: devId() });
      const p = pend(); p[a.last4] = { balance: +t, as_of: d, ts: Date.now() }; store.set(LS.pend, JSON.stringify(p));
      close(); render();
    } catch (e) { say(e.message || '送出失敗'); send.disabled = false; }
  };
  const shade = el('div', { class: 'shade', onclick: (e) => { if (e.target === shade) close(); } },
    el('div', { class: 'sheet', role: 'dialog', 'aria-label': '更新目前餘額' },
      el('h3', { text: '更新目前餘額' }),
      el('div', { class: 'note', text: `${a.name} ••••${a.last4}　現在顯示 ${fmt(a.balance)}${srcLbl(a) ? `（${srcLbl(a)}）` : ''}` }),
      el('label', { class: 'f', text: '目前餘額（元）' }), val,
      el('label', { class: 'f', text: '餘額日期' }), day,
      send, el('button', { class: 'btn alt', text: '取消', onclick: close }), msg,
      el('div', { class: 'note', text: '明天 12:17 更新後生效。之後對帳單或通知的日期比你填的新，就改顯示銀行的數字；對帳單算出來和你填的不同，會在「通知」提醒。' })));
  document.body.append(shade);
  val.focus();
}

/* ---------- settings sheet ---------- */
let sure = 0;
async function openSettings() {
  const msg = el('div', { class: 'msg', hidden: true });
  const say = (t) => { msg.textContent = t; msg.hidden = !t; };
  const push = el('button', { class: 'btn alt', text: '開啟通知' });
  const close = () => shade.remove();
  const sup = pushSupport();
  let subscribed = false;
  if (!S.demo && sup.ok) { try { const r = await navigator.serviceWorker.getRegistration(); subscribed = !!(r && await r.pushManager.getSubscription()) && !!store.get(LS.vapid); } catch (e) { /* ignore */ } }
  push.textContent = subscribed ? '關閉通知' : '開啟通知';
  push.onclick = async () => {
    if (S.demo) return say('示範模式不會連線。');
    push.disabled = true;
    try {
      if (subscribed) { await disablePush(); subscribed = false; say('已關閉通知。'); }
      else { await enablePush(); subscribed = true; say('已開啟通知：每天更新後有事才會跳通知。'); }
      push.textContent = subscribed ? '關閉通知' : '開啟通知';
    } catch (e) { say(e.message || '操作失敗'); }
    push.disabled = false;
  };
  const out = el('button', { class: 'btn danger', text: '登出（清除本機金鑰）' });
  out.onclick = () => {
    if (S.demo) { S.demo = false; close(); return showSetup(); }
    if (Date.now() - sure < 4000) { signOut(); close(); return; }
    sure = Date.now(); say('再按一次，清除這支裝置上的設定碼、金鑰與快取資料。');
  };
  const shade = el('div', { class: 'shade', onclick: (e) => { if (e.target === shade) close(); } },
    el('div', { class: 'sheet', role: 'dialog', 'aria-label': '設定' },
      el('h3', { text: '設定' }),
      !sup.ok && !S.demo ? el('div', { class: 'msg', text: sup.why }) : null,
      push,
      el('button', { class: 'btn alt', text: '重新整理', onclick: async () => { if (S.demo) return say('示範模式不會連線。'); close(); await refresh(true); } }),
      out, msg,
      el('div', { class: 'ver', text: `永豐帳務 v${VERSION}` })));
  document.body.append(shade);
}
function signOut() {
  navigator.serviceWorker?.getRegistration().then((r) => r && r.pushManager.getSubscription()).then((s) => s && s.unsubscribe()).catch(() => {});
  for (const k of [LS.setup, LS.token, LS.env, LS.vapid]) store.del(k);
  S.data = null; S.err = ''; S.demo = false; setBadge(0); showSetup();
}

/* ---------- push ---------- */
function pushSupport() {
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return { ok: false, why: ios && !standalone ? '先把 app 加到主畫面，並從主畫面打開，才能開啟通知（iOS 16.4 以上）。' : '這個瀏覽器不支援網頁通知。' };
  }
  if (ios && !standalone) return { ok: false, why: '請從主畫面的圖示打開 app 再開啟通知。' };
  return { ok: true };
}
function devId() {
  let d = store.get(LS.dev);
  if (!d) { const a = new Uint8Array(9); crypto.getRandomValues(a); d = Array.from(a, (x) => x.toString(16).padStart(2, '0')).join(''); store.set(LS.dev, d); }
  return d;
}
async function postIssue(title, body) {
  const k = keys();
  if (!k) throw new Error('還沒登入。');
  let res;
  try {
    res = await fetch(`https://api.github.com/repos/${k.setup.r}/issues`, { method: 'POST',
      headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + k.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, body: JSON.stringify(body) }) });
  } catch (e) { throw new Error('離線中，連上網路後再試。'); }
  if (res.status === 201) return;
  if ([401, 403, 404].includes(res.status)) throw new Error('GitHub 金鑰沒有 Issues 寫入權限：到金鑰設定加開「Issues：Read and write」後再試。');
  throw new Error(`送出失敗（GitHub ${res.status}），稍後再試。`);
}
async function enablePush() {
  const sup = pushSupport();
  if (!sup.ok) throw new Error(sup.why);
  const vapid = S.data?.push?.vapid_public;
  if (!vapid) throw new Error('資料裡還沒有通知金鑰，等下次更新後再試。');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('通知權限沒有開啟（可到 iPhone 設定 → 通知 → 永豐帳務 打開）。');
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub && store.get(LS.vapid) !== vapid) { try { await sub.unsubscribe(); } catch (e) { /* ignore */ } sub = null; }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(vapid) });
  const j = sub.toJSON();
  await postIssue('sp-sub', { endpoint: j.endpoint, keys: j.keys, ts: Math.floor(Date.now() / 1000), dev: devId() });
  store.set(LS.vapid, vapid);
}
async function disablePush() {
  try { const reg = await navigator.serviceWorker.getRegistration(); const sub = reg && await reg.pushManager.getSubscription(); if (sub) await sub.unsubscribe(); } catch (e) { /* ignore */ }
  store.del(LS.vapid);
  await postIssue('sp-unsub', { dev: devId() });
}

/* ---------- boot ---------- */
async function boot() {
  if (LOCAL) {
    try { S.data = await loadLocal(); setBadge(S.data.badge); render(); } catch (e) { showSetup('本機測試失敗：' + e.message); }
    return;
  }
  if ('serviceWorker' in navigator && /^https?:/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(() => {});
  const k = keys(), cached = store.get(LS.env);
  if (!k) return showSetup();
  if (cached) {
    try { S.data = await openEnv(cached, k.setup); setBadge(S.data.badge); render(); } catch (e) { store.del(LS.env); }
  }
  await refresh(!S.data);
}
boot();
