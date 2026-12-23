// 患者さんとスタッフが使う画面の受け入れテスト。実行: npm test
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { open, close, values, ROOT } = require('./helper');

after(close);
const FAIL = { status: 500 };
const CLOSED = ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04'];
const visible = (page, sel) => page.locator(sel).waitFor({ state: 'visible' });

// ===== 初診予約 =====
async function shoshinToStep3(page) {
  await page.check('#agree');
  await page.click('#next1');
  await page.fill('#name', '新居浜 花子');
  await page.fill('#kana', 'にいはま がこ');
  await page.selectOption('#by', '1990'); await page.selectOption('#bm', '2'); await page.selectOption('#bd', '3');
  await page.fill('#phone', '090-1234-5678');
  await page.click('#next2');
}
async function shoshinFill(page) {
  await shoshinToStep3(page);
  await page.selectOption('#d1', '2026-12-24');
  await page.selectOption('#t1', '9:00～9:30');
  await page.check('#concerns input >> nth=0');
}

test('初診: 同意しないと進めず、最後まで入れると正しい内容がMakeとトークに届く', async () => {
  const { page, sent } = await open('shoshin.html');
  assert.equal(await page.isDisabled('#next1'), true);
  await shoshinFill(page);
  await page.click('#submit');
  await visible(page, '#done');
  assert.equal(sent.length, 1);
  const { policy_agreed_at, ...d } = sent[0];
  assert.ok(policy_agreed_at);
  assert.deepEqual(d, {
    line_user_id: 'U-test', line_display_name: 'テスト表示名', patient_name: '新居浜 花子', patient_kana: 'にいはま がこ',
    patient_kana_hankaku: 'ﾆｲﾊﾏｶﾞｺ', birthday: '1990-02-03', phone: '09012345678', policy_version: '2026-10-16', remind: true,
    stage: 'pending', wish1: '2026-12-24 9:00～9:30', wish2: '', wish3: '', concern: '痛み・しみる', note: '',
  });
  const talk = await page.evaluate(() => window.__talk);
  assert.equal(talk.length, 1);
  assert.match(talk[0].text, /第1希望：12月24日\(木\) 9:00～9:30/);
  assert.equal(await page.isVisible('#talkBox'), false);
});

test('初診: 送信に失敗したら完了画面を出さず、もう一度押せる', async () => {
  const { page } = await open('shoshin.html', { reply: FAIL });
  await shoshinFill(page);
  await page.click('#submit');
  await page.getByText('送信できませんでした').waitFor();
  assert.equal(await page.isVisible('#done'), false);
  assert.equal(await page.isEnabled('#submit'), true);
});

test('初診: 友だち追加していない人は申し込みに進めない', async () => {
  const { page } = await open('shoshin.html', { friend: false });
  await visible(page, '#gate');
  assert.equal(await page.isVisible('#step1'), false);
});

test('初診: トークに送れなかった人には「まだ完了していません」と出す', async () => {
  const { page } = await open('shoshin.html', { inClient: false });
  await shoshinFill(page);
  await page.click('#submit');
  await visible(page, '#talkBox');
  assert.match(await page.textContent('#talkBox'), /まだ受付は完了していません/);
});

test('初診: 休診日と休診の時刻は選べず、診療する水曜は選べる', async () => {
  const { page } = await open('shoshin.html');
  await page.locator('#d1 option[value="2027-01-13"]').waitFor({ state: 'attached' });
  const days = await values(page, '#d1');
  assert.deepEqual(days.filter((d) => CLOSED.includes(d)), []);
  await shoshinToStep3(page);
  await page.selectOption('#d1', '2026-12-29'); // 13:30 から休診
  assert.equal((await values(page, '#t1')).filter((t) => parseInt(t, 10) >= 13).length, 0);
});

// ===== 再診予約 =====
async function saishinFill(page, kind, wishes) {
  await page.getByRole('button', { name: kind }).click();
  await page.fill('#name', '山田 太郎');
  await page.selectOption('#by', '1980'); await page.selectOption('#bm', '4'); await page.selectOption('#bd', '5');
  for (const [i, [d, h]] of wishes.entries()) {
    await page.selectOption('#d' + (i + 1), d);
    await page.selectOption('#h' + (i + 1), h);
  }
}

