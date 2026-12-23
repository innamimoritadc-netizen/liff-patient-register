// 画面を本物のブラウザで動かすための道具。
// 外部への通信はすべて止める。LINEとMakeは偽物に差し替え、送ろうとした中身だけを sent に記録する。
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..', '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.json': 'application/json' };

// 2026-12-23(水) 10:00 に固定。12/30〜1/4 は休診、12/29 は午後休診
const NOW = '2026-12-23T10:00:00+09:00';
const day = (end, off = []) => ({ end, off });
const AKI = {
  as_of: '2026-12-23T00:00:00.000Z',
  closed: ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04'],
  cal: {
    '2026-12-24': day('18:45'), '2026-12-25': day('18:45'), '2026-12-26': day('17:00'), '2026-12-27': null,
    '2026-12-28': day('18:45'), '2026-12-29': day('18:45', [['13:30', '23:59']]),
    '2026-12-30': null, '2026-12-31': null, '2027-01-01': null, '2027-01-02': null, '2027-01-03': null, '2027-01-04': null,
    '2027-01-13': day('17:00'), // 祝日のある週に診療する水曜
  },
  days: [],
};

const fakeLiff = ({ friend, inClient }) => `
  window.__talk = [];
  window.liff = {
    init: async () => {}, isLoggedIn: () => true, login: () => {}, closeWindow: () => {},
    isInClient: () => ${inClient},
    getProfile: async () => ({ userId: 'U-test', displayName: 'テスト表示名' }),
    getFriendship: async () => ({ friendFlag: ${friend} }),
    sendMessages: async (m) => { window.__talk.push(...m); },
  };`;

let browser;
async function open(url, { aki = AKI, reply = { status: 200, json: { ok: true } }, friend = true, inClient = true, confirm = true } = {}) {
  // 差し替えを漏れた通信があっても外に出ないよう、名前解決も止める
  browser ??= await chromium.launch({ args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND'] });
  const context = await browser.newContext({ timezoneId: 'Asia/Tokyo', locale: 'ja-JP', viewport: { width: 390, height: 844 } });
  const sent = [];
  await context.route('**/*', async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    if (u.host === 'app.test') {
      if (u.pathname === '/aki.json') return aki ? route.fulfill({ json: aki }) : route.fulfill({ status: 404 });
      const file = path.join(ROOT, u.pathname);
      return fs.existsSync(file) ? route.fulfill({ contentType: TYPES[path.extname(file)], body: fs.readFileSync(file) }) : route.fulfill({ status: 404 });
    }
    if (u.host === 'static.line-scdn.net') return route.fulfill({ contentType: 'text/javascript', body: fakeLiff({ friend, inClient }) });
    if (u.host === 'hook.us2.make.com') {
      const body = req.postDataJSON();
      sent.push(body);
      const r = typeof reply === 'function' ? reply(body) : reply;
      return route.fulfill({ status: r.status, json: r.json ?? {}, headers: { 'access-control-allow-origin': '*' } });
    }
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(new Date(NOW));
  page.on('dialog', (d) => (confirm ? d.accept() : d.dismiss()));
  await page.goto('http://app.test/' + url);
  return { page, sent };
}
const close = async () => { await browser?.close(); browser = undefined; };
const values = (page, sel) => page.locator(sel + ' option').evaluateAll((o) => o.map((x) => x.value));

module.exports = { open, close, values, ROOT };