test('再診: 確認画面を通して、正しい内容がMakeに届く', async () => {
  const { page, sent } = await open('saishin-yoyaku.html');
  await saishinFill(page, '治療の続き', [['2027-01-13', 'am']]);
  await page.fill('#no', '１２３４');
  await page.click('#next');
  await visible(page, '#confirm');
  assert.equal(sent.length, 0); // 確認画面ではまだ送らない
  await page.click('#send');
  await visible(page, '#done');
  assert.deepEqual(sent, [{
    line_user_id: 'U-test', line_display_name: 'テスト表示名', patient_name: '山田 太郎', birthday: '1980-04-05', patient_no: '1234',
    kind: 'treat', cur_date: '', wish1: '2027-01-13 午前', wish2: '', wish3: '', doctor: '', note: '',
  }]);
});

test('再診: Makeが受け付けなかったら完了画面を出さない', async () => {
  const { page } = await open('saishin-yoyaku.html', { reply: { status: 200, json: { ok: false } } });
  await saishinFill(page, '治療の続き', [['2027-01-13', 'am']]);
  await page.click('#next');
  await page.click('#send');
  await page.getByText('送れませんでした').waitFor();
  assert.equal(await page.isVisible('#done'), false);
});

test('再診: 1週間以内の予約の変更は電話を案内し、1週間より先は進める', async () => {
  const { page } = await open('saishin-yoyaku.html');
  await saishinFill(page, 'ご予約の変更', [['2027-01-13', 'am']]);
  await page.selectOption('#cur', '2026-12-29');
  assert.equal(await page.isVisible('#stop'), true);
  assert.equal(await page.isDisabled('#next'), true);
  await page.selectOption('#cur', '2027-01-13');
  await page.click('#next');
  await visible(page, '#confirm');
});

test('再診: 3日以内の日を選ぶと、第3希望まで必要になる', async () => {
  const { page } = await open('saishin-yoyaku.html');
  await saishinFill(page, '治療の続き', [['2026-12-24', 'am']]);
  await page.click('#next');
  assert.match(await page.textContent('#msg'), /第2希望も選んでください/);
});

for (const [name, url] of [['初診', 'shoshin.html'], ['再診', 'saishin-yoyaku.html']]) {
  test(name + ': aki.json が読めなくても、年末年始は選べない', async () => {
    const { page } = await open(url, { aki: null });
    await page.locator('#d1 option[value="2026-12-24"]').waitFor({ state: 'attached' });
    assert.deepEqual((await values(page, '#d1')).filter((d) => CLOSED.includes(d)), []);
  });
}

// ===== 希望の曜日・キャンセル待ち =====
test('希望の曜日: ○と✕が正しく届き、時刻が逆なら送らない', async () => {
  const { page, sent } = await open('yoyaku-kibou.html');
  await page.fill('#name', '山田 太郎');
  await page.getByLabel('月曜午前').click();
  await page.getByLabel('火曜午後').click(); await page.getByLabel('火曜午後').click();
  await page.selectOption('#from', '16:00'); await page.selectOption('#to', '10:00');
  await page.click('#send');
  assert.match(await page.textContent('#msg'), /ご確認ください/);
  assert.equal(sent.length, 0);
  await page.selectOption('#to', '17:00');
  await page.click('#send');
  await visible(page, '#done');
  assert.deepEqual(sent, [{ line_user_id: 'U-test', line_display_name: 'テスト表示名', patient_name: '山田 太郎', flex: '', good: '1a', bad: '2p', from_time: '16:00', to_time: '17:00', note: '' }]);
});

test('キャンセル待ち: LINE経由のURLでも開き、期限つきで届く', async () => {
  const { page, sent } = await open('yoyaku-kibou.html?liff.state=%3Fwait%3D1');
  await page.fill('#wname', '山田 太郎');
  await page.getByRole('button', { name: '治療の続き' }).click();
  await page.getByRole('button', { name: '早めたい' }).click();
  await page.click('#wany');
  await page.click('#wsend');
  await visible(page, '#done');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].flex, 'wait');
  assert.equal(sent[0].bad, '2027-01-23');
  assert.equal(sent[0].note, '治療の続き|早めたい|');
});

for (const [name, url, extra, key] of [
  ['リマインド登録', 'index.html', ['#phone', '09012345678'], 'phone'],
  ['キャンセル待ち登録(旧)', 'waitlist.html', ['#desired_date', '2027-01-13'], 'desired_date'],
]) {
  test(name + ': 内容が届き、失敗したら入力を残す', async () => {
    let n = 0;
    const { page, sent } = await open(url, { reply: () => (n++ ? { status: 200 } : FAIL) });
    await page.fill('#patient_name', '山田 太郎');
    await page.fill(...extra);
    await page.click('#submitBtn');
    await page.getByText('エラーが発生しました').waitFor();
    assert.equal(await page.inputValue('#patient_name'), '山田 太郎');
    await page.click('#submitBtn');
    await page.getByText('登録が完了しました').waitFor();
    assert.equal(sent[1].line_user_id, 'U-test');
    assert.equal(sent[1].patient_name, '山田 太郎');
    assert.equal(sent[1][key], extra[1]);
  });
}

// ===== スタッフ用 =====
test('空き通知: 確認で「いいえ」なら送らず、合言葉が違えば知らせる', async () => {
  const fill = async (page) => {
    await page.fill('#open_date', '2027-01-13'); await page.fill('#open_time', '10:00'); await page.fill('#passcode', 'dummy');
    await page.click('#submitBtn');
  };
  const no = await open('staff-notify.html', { confirm: false });
  await fill(no.page);
  assert.equal(no.sent.length, 0);
  const ng = await open('staff-notify.html', { reply: { status: 403 } });
  await fill(ng.page);
  await ng.page.getByText('合言葉が違います').waitFor();
  assert.deepEqual(ng.sent, [{ open_date: '2027-01-13', open_time: '10:00', passcode: 'dummy' }]);
});

test('スタッフからのLINE: 鍵のないリンクでは送れず、正しいリンクなら本人宛てに届く', async () => {
  const bad = await open('staff-line.html#u=U1');
  assert.equal(await bad.page.isDisabled('#send'), true);
  const { page, sent } = await open('staff-line.html#u=U1&k=dummy&n=' + encodeURIComponent('山田'));
  await page.fill('#text', 'テスト');
  await page.click('#send');
  await page.getByText('送りました').waitFor();
  assert.deepEqual(sent, [{ to: 'U1', k: 'dummy', name: '山田', text: 'テスト' }]);
});

// ===== 矯正の記録 =====
const patients = (settings = []) => ({ patients: [{ patient_name: '山田 花' }], settings, today_totals: [{ patient_name: '山田 花', date: '2026-12-23', total_minutes: 60, turns: 0 }] });
const recordApi = (settings, record) => (b) => (b.kind ? record : { status: 200, json: patients(settings) });

test('装着時間: 日をまたぐ時間を足した合計が届く', async () => {
  const { page, sent } = await open('appliance.html', { reply: recordApi([], { status: 200 }) });
  await page.click('#addBtn'); // 21:00〜07:00 の10時間 + 記録済みの1時間
  await page.getByText('11時間0分').waitFor();
  assert.deepEqual(sent.at(-1), { line_user_id: 'U-test', patient_name: '山田 花', date: '2026-12-23', total_minutes: 660, kind: 'time' });
});

test('ネジの回数: 予定の回数に達したら、それ以上は回せない', async () => {
  const { page, sent } = await open('appliance.html', { reply: recordApi([{ patient_name: '山田 花', mode: 'turns', turns_per_day: 1, turns_total: 1 }], { status: 200 }) });
  await page.click('#plusBtn');
  await page.getByText('予定の回数に達しました').waitFor();
  assert.equal(await page.isDisabled('#plusBtn'), true);
  assert.equal(sent.at(-1).turns, 1);
});

test('矯正の記録: 保存に失敗したら画面で知らせる', { todo: '今は失敗しても何も表示されない' }, async () => {
  const { page } = await open('appliance.html', { reply: recordApi([], FAIL) });
  await page.click('#addBtn');
  await page.getByText(/失敗|できませんでした/).waitFor({ timeout: 1500 });
});

// ===== 自動更新される空き情報 =====
test('aki.json: 画面が読める形になっている', () => {
  const a = JSON.parse(fs.readFileSync(path.join(ROOT, 'aki.json'), 'utf8'));
  assert.ok(!Number.isNaN(Date.parse(a.as_of)));
  assert.ok(Object.keys(a.cal).length > 0);
  for (const [d, c] of Object.entries(a.cal)) {
    assert.match(d, /^\d{4}-\d{2}-\d{2}$/);
    if (c === null) continue;
    assert.match(c.end, /^\d{2}:\d{2}$/);
    for (const [s, e] of c.off) assert.ok(s < e, d);
  }
});
