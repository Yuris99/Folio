// Build first. Run with node --test test-application-ui.cjs and Playwright on NODE_PATH.
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { chromium } = require('playwright');

const port = 47863;
const origin = 'http://127.0.0.1:' + port;
let server, dir, browser, page;
const blocked = [];
const form = () => page.locator('.application-form');
const card = company => page.locator('.app-card').filter({ hasText: company });
const save = async () => {
  await form().getByRole('button', { name: '저장', exact: true }).click();
  await form().waitFor({ state: 'detached' });
};
async function api(route, data) {
  const response = await page.request.fetch(origin + '/api/v1/' + route, {
    method: data ? 'POST' : 'GET', data, maxRedirects: 0, failOnStatusCode: true
  });
  return (await response.json()).data;
}

before(async () => {
  assert(!fs.existsSync(path.join(__dirname, '.env')), 'Use an isolated checkout without .env');
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-ui-'));
  // A second synthetic session lets the deletion test switch accounts after opening the dialog.
  fs.writeFileSync(path.join(dir,'db.json'),JSON.stringify({
    users:{other:{id:'other',providerId:'fixture',name:'가상 사용자',email:'other@example.org',workspace:{
      profile:{projects:[]},jobs:[{id:'prior',company:'가상서점',role:'운영'}],applications:[],
      docs:[{id:'old-doc',title:'과거 지원서',jobId:'prior',content:'보존할 글'}]
    }}},
    sessions:{other:{userId:'other',expiresAt:'2099-01-01'}}
  }));
  server = spawn(process.execPath, ['server.js'], {
    cwd: __dirname, stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, FOLIO_DATA_DIR: dir, PORT: String(port), NODE_ENV: 'development',
      APP_ORIGIN: origin, FOLIO_TEST: '1', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '',
      FOLIO_ATTACHMENT_LIMIT_BYTES: '1000', FOLIO_WORKSPACE_LIMIT_BYTES: '20000000' }
  });
  const [ready] = await once(server.stdout, 'data', { signal: AbortSignal.timeout(10000) });
  assert.match(String(ready), /Folio is running/);
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.route('**/__keep__', route => route.fallback());
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    blocked.push(url.origin);
    return route.abort();
  });
  await context.routeWebSocket('**/*', socket => {
    blocked.push(new URL(socket.url()).origin);
    socket.close();
  });
  await page.request.get(origin + '/api/v1/auth/google', { maxRedirects: 0 });
  // Exercise the historical full form in the original regression matrix.
  await page.request.put(origin + '/api/v1/preferences', {
    data: { scoring: 'junior', stages: 'korean' }, failOnStatusCode: true
  });
});

after(async () => {
  await browser?.close();
  if (server && server.exitCode === null && server.signalCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  assert.deepEqual(blocked, []);
});

test('회사와 직무만 저장하면 새로고침 후에도 날짜 미정, 서류 예정, 점수 유지', async () => {
  await page.goto(origin + '/?view=applications');
  await page.getByRole('button', { name: '지원 추가', exact: true }).click();
  await form().locator('[name=company]').fill('가상열매');
  await form().locator('[name=role]').fill('편집 기획');
  const score = parseInt(await form().locator('.prio-total').textContent());
  const dates = await form().locator('input[type=hidden]').evaluateAll(inputs => inputs.map(input => input.value));
  await save();
  const saved = Number(await card('가상열매').locator('.priority-score b').innerText());
  await page.reload();
  const refreshed = Number(await card('가상열매').locator('.priority-score b').innerText());
  const { applications: [item], jobs: [job] } = await api('bootstrap');
  const [step] = item.processSteps;
  assert.deepEqual({ dates, saved, refreshed, applied: item.appliedAt, deadline: job.deadline,
    next: item.nextDate, date: step.date, tbd: step.dateTbd, status: step.status },
  { dates: ['', ''], saved: score, refreshed: score, applied: '', deadline: '',
    next: '', date: '', tbd: true, status: '예정' });
});

test('모바일 기본 순서, 키보드 펼치기, 오류 표시, 접은 값 보존', async () => {
  const record = await api('applications', { company: '가상숲', role: '기획', careerLevel: 4,
    url: 'https://example.org/job', memo: '메모', appliedAt: '2025-01-02',
    processSteps: [{ id: 's', name: '과제', dateTbd: true, date: '', status: '예정' }] });
  await page.goto(origin + '/?view=applications');
  await card('가상숲').getByLabel('지원 수정').click();
  const groups = form().locator('details');
  assert.equal(await form().locator('details:not([open])').count(), 3);
  assert.deepEqual(await form().locator('input[name],select[name]').evaluateAll(
    fields => fields.slice(0, 4).map(field => field.name)), ['company', 'role', 'status', 'deadline']);
  const summary = groups.last().locator('summary');
  await summary.press('Enter');
  const link = form().locator('[name=url]');
  await link.fill('invalid');
  await summary.press('Space');
  assert.equal(await link.isVisible(), false);
  await form().getByRole('button', { name: '저장', exact: true }).click();
  await link.waitFor();
  assert.equal(await link.evaluate(el => el === document.activeElement && el.validity.typeMismatch), true);
  await link.fill('https://example.org/job');
  await summary.click();
  await save();
  const data = await api('bootstrap');
  const saved = data.applications.find(a => a.id === record.id);
  assert.equal(data.jobs.find(j => j.id === record.jobId).url, 'https://example.org/job');
  assert.equal(saved.careerLevel, 4);
  assert.equal(saved.appliedAt, '2025-01-02');
  assert.equal(saved.processSteps[0].name, '과제');
  assert.equal(saved.memo, '메모');
});

test('불합격과 옛 탈락을 포함한 전체 건수와 실제 목록 일치', async () => {
  for (const status of ['불합격', '탈락']) await api('applications', { company: '가상' + status, role: '기획', status });
  const count = (await api('bootstrap')).applications.length;
  await page.goto(origin);
  const total = page.getByRole('button', { name: /전체 지원/ });
  const home = parseInt(await total.locator('.value').innerText());
  await total.click();
  const tab = Number(await page.getByRole('tab', { name: /전체/ }).locator('b').innerText());
  assert.deepEqual([home, tab, await page.locator('.app-card').count()], [count, count, count]);
  await page.getByRole('tab', { name: /불합격/ }).click();
  assert.equal(await page.locator('.app-card').count(), 2);
});


async function applicationFor(company) {
  const { jobs, applications } = await api('bootstrap');
  const job = jobs.find(item => item.company === company);
  return { job, item: applications.find(item => item.jobId === job.id) };
}

async function addApplication(company, role = '기획') {
  await page.goto(origin + '/?view=applications');
  await page.getByRole('button', { name: '지원 추가', exact: true }).click();
  await form().locator('[name=company]').fill(company);
  await form().locator('[name=role]').fill(role);
  await save();
}

test('1. 마감 없는 지원의 공고 편집에서 근무지만 변경해도 마감은 미정', async () => {
  const company = '가상구름';
  await addApplication(company);
  await card(company).press('Enter');
  await page.getByRole('button', { name: '공고 편집' }).click();
  const editor = page.locator('.job-overview-edit');
  const timeDisabled = await editor.getByLabel('공고 마감 일시 시', { exact: true }).isDisabled();
  await editor.locator('[name=location]').fill('대전');
  await page.getByRole('button', { name: '편집 완료' }).click();
  await editor.waitFor({ state: 'detached' });
  const { job } = await applicationFor(company);
  assert.deepEqual([job.location, job.deadline, timeDisabled], ['대전', '', true]);
});

test('2. 공고에서 마감을 지정·이동·삭제해도 지원 수정 창에서 건드리지 않은 단계 날짜는 유지', async () => {
  const company = '가상바다';
  await addApplication(company);
  const { job } = await applicationFor(company);
  const dates = ['2099-03-01T18:00', '2099-04-01', ''];
  const results = [];
  for (const deadline of dates) {
    await page.request.patch(origin + '/api/v1/jobs/' + job.id, { data: { deadline }, failOnStatusCode: true });
    await page.reload();
    await card(company).getByLabel('지원 수정').click();
    assert.equal(await form().locator('.application-basics [role=status]').count(), deadline ? 1 : 0);
    await form().locator('[name=location]').fill('서울');
    await save();
    const { job: savedJob, item } = await applicationFor(company);
    assert.equal(savedJob.deadline, deadline);
    const [step] = item.processSteps;
    results.push([step.date, Boolean(step.dateTbd), item.nextDate]);
  }
  assert.deepEqual(results, dates.map(() => ['', true, '']));
});

test('3. 같은 공고로 지원 추가 시 빈 칸은 기존 값 유지, 지원 수정 시 직접 지우기 허용', async () => {
  const company = '가상나무';
  const original = { deadline: '2099-06-30', location: '서울', url: 'https://example.org/job', notionUrl: 'https://example.org/note' };
  const job = await api('jobs', { company, role: 'UI 기획', ...original, description: '', skills: [] });
  await addApplication(company, 'ui  기획');
  const saved = await applicationFor(company);
  assert.equal(saved.item.jobId, job.id);
  const keys = Object.keys(original);
  assert.deepEqual(keys.map(key => saved.job[key]), Object.values(original));
  assert.equal(saved.item.nextDate, original.deadline);
  assert.equal(saved.item.processSteps[0].date, original.deadline);
  await card(company).getByLabel('지원 수정').click();
  await form().getByLabel('서류 마감 일시 날짜', { exact: true }).fill('');
  await form().locator('[name=location]').fill('');
  await form().locator('summary').filter({ hasText: '참고 링크' }).click();
  for (const key of ['url', 'notionUrl']) await form().locator('[name=' + key + ']').fill('');
  await save();
  const cleared = await applicationFor(company);
  assert.deepEqual(keys.map(key => cleared.job[key]), keys.map(() => ''));
  assert.equal(cleared.item.nextDate, '');
});

test('4. 전형 정보가 전혀 없으면 수정 창의 기본 서류 단계를 저장하고 다음 단계 버튼 표시', async () => {
  const company = '가상들판';
  await api('applications', { company, role: '기획', companyScore: 4 });
  await page.goto(origin + '/?view=applications');
  await card(company).getByLabel('지원 수정').click();
  assert.match(await form().locator('summary').nth(1).innerText(), /0\/1단계/);
  await save();
  await page.reload();
  await card(company).waitFor();
  const { item } = await applicationFor(company);
  assert.equal(item.processSteps.length, 1);
  assert.equal(item.processSteps[0].name, '서류 마감');
  assert.equal(item.processSteps[0].dateTbd, true);
  assert.equal(item.nextProcess, '서류 마감');
  assert.equal(item.companyScore, 4);
  assert.equal(await card(company).getByRole('button', { name: '제출 완료 기록', exact: true }).count(), 1);
});

test('5. 공고 저장에서 마감을 비우고 지원을 만들면 마감 미정, 서류 예정', async () => {
  const company = '가상언덕';
  await page.goto(origin + '/?view=jobs');
  await page.getByRole('button', { name: '+ 공고 저장', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '채용 공고 저장' });
  const initial = await dialog.locator('[name=deadline]').inputValue();
  await dialog.locator('[name=company]').fill(company);
  await dialog.locator('[name=role]').fill('기획');
  await dialog.locator('[name=description]').fill('가상 공고의 업무 설명');
  await dialog.getByRole('button', { name: '공고 저장', exact: true }).click();
  await page.getByRole('button', { name: '지원서 작성' }).click();
  assert.equal(await form().locator('[name=company]').inputValue(), company);
  assert.equal((await applicationFor(company)).item, undefined);
  await save();
  await card(company).waitFor();
  const { job, item } = await applicationFor(company);
  const [step] = item.processSteps;
  assert.equal(job.description, '가상 공고의 업무 설명');
  assert.deepEqual(job.skills, []);
  assert.deepEqual([initial, job.deadline, step.date, step.dateTbd, step.status], ['', '', '', true, '예정']);
});

test('공고 마감이 비었으면 근무지를 수정해도 별도 서류 날짜를 유지', async () => {
  const company = '가상봄날';
  const step = { id: 'd', name: '서류 마감', date: '2099-05-05T10:00', dateTbd: false, status: '예정' };
  await api('applications', { company, role: '기획', processSteps: [step], nextProcess: step.name, nextDate: step.date });
  await page.goto(origin + '/?view=applications');
  await card(company).getByLabel('지원 수정').click();
  await form().locator('[name=location]').fill('서울');
  await save();
  await page.reload();
  await card(company).waitFor();
  const { job, item } = await applicationFor(company);
  assert.deepEqual([job.location, job.deadline, item.processSteps, item.nextDate], ['서울', '', [step], step.date]);
});

test('옛 서류 마감은 창에서 바꾼 마감을 다음 날짜에 반영하고 다른 전형은 유지', async () => {
  const before = '2099-01-01T18:00';
  const results = [];
  for (const name of ['서류 마감', '1차 면접']) {
    const company = '가상겨울' + name;
    await api('applications', { company, role: '기획', processSteps: [], deadline: before, nextProcess: name, nextDate: before });
    await page.goto(origin + '/?view=applications');
    await card(company).getByLabel('지원 수정').click();
    await form().getByLabel('서류 마감 일시 날짜', { exact: true }).fill('2099-02-02');
    await save();
    const { job, item } = await applicationFor(company);
    results.push([job.deadline, item.nextProcess, item.nextDate, item.processSteps]);
  }
  const changed = '2099-02-02T18:00';
  assert.deepEqual(results, [[changed, '서류 마감', changed, []], [changed, '1차 면접', before, []]]);
});

test('추가 창에서 지운 칸마다 유지할 공고 값을 표시하고 그대로 저장', async () => {
  const company = '가상여름';
  const values = { deadline: '2099-05-05T10:00', location: '대전', url: 'https://example.org/job', notionUrl: 'https://example.org/note' };
  await api('jobs', { company, role: '기획', ...values, description: '', skills: [] });
  await page.goto(origin + '/?view=applications');
  await page.getByRole('button', { name: '지원 추가', exact: true }).click();
  await form().locator('[name=company]').fill(company);
  await form().locator('[name=role]').fill('기획');
  await form().locator('summary').last().click();
  const hints = [];
  for (const [key, value] of Object.entries(values)) {
    const input = key === 'deadline' ? form().getByLabel('서류 마감 일시 날짜', { exact: true }) : form().locator('[name=' + key + ']');
    await input.fill('');
    const label = await input.evaluate(el => el.closest('label').innerText);
    hints.push(label.includes('유지') && label.includes(value.replace('T', ' ')));
  }
  await save();
  const { job, item } = await applicationFor(company);
  assert.deepEqual(Object.keys(values).map(key => job[key]), Object.values(values));
  assert.equal(item.nextDate, values.deadline);
  assert.deepEqual(hints, [true, true, true, true]);
});

// 완료 상태는 배열에만 존재합니다. 배열이 없으면 nextDate만 있거나 전형 정보가 전혀 없습니다.
test('마감 × 단계 × 기록 형식별 저장 결과', async () => {
  const old = '2099-03-01T18:00';
  const name = '서류 마감';
  const failures = [];
  let index = 0;
  for (const kind of ['있음', '없음', '상시']) {
    const deadline = kind === '있음' ? old : '';
    const alwaysOpen = kind === '상시';
    const actions = ['근무지', '변경', alwaysOpen ? '상시 해제' : '상시 설정'];
    if (deadline) actions.push('삭제');
    for (const action of actions) {
      const rows = [];
      for (const format of ['배열', '배열 없음', '옛 nextProcess']) {
        for (const state of ['있음', '미정', '완료']) {
          const done = state === '완료';
          if (done && format !== '배열') continue;
          const date = done ? '2098-09-10' : state === '있음' ? old : '';
          const company = '표검사' + String(++index).padStart(3, '0');
          const step = { id: 's', name, date, dateTbd: !date, status: done ? '완료' : '예정' };
          const nextProcess = done || format === '배열 없음' ? '' : name;
          await api('applications', { company, role: '기획', deadline, alwaysOpen, nextProcess,
            nextDate: done ? '' : date, processSteps: format === '배열' ? [step] : [] });
          rows.push({ company, format, state, date, done, nextProcess });
        }
      }
      await page.goto(origin + '/?view=applications');
      for (const { company, format, state, date, done, nextProcess } of rows) {
        await card(company).getByLabel('지원 수정').click();
        const rolling = form().getByLabel('상시 채용');
        const input = form().getByLabel('서류 마감 일시 날짜', { exact: true });
        await form().locator('[name=location]').fill('부산');
        if (action === '상시 설정') await rolling.check();
        if (action === '상시 해제' || (action === '변경' && alwaysOpen)) await rolling.uncheck();
        if (action === '삭제') await input.fill('');
        if (action === '변경') {
          await input.fill('2099-08-08');
          await form().getByLabel('서류 마감 일시 시', { exact: true }).selectOption('14');
        }
        await save();
        const { job, item } = await applicationFor(company);
        const expectedDeadline = action === '변경' ? '2099-08-08T14:00' : action === '근무지' ? deadline : '';
        const expectedRolling = action === '상시 설정' || (action === '근무지' && alwaysOpen);
        // 비어 있던 기록에는 기본 단계를 생성합니다. 이름 없이 남은 날짜는 서류로 추정하지 않습니다.
        const newStep = format === '배열 없음' && !date;
        const hasStep = format === '배열' || newStep;
        const expectedDates = {
          '근무지': newStep ? deadline : date,
          '상시 해제': date, '상시 설정': '', '삭제': '', '변경': expectedDeadline
        };
        const expected = done || (!hasStep && !nextProcess) ? date : expectedDates[action];
        const steps = item.processSteps.map(s => [s.name, s.date, s.dateTbd, s.status]);
        const actual = [job.location, job.deadline, job.alwaysOpen, item.nextProcess, item.nextDate, steps];
        const wanted = ['부산', expectedDeadline, expectedRolling, newStep ? name : nextProcess, done ? '' : expected,
          hasStep ? [[name, expected, !expected, done ? '완료' : '예정']] : []];
        const row = [kind, format, state, action];
        if (JSON.stringify(actual) !== JSON.stringify(wanted)) failures.push({ row, actual, wanted });
        console.log('MATRIX', ...row, JSON.stringify(actual));
      }
    }
  }
  assert.equal(index, 70);
  assert.deepEqual(failures, []);
});

test('옛 상태는 수정 창과 저장 후에도 유지하고 새 지원에는 기본 상태만 제공', async () => {
  const statuses = ['합격', '포기', '마감', '탈락', '작성 중', '불합격', '지원 준비'];
  for (const status of statuses) {
    await api('applications', { company: '기록-' + status + '-회사', role: '기획', status });
  }
  await page.goto(origin + '/?view=applications');
  const results = [];
  for (const status of statuses) {
    const company = '기록-' + status + '-회사';
    await card(company).getByLabel('지원 수정').click();
    const shown = await form().locator('[name=status]').inputValue();
    await form().locator('[name=location]').fill('서울');
    await save();
    results.push([shown, (await applicationFor(company)).item.status]);
  }
  await card('기록-포기-회사').getByLabel('지원 수정').click();
  await form().locator('[name=status]').selectOption('전형 진행');
  await save();
  assert.equal((await applicationFor('기록-포기-회사')).item.status, '전형 진행');
  await page.getByRole('button', { name: '지원 추가', exact: true }).click();
  const options = await form().locator('[name=status] option').allTextContents();
  await page.keyboard.press('Escape');
  assert.deepEqual(options, ['관심', '지원 준비', '전형 진행', '결과 대기', '불합격']);
  assert.deepEqual(results, statuses.map(status => [status, status]));
});

test('로컬 MCP에서 입력한 별도 서류 날짜와 자동 완료 뒤 다음 전형을 화면 수정 후에도 보존', async () => {
  const { token } = await api('ai-keys', { name: 'UI 통합 검사' });
  async function tool(name, args) {
    const response = await page.request.post(origin + '/api/v1/mcp', {
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json, text/event-stream' },
      data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
      failOnStatusCode: true, maxRedirects: 0
    });
    const { result } = await response.json();
    assert.ok(result && !result.isError, name);
    return result.structuredContent;
  }
  const records = [];
  for (const [company, date] of [['가상다람', '2099-06-28'], ['가상푸름', '2020-01-01']]) {
    const steps = [{ name: '서류 마감', date }, { name: '1차 면접', date: '2099-07-15' }];
    const { id } = await tool('folio_save_application', { company, role: '기획', status: '전형 진행',
      deadline: '2099-06-30', nextProcess: steps[0].name, nextDate: date, processSteps: steps });
    const get = () => tool('folio_get', { section: 'applications', id });
    const before = await get();
    await page.goto(origin + '/?view=applications');
    await card(company).getByLabel('지원 수정').click();
    await form().locator('[name=location]').fill('대전');
    await save();
    const after = await get();
    const { items: [row] } = await tool('folio_list', { section: 'applications', query: company });
    assert.equal(after.job.location, '대전');
    assert.equal(after.job.deadline, '2099-06-30');
    records.push([before.nextProcess, before.nextDate, row.nextProcess, row.nextDate, after.processSteps[0].date]);
    assert.deepEqual(after.processSteps.map(step => step.id), before.processSteps.map(step => step.id));
  }
  assert.deepEqual(records, [
    ['서류 마감', '2099-06-28', '서류 마감', '2099-06-28', '2099-06-28'],
    ['1차 면접', '2099-07-15', '1차 면접', '2099-07-15', '2020-01-01']
  ]);
});

test('다른 서류 일정은 실제 값을 보여 주고 마감을 직접 바꿔도 완료·취소 이력을 보존', async () => {
  const date = '2099-02-20T12:00';
  const deadline = '2099-03-01T18:00';
  const name = '서류 마감';
  for (const status of ['예정', '완료', '취소', '옛 기록']) {
    const company = '가상정원-' + status;
    const active = status === '예정' || status === '옛 기록';
    const step = { id: 's', name, status, date };
    await api('applications', { company, role: '기획', deadline,
      processSteps: status === '옛 기록' ? [] : [step], nextProcess: active ? name : '', nextDate: active ? date : '' });
    await page.goto(origin + '/?view=applications');
    await card(company).getByLabel('지원 수정').click();
    const hint = form().locator('.application-basics [role=status]');
    assert.match(await hint.innerText(), /2099-02-20 12:00/);
    await form().locator('summary').filter({ hasText: '상세 전형' }).click();
    const shown = form().locator('.pstep-when').first();
    assert.equal(await shown.innerText(), '2099-02-20 12:00');
    if (status === '옛 기록') {
      await form().getByRole('button', { name: '+ 1차 면접', exact: true }).click();
    } else {
      await form().getByLabel('서류 마감 일시 날짜', { exact: true }).fill('2099-03-15');
      assert.equal(await hint.count(), active ? 0 : 1);
    }
    const expected = status === '예정' ? '2099-03-15T18:00' : date;
    assert.equal(await shown.innerText(), expected.replace('T', ' '));
    await save();
    const { job, item } = await applicationFor(company);
    assert.equal(job.deadline, status === '옛 기록' ? deadline : '2099-03-15T18:00');
    assert.equal(item.nextDate, active ? expected : '');
    assert.equal(item.processSteps[0].date, expected);
    if (!active) assert.deepEqual(item.processSteps, [step]);
  }
});

test('서류 날짜 맞추기는 키보드로 미리 보고 취소할 수 있고 저장할 때만 반영', async () => {
  const deadline = '2099-03-20T18:00', date = '2099-03-01T12:00', name = '서류 마감';
  const button = () => form().getByRole('button', { name: '서류 단계도 이 날짜로 맞추기' });
  for (const [width, legacy] of [[1440, false], [390, true]]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const company = '가상하루' + width;
    const step = { id: 's', name, date, status: '예정', timeTbd: true };
    await api('applications', { company, role: '기획', deadline, nextProcess: name, nextDate: date,
      processSteps: legacy ? [] : [step] });
    await page.goto(origin + '/?view=applications');
    const edit = card(company).getByLabel('지원 수정');
    await edit.click();
    const hint = form().locator('.application-basics [role=status]');
    assert.match(await hint.innerText(), /2099-03-01/);
    await form().getByLabel('서류 마감 일시 분', { exact: true }).press('Tab');
    assert.equal(await button().count(), 1);
    assert.ok(await button().evaluate(el => el === document.activeElement &&
      el.getBoundingClientRect().right <= innerWidth && el.getBoundingClientRect().left >= 0 &&
      el.getBoundingClientRect().height >= 44 && el.scrollWidth <= el.clientWidth));
    await page.keyboard.press('Enter');
    assert.match(await hint.innerText(), /2099-03-20 18:00/);
    assert.equal((await applicationFor(company)).item.nextDate, date);
    await page.keyboard.press('Space');
    assert.match(await hint.innerText(), /2099-03-01/);
    await button().press('Space');
    page.once('dialog', dialog => dialog.accept());
    await page.keyboard.press('Escape');
    await edit.click();
    assert.match(await hint.innerText(), /2099-03-01/);
    await button().click();
    await form().locator('summary').filter({ hasText: '상세 전형' }).click();
    assert.equal(await form().locator('.pstep-when').first().innerText(), '2099-03-20 18:00');
    await save();
    const { item } = await applicationFor(company);
    assert.equal(item.nextDate, deadline);
    assert.deepEqual(item.processSteps, legacy ? [] : [{ ...step, date: deadline, timeTbd: false, dateTbd: false }]);
  }
});

test('연장한 공고에서 자동 완료된 서류를 예정으로 되돌리고 새 마감에 맞춰 저장', async () => {
  const company = '가상연장', name = '서류 마감', date = '2025-01-10', deadline = '2099-05-05';
  await api('applications', { company, role: '기획', deadline, nextProcess: name, nextDate: date,
    processSteps: [{ id: 's', name, status: '예정', date }] });
  await page.goto(origin + '/?view=applications');
  await card(company).getByLabel('지원 수정').click();
  const button = form().getByRole('button', { name: '서류 단계도 이 날짜로 맞추기' });
  assert.equal(await button.count(), 0);
  await form().locator('summary').filter({ hasText: '상세 전형' }).click();
  await form().getByRole('button', { name: /서류 마감 상태 완료/ }).press('Enter');
  await button.press('Space');
  assert.equal(await form().locator('.pstep-when').innerText(), deadline);
  await save();
  const { item } = await applicationFor(company);
  assert.equal(item.processSteps[0].status, '예정');
  assert.equal(item.processSteps[0].date, deadline);
  assert.equal(item.nextDate, deadline);
});

test('미정 서류를 공고에 맞춰도 별도로 입력한 면접 날짜는 유지', async () => {
  const company = '가상면접', deadline = '2099-05-05', nextDate = '2099-06-01';
  await api('applications', { company, role: '기획', deadline, nextProcess: '면접', nextDate,
    processSteps: [{ id: 's', name: '서류 마감', status: '예정', dateTbd: true, date: '' }] });
  await page.goto(origin + '/?view=applications');
  await card(company).getByLabel('지원 수정').click();
  await form().getByRole('button', { name: '서류 단계도 이 날짜로 맞추기' }).click();
  await save();
  const { item } = await applicationFor(company);
  assert.equal(item.processSteps[0].date, deadline);
  assert.equal(item.processSteps[0].dateTbd, false);
  assert.deepEqual([item.nextProcess, item.next, item.nextDate], ['면접', '면접', nextDate]);
});

test('마감 변경과 별도 면접 날짜', async () => {
  const company = '가상조율', nextDate = '2099-06-01';
  await api('applications', { company, role: '기획', deadline: '2099-03-01T18:00', nextProcess: '면접 (조율 중)', nextDate,
    processSteps: [{ id: 's', name: '서류 마감', status: '예정', date: '2099-03-01T18:00' }] });
  await page.goto(origin + '/?view=applications');
  await card(company).getByLabel('지원 수정').click();
  await form().getByLabel('서류 마감 일시 날짜', { exact: true }).fill('2099-03-25');
  await save();
  const { item } = await applicationFor(company);
  assert.equal(item.processSteps[0].date, '2099-03-25T18:00');
  assert.equal(item.nextDate, nextDate);
});

test('종료된 기록에 서류 단계를 만들지 않음', async () => {
  const found = [];
  for (const status of ['합격', '포기']) {
    const company = '가상종료' + status;
    await api('applications', { company, role: '기획', status });
    await page.goto(origin + '/?view=applications');
    await card(company).getByLabel('지원 수정').click();
    await save();
    const { item } = await applicationFor(company);
    found.push([item.nextProcess, item.processSteps]);
  }
  assert.deepEqual(found, [['', []], ['', []]]);
});

test('직무선호도 해제', async () => {
  const company = '가상선호';
  await api('applications', { company, role: '기획', careerGrade: 'A', expectedGrade: 'B', companyScore: 4, locationScore: 9 });
  await page.goto(origin + '/?view=applications');
  await card(company).getByLabel('지원 수정').click();
  await form().locator('summary').filter({hasText:'점수 평가'}).click();
  await form().getByTitle('직무선호도 A', {exact:true}).click();
  await save();
  const { item } = await applicationFor(company);
  assert.equal(item.expectedGrade, 'B');
  assert.equal(item.careerGrade, undefined);
  assert.deepEqual([item.companyScore, item.locationScore, item.careerLevel], [4, 9, 0]);
});

test('서류 작성 중에서 뒤로 가면 홈 주소에 필터가 남지 않음', async () => {
  await page.goto(origin);
  await page.getByRole('button', { name: /서류 작성 중/ }).click();
  assert.equal(new URL(page.url()).searchParams.get('sort'), 'deadline');
  await page.goBack();
  assert.equal(new URL(page.url()).search, '');
});

test('기존 미정 지원의 빈 단계는 메모만 고쳐도 유지', async () => {
  const company = '모의빈단계';
  await api('applications', { company, role: '연구', status: '전형 진행', processSteps: [] });
  await page.goto(origin + '/?view=applications');
  await card(company).getByLabel('지원 수정').click();
  await form().locator('summary').filter({hasText:'참고 링크'}).click();
  await form().locator('[name=memo]').fill('일정 확인');
  await save();
  const { item } = await applicationFor(company);
  assert.deepEqual([item.processSteps, item.nextProcess, item.nextDate], [[], '', '']);
});

test('지원 양식 변경과 이전 주소 이동', async () => {
  const original = (await api('account/export')).workspace.applications;
  for (const [from, to] of [['watch','recommendations'],['tasks','calendar'],['documents','settings'],['consultations','settings'],['vault','settings']]) {
    await page.goto(origin + '/?view=' + from);
    await page.waitForURL(url => url.searchParams.get('view') === to);
    if (from === 'watch') await page.getByRole('button',{name:'+ 관심 기업',exact:true}).waitFor();
  }
  await page.locator('.folio-settings select').first().selectOption('off');
  await page.locator('.folio-settings select').last().selectOption('simple');
  const done = page.waitForResponse(r => r.url().endsWith('/preferences') && r.status() === 200);
  await page.getByRole('button',{name:'양식 저장'}).click();
  await done;
  await page.goto(origin + '/?view=applications');
  await page.getByRole('button', { name: '지원 추가', exact: true }).click();
  assert.equal(await page.locator('.priority-score,.prio-editor').count(),0);
  await form().locator('summary').filter({hasText:'상세 전형'}).click();
  assert.equal(await form().getByText('+ 코딩 테스트',{exact:true}).count(),0);
  assert.deepEqual((await api('account/export')).workspace.applications, original);
});

test('마지막 단계 이름만 편집하면 이전 단계의 저장 상태와 원문은 그대로 유지',async()=>{
  const company='모의단계';
  const first={id:'old',name:'1차 면접',date:'2001-05-01',status:'예정'};
  const last={id:'new',name:'2차 면접',date:'2099-05-01',status:'예정'};
  await api('applications',{company,role:'기획',status:'전형 진행',processSteps:[first,last]});
  await page.goto(origin+'/?view=applications');
  await card(company).getByLabel('지원 수정').click();
  await form().locator('summary').filter({hasText:'상세 전형'}).click();
  await form().getByRole('button',{name:/1차 면접 상태 완료/}).waitFor();
  await form().getByLabel('2번째 단계명').fill('최종 면접');
  await save();
  const saved=(await api('account/export')).workspace.applications.find(item=>item.processSteps?.some(s=>s.id==='old'&&s.date===first.date));
  assert.deepEqual(saved.processSteps,[first,{...last,name:'최종 면접'}]);
  await card(company).getByLabel('지원 수정').click();
  await form().locator('summary').filter({hasText:'상세 전형'}).click();
  await form().getByLabel('1번째 단계명').fill('이전 면접');
  await save();
  const edited=(await api('account/export')).workspace.applications.find(item=>item.id===saved.id);
  assert.deepEqual([edited.nextProcess,edited.nextDate],[saved.nextProcess,saved.nextDate]);
  assert.deepEqual(edited.processSteps[1],saved.processSteps[1]);
});

async function careerSaved(){
  await page.locator('.ci-sync').filter({hasText:'서버와 동기화됨'}).waitFor();
}
async function openSources(){
  const tools=page.locator('.ci-tool-toggle');
  if(await tools.isVisible()&&await tools.getAttribute('aria-expanded')==='false')await tools.click();
  await page.getByRole('button',{name:/이전 자료와 원문/}).click();
}
test('커리어 원본은 그대로 보관하고 직접 등록한 항목만 수정하고 확인', async () => {
  await page.goto(origin + '/?view=career');
  await careerSaved();
  await openSources();
  const pdf = Buffer.from('%PDF-1.4\nSample\n%%EOF');
  await page.locator('.source-actions input[type=file]').setInputFiles({
    name:'한도 확인.pdf',mimeType:'application/pdf',buffer:Buffer.concat([pdf,Buffer.alloc(1000)])
  });
  await page.getByRole('dialog').getByRole('alert').filter({hasText:/첨부.*용량/}).waitFor();
  assert.equal((await api('bootstrap')).careerSources.length,0);
  await page.locator('.source-actions input[type=file]').setInputFiles({
    name: '모의 이력서.pdf', mimeType: 'application/pdf', buffer: pdf
  });
  await page.locator('.ci-document').getByText('모의 이력서.pdf', { exact: true }).waitFor();
  await page.getByRole('button', { name: '텍스트 붙여넣기' }).click();
  const dialog = page.getByRole('dialog');
  const original = '포트폴리오\n검색 화면의 응답 시간을 측정했습니다.';
  await dialog.locator('[name=name]').fill('작업 기록');
  const text = dialog.locator('[name=rawText]');
  await text.fill('가'.repeat(150_001));
  const warning = page.waitForEvent('dialog');
  const submit = dialog.getByRole('button', { name: '원본 저장' }).click();
  const alert = await warning;
  await alert.accept();
  await submit;
  assert.match(alert.message(), /150,000/);
  assert.equal((await text.inputValue()).length, 150_001);
  await text.fill(original);
  await dialog.getByRole('button', { name: '원본 저장' }).click();
  await dialog.getByText('작업 기록',{exact:true}).waitFor();
  await page.reload();
  await careerSaved();
  await openSources();
  await page.locator('.ci-document').filter({ hasText: '작업 기록' }).getByText('열기').click();
  assert.equal(await dialog.getByLabel('원문').inputValue(), original);
  await dialog.getByRole('button', { name: '닫기' }).click();
  const data = await api('bootstrap');
  assert.equal(data.careerSources.length, 2);
  assert.deepEqual(data.careerFacts, []);
  const file = data.careerSources.find(source => source.attachmentId);
  assert.deepEqual(await (await page.request.get(origin + '/api/v1/files/' + file.attachmentId)).body(), pdf);


  await page.getByRole('dialog').getByLabel('닫기').click();
  await page.getByRole('button',{name:'경력·교육 추가'}).click();
  await dialog.getByLabel('직무',{exact:true}).fill('검색 화면');
  await dialog.getByText('근거 자료 연결',{exact:false}).click();
  await dialog.getByLabel('작업 기록').check();
  await dialog.getByRole('button',{name:'저장',exact:true}).click();
  await careerSaved();
  await page.getByLabel('검색 화면 수정').click();
  await dialog.getByLabel('직무',{exact:true}).fill('검색 화면 개선');
  await dialog.getByLabel('직무 확인함').check();
  await dialog.getByRole('button',{name:'저장',exact:true}).click();
  await careerSaved();
  const saved=await api('bootstrap');
  const row=saved.careerBook.entries.find(e=>e.values.name==='검색 화면 개선');
  assert.deepEqual(row.checked,['name']);
  assert.deepEqual(row.sourceIds,[data.careerSources.find(s=>s.rawText).id]);
  assert.deepEqual(saved.careerFacts,[]);
  assert.equal((await readCareer(saved)).verifiedFacts.find(f=>f.id===row.id).title,'검색 화면 개선');
});

test('지원 추가를 두 번 눌러도 서류 결과와 단계를 한 번에 저장하고, 단계는 한 칸만 진행', async () => {
  const company = '가상느티나무';
  await page.request.put(origin + '/api/v1/preferences', {
    data: { scoring: 'off', stages: 'simple' }, failOnStatusCode: true
  });
  await page.goto(origin + '/?view=applications');
  await page.getByRole('button', { name: '지원 추가', exact: true }).click();
  await form().locator('[name=company]').fill(company);
  await form().locator('[name=role]').fill('편집');
  await form().locator('[name=status]').selectOption('전형 진행');
  await form().locator('summary').filter({hasText:'상세 전형'}).click();
  await form().locator('.document-result-field label').filter({ hasText: '합격' }).click();
  await form().getByRole('button', { name: '+ 면접', exact: true }).click();
  const twice = loc => loc.evaluate(button => { button.click(); button.click(); });
  const writes = [];
  const track = req => {
    if (req.method() !== 'GET' && req.url().includes('/applications')) writes.push(req.method());
  };
  page.on('request', track);
  try {
    await twice(form().getByRole('button', { name: '저장', exact: true }));
    await form().waitFor({ state: 'detached' });
    const { item } = await applicationFor(company);
    assert.deepEqual(writes, ['POST']);
    assert.equal(item.documentResult, '합격');
    await twice(card(company).locator('.advance-step'));
    await page.locator('.advance-notice').waitFor();
    assert.deepEqual(writes, ['POST', 'POST']);
    const stale = await page.request.post(origin + '/api/v1/applications/' + item.id + '/advance',
      { data: { expectedStepId: item.processSteps[0].id } });
    assert.equal(stale.status(), 409);
    assert.equal((await applicationFor(company)).item.nextProcess, '면접');
  } finally { page.off('request', track); }
});

// 각 탭은 같은 계정의 목록을 독립적으로 읽습니다. 첫 탭만 먼저 전형을 넘깁니다.
async function withStaleTab(company, check) {
  const record = await api('applications', { company, role:'기획', status:'전형 진행',
    processSteps:['과제','1차 면접','최종 면접'].map((name,i) => ({ id:'phase-'+i, name, status:'예정', dateTbd:true, date:'' })) });
  const other = await page.context().newPage();
  other.setDefaultTimeout(5000);
  try {
    const url = origin + '/?view=applications';
    await page.goto(url);
    await other.goto(url);
    const otherCard = other.locator('.app-card').filter({hasText:company});
    await otherCard.locator('.advance-step[title^="과제"]').waitFor();
    await card(company).locator('.advance-step').click();
    await card(company).locator('.advance-step[title^="1차 면접"]').waitFor();
    const requests = [];
    other.on('request', req => {
      if (req.method() !== 'GET') requests.push(req.method());
      else if (req.url().endsWith('/bootstrap')) requests.push('목록');
    });
    await check(other, otherCard, requests, record.id);
  } finally { await other.close(); }
}

test('두 탭에서 단계 넘기기 충돌 시 최신 목록만 받고 사용자가 누를 때까지 대기', async () => {
  const company = '가상두탭단계';
  await withStaleTab(company, async (other, row, requests) => {
    const conflict = other.waitForResponse(r => new URL(r.url()).pathname.endsWith('/advance'));
    await row.locator('.advance-step').click();
    assert.equal((await conflict).status(), 409);
    await row.locator('.advance-step[title^="1차 면접"]').waitFor({timeout:2500});
    assert.deepEqual(requests, ['POST','목록']);
    assert.equal((await applicationFor(company)).item.nextProcess, '1차 면접');
    await row.locator('.advance-step').click();
    await row.locator('.advance-step[title^="최종 면접"]').waitFor();
    assert.deepEqual(requests, ['POST','목록','POST','목록']);
  });
});

test('두 탭에서 오래된 지원을 직접 수정하면 완료를 지키고 단계명과 초안을 남김', async () => {
  const company = '가상두탭수정';
  await withStaleTab(company, async (other, row, requests) => {
    await row.getByLabel('지원 수정').click();
    const edit = other.locator('.application-form');
    await edit.locator('summary').filter({hasText:'상세 전형'}).click();
    await edit.getByLabel('2번째 단계명').fill('팀 인터뷰');
    await edit.locator('summary').filter({hasText:'참고 링크'}).click();
    await edit.locator('[name=memo]').fill('아직 작성 중인 지원 동기');
    const response = other.waitForResponse(r => r.request().method() === 'PATCH');
    await edit.getByRole('button', {name:'저장',exact:true}).click();
    assert.equal((await response).status(), 409);
    await edit.getByRole('alert').waitFor();
    await row.locator('.advance-step[title^="1차 면접"]').waitFor({state:'attached'});
    assert.equal(await edit.locator('[name=memo]').inputValue(), '아직 작성 중인 지원 동기');
    assert.equal(await edit.getByLabel('2번째 단계명').inputValue(), '팀 인터뷰');
    assert.deepEqual(requests, ['PATCH','목록']);
    const {item} = await applicationFor(company);
    assert.equal(item.processSteps[0].status, '완료');
    assert.equal(item.nextProcess, '1차 면접');
    assert.equal(item.memo, '');
    assert.equal(await edit.getByRole('button', {name:'저장', exact:true}).isDisabled(), true);
    await edit.getByRole('button', {name:'이어서 수정'}).click();
    await edit.getByRole('button', {name:/과제 상태 완료/}).waitFor();
    assert.equal(await edit.getByLabel('2번째 단계명').inputValue(), '팀 인터뷰');
    assert.equal(await edit.locator('[name=memo]').inputValue(), '아직 작성 중인 지원 동기');
    assert.deepEqual(requests, ['PATCH','목록']);
    await edit.getByRole('button', {name:'저장',exact:true}).click();
    await edit.waitFor({state:'detached'});
    const updated = (await applicationFor(company)).item;
    assert.equal(updated.processSteps[0].status, '완료');
    assert.equal(updated.nextProcess, '팀 인터뷰');
    assert.equal(updated.memo, '아직 작성 중인 지원 동기');
  });
});

test('관심에서 지원서 작성 중 다른 기기가 서류를 넘겨도 새 글과 완료 상태를 함께 저장', async () => {
  const company = '은하편집실기기연동';
  const record = await api('applications', { company, role:'편집', status:'관심', memo:'기존 문단',
    processSteps:['서류 마감','1차 면접'].map((name,i) => ({ id:'write-'+i, name, status:'예정', dateTbd:true, date:'' })) });
  await page.goto(origin + '/?view=applications');
  await card(company).getByRole('button', {name:'지원서 작성', exact:true}).click();
  const status = form().locator('[name=status]'), memo = form().locator('[name=memo]');
  assert.equal(await status.inputValue(),'지원 준비');
  const draft = '기존 문단\n이어 쓴 글';
  await memo.fill(draft);
  await api('applications/'+record.id+'/advance', {expectedStepId:'write-0', expectedUpdatedAt:record.updatedAt});
  const submit = form().getByRole('button', {name:'저장',exact:true});
  await submit.click();
  const resume = form().getByRole('button',{name:'이어서 수정'});
  await resume.waitFor();
  assert.equal(await memo.inputValue(),draft);
  assert.equal((await applicationFor(company)).item.memo,'기존 문단');
  assert.ok(await submit.isDisabled());
  // 직접 바꾼 상태는 자동으로 합치지 않는다.
  await status.selectOption('관심');
  assert.equal(await resume.count(),0);
  await status.selectOption('지원 준비');
  await resume.click();
  const remote = (await applicationFor(company)).item;
  assert.equal(await status.inputValue(),remote.status);
  assert.equal(await memo.inputValue(),draft);
  await save();
  const updated = (await applicationFor(company)).item;
  assert.equal(updated.memo,draft);
  assert.equal(updated.status,remote.status);
  assert.equal(updated.processSteps[0].status,'완료');
  assert.equal(updated.nextProcess,'1차 면접');
});

test('두 탭이 같은 초안을 바꾼 경우 양쪽 글을 덮어쓰지 않음', async () => {
  const company = '가상동시집필';
  await withStaleTab(company, async (other, row, requests, id) => {
    await row.getByLabel('지원 수정').click();
    const edit = other.locator('.application-form');
    await edit.locator('summary').filter({hasText:'참고 링크'}).click();
    await edit.locator('[name=memo]').fill('다른 탭에서 쓰던 글');
    await page.request.patch(origin + '/api/v1/applications/' + id, {data:{memo:'먼저 저장된 글'}, failOnStatusCode:true});
    await edit.getByRole('button', {name:'저장',exact:true}).click();
    await edit.getByRole('alert').filter({hasText:'복사'}).waitFor();
    assert.equal(await edit.getByRole('button',{name:'이어서 수정'}).count(), 0);
    assert.equal(await edit.locator('[name=memo]').inputValue(), '다른 탭에서 쓰던 글');
    assert.equal((await applicationFor(company)).item.memo, '먼저 저장된 글');
    assert.deepEqual(requests, ['PATCH','목록']);
  });
});

test('두 탭 충돌 뒤 조회가 끊겨도 초안을 유지하고 쓰기 없이 목록만 재시도', async () => {
  await withStaleTab('가상두탭재시도', async (other, row, requests) => {
    await row.getByLabel('지원 수정').click();
    const edit = other.locator('.application-form');
    await edit.locator('summary').filter({hasText:'참고 링크'}).click();
    await edit.locator('[name=memo]').fill('연결이 끊겨도 남을 초안');
    await other.route('**/api/v1/bootstrap', r => r.fulfill({ status:503, json:{message:'연결 실패'} }), {times:1});
    await edit.getByRole('button', {name:'저장',exact:true}).click();
    const prompt = other.getByRole('dialog', {name:'최신 목록을 불러오지 못했습니다'});
    await prompt.getByRole('button', {name:'목록 다시 불러오기'}).click();
    await prompt.waitFor({state:'detached'});
    assert.deepEqual(requests, ['PATCH','목록','목록']);
    await row.locator('.advance-step[title^="1차 면접"]').waitFor({state:'attached'});
    assert.equal(await edit.locator('[name=memo]').inputValue(), '연결이 끊겨도 남을 초안');
    assert.equal(await edit.getByRole('button', {name:'저장', exact:true}).isDisabled(), true);
  });
});

async function openProgressCard(company) {
  const item = await api('applications', { company, role:'기획', status:'전형 진행',
    processSteps:['과제', '면접'].map((name,i) => ({ id:'seq-' + i, name, status:'예정', dateTbd:true, date:'' })) });
  await page.goto(origin + '/?view=applications');
  const row = card(company);
  await row.locator('.advance-step').waitFor();
  return { row, path: '/api/v1/applications/' + item.id };
}

// 첫 요청은 실제 서버가 처리하고, 브라우저에 응답하기 전 두 번째 입력을 보냅니다.
async function duringSave(path, first, second, dropReply = false) {
  const ready = Promise.withResolvers(), release = Promise.withResolvers();
  const match = url => url.pathname === path;
  const intercept = async route => {
    const response = await route.fetch();
    ready.resolve(response);
    await release.promise;
    if (dropReply) await route.abort('connectionreset');
    else await route.fulfill({response});
  };
  await page.route(match, intercept, {times:1});
  try {
    await first();
    const timer = setTimeout(() => ready.reject(new Error('첫 저장 요청이 도착하지 않았습니다.')), 5000);
    const response = await ready.promise.finally(() => clearTimeout(timer));
    assert.equal(response.status(), 200);
    await second();
    return (await response.json()).data;
  } finally { release.resolve(); }
}

async function editMemo(row, memo) {
  await row.getByLabel('지원 수정').click();
  await form().locator('summary').filter({hasText:'참고 링크'}).click();
  await form().locator('[name=memo]').fill(memo);
}

test('한 탭에서 서류 결과 응답 전에 별표를 눌러도 앞 저장의 수정 시각으로 순서대로 저장', async () => {
  const company = '가상연속저장';
  const { row, path } = await openProgressCard(company);
  const second = page.waitForResponse(r => new URL(r.url()).pathname === path && r.request().postDataJSON().pinned);
  const first = await duringSave(path, () => row.locator('.document-result-chip').selectOption('합격'),
    () => row.getByLabel('상단 고정', {exact:true}).click());
  const pin = await second;
  await page.locator('.sync-state').filter({hasText:/상단 고정 완료|지원 기록이 바뀌어/}).waitFor({state:'attached'});
  assert.equal(pin.status(), 200);
  assert.equal(new URL(pin.url()).searchParams.get('expectedUpdatedAt'), first.updatedAt);
  await row.getByLabel('상단 고정 해제').waitFor();
  const saved = (await applicationFor(company)).item;
  assert.equal(saved.documentResult, '합격');
  assert.equal(saved.pinned, true);
});

test('한 탭에서 단계 진행 후 별표를 눌러도 별표는 남기고 단계만 되돌림', async () => {
  const company = '가상고정복귀';
  const { row, path } = await openProgressCard(company);
  await row.locator('.advance-step').click();
  await row.locator('.advance-step[title^="면접"]').waitFor();
  await row.getByLabel('상단 고정', {exact:true}).click();
  await row.getByLabel('상단 고정 해제').waitFor();
  const pinned = (await applicationFor(company)).item;
  const undo = page.waitForResponse(r => new URL(r.url()).pathname === path);
  await page.getByRole('button', {name:'되돌리기'}).click();
  const response = await undo;
  await page.locator('.sync-state').filter({hasText:/되돌리기 완료|지원 기록이 바뀌어/}).waitFor({state:'attached'});
  assert.equal(response.status(), 200);
  assert.equal(new URL(response.url()).searchParams.get('expectedUpdatedAt'), pinned.updatedAt);
  await row.locator('.advance-step[title^="과제"]').waitFor();
  const saved = (await applicationFor(company)).item;
  assert.equal(saved.pinned, true);
  assert.equal(saved.processSteps[0].status, '예정');
});

test('응답만 끊긴 지원 수정은 목록에서 글을 확인하고 다시 쓰지 않음', async () => {
  const company = '가상응답누락';
  const { row, path } = await openProgressCard(company);
  const memo = '서버에 도착한 글';
  await editMemo(row, memo);
  const requests = [];
  const track = req => {
    if (req.method() !== 'GET') requests.push(req.method());
    else if (req.url().endsWith('/bootstrap')) requests.push('목록');
  };
  page.on('request', track);
  try {
    await page.route(url => url.pathname === path, async route => {
      await route.fetch();
      await route.abort('connectionreset');
    }, {times:1});
    await form().getByRole('button', {name:'저장',exact:true}).click();
    await form().getByRole('status').filter({hasText:'최신 목록에서'}).waitFor();
    assert.equal((await applicationFor(company)).item.memo, memo);
    assert.deepEqual(requests, ['PATCH','목록']);
    assert.equal(await form().getByRole('button', {name:'저장',exact:true}).isDisabled(), true);
    assert.doesNotMatch(await page.locator('body').innerText(), /저장하지 않았|저장 실패/);
    const notice = await form().locator('.application-write-check').boundingBox();
    const section = await form().locator('details').last().boundingBox();
    assert.ok(notice.y >= section.y + section.height);
  } finally { page.off('request', track); }
});

test('별표 응답을 기다리는 중 되돌려도 고정은 보존하고 단계만 취소', async () => {
  const company = '가상동시복귀';
  const { row, path } = await openProgressCard(company);
  await row.locator('.advance-step').click();
  await row.locator('.advance-step[title^="면접"]').waitFor();
  await duringSave(path, () => row.locator('.pin').click(), () => page.getByRole('button', {name:'되돌리기'}).click());
  await row.locator('.advance-step[title^="과제"]').waitFor();
  const saved = (await applicationFor(company)).item;
  assert.equal(saved.pinned, true);
  assert.equal(saved.processSteps[0].status, '예정');
});

test('두 탭 사이에 새로 읽은 전형은 같은 탭에서 별표를 바꿔도 되돌리기로 덮어쓰지 않음', async () => {
  const company = '가상외부전형';
  await api('applications', {company:'가상별도목록', role:'기획'});
  const { row, path } = await openProgressCard(company);
  await row.locator('.advance-step').click();
  await row.locator('.advance-step[title^="면접"]').waitFor();
  const other = await page.context().newPage();
  other.setDefaultTimeout(5000);
  try {
    await other.goto(origin + '/?view=applications');
    await other.locator('.app-card').filter({hasText:company}).locator('.advance-step').click();
    await other.locator('.advance-notice').waitFor();
    // 다른 카드 저장으로 목록만 새로 읽은 뒤 원래 카드의 별표를 바꿉니다.
    await card('가상별도목록').locator('.pin').click();
    await row.locator('.advance-step').waitFor({state:'detached'});
    await row.locator('.pin').click();
    await row.getByLabel('상단 고정 해제').waitFor();
    const undo = page.waitForResponse(r => new URL(r.url()).pathname === path);
    await page.getByRole('button', {name:'되돌리기'}).click();
    assert.equal((await undo).status(), 409);
    await page.getByRole('alert').filter({hasText:'지원 기록이 바뀌어'}).waitFor();
    const saved = (await applicationFor(company)).item;
    assert.deepEqual(saved.processSteps.map(step => step.status), ['완료','완료']);
    assert.equal(saved.pinned, true);
  } finally { await other.close(); }
});

test('저장 응답과 첫 목록 조회가 끊기면 쓰지 않고 재조회한 뒤에만 확인 표시', async () => {
  const company = '가상확인보류';
  const { row, path } = await openProgressCard(company);
  await editMemo(row, '받은 글');
  const requests = [];
  const track = req => {
    if (req.method() !== 'GET') requests.push(req.method());
    else if (req.url().endsWith('/bootstrap')) requests.push('목록');
  };
  page.on('request', track);
  try {
    await page.route(url => url.pathname === path, async route => {
      await route.fetch();
      await route.fulfill({status:200, contentType:'application/json', body:'{"data":'});
    }, {times:1});
    await page.route('**/api/v1/bootstrap', route =>
      route.fulfill({status:200, contentType:'application/json', body:'{"data":'}), {times:1});
    await form().getByRole('button', {name:'저장',exact:true}).click();
    const prompt = page.getByRole('dialog', {name:'최신 목록을 불러오지 못했습니다'});
    await prompt.getByRole('alert').filter({hasText:'저장 여부'}).waitFor();
    assert.doesNotMatch(await prompt.innerText(), /저장하지 않았|저장됐/);
    assert.equal(await row.count(), 1);
    await prompt.getByRole('button', {name:'목록 다시 불러오기'}).click();
    await form().getByRole('status').filter({hasText:'최신 목록에서'}).waitFor();
    assert.deepEqual(requests, ['PATCH','목록','목록']);
    assert.equal(await form().locator('[name=memo]').inputValue(), '받은 글');
    assert.equal(await leaveBlocked(), false);
  } finally { page.off('request', track); }
});

test('연속 저장 도중 첫 응답이 끊기면 뒤 요청을 보내지 않고 확인된 내용만 안내', async () => {
  const company = '가상후속보류';
  const { row, path } = await openProgressCard(company);
  const writes = [];
  const track = r => { if (r.method() !== 'GET') writes.push(r.method()); };
  page.on('request', track);
  try {
    await duringSave(path, () => row.locator('.document-result-chip').selectOption('합격'),
      () => row.locator('.pin').click(), true);
    await page.getByRole('status').filter({hasText:'그 뒤에 누른 변경은 보내지 않았습니다'}).waitFor();
    assert.deepEqual(writes, ['PATCH']);
    const saved = (await applicationFor(company)).item;
    assert.equal(saved.documentResult, '합격');
    assert.ok(!saved.pinned);
    await row.locator('.pin').click();
    await row.getByLabel('상단 고정 해제').waitFor();
    assert.deepEqual(writes, ['PATCH','PATCH']);
  } finally { page.off('request', track); }
});

test('전송 전에 끊겨 목록과 초안이 다르면 저장 완료로 보이지 않고 사용자가 다시 저장', async () => {
  const company = '가상미전송';
  const { row, path } = await openProgressCard(company);
  await editMemo(row, '아직 도착하지 않은 글');
  await page.route(url => url.pathname === path, route => route.abort(), {times:1});
  const refresh = page.waitForResponse(r => r.url().endsWith('/bootstrap'));
  await form().getByRole('button', {name:'저장',exact:true}).click();
  await refresh;
  await form().getByRole('status').filter({hasText:'확인하지 못했습니다'}).waitFor();
  assert.equal((await applicationFor(company)).item.memo, '');
  assert.equal(await form().locator('[name=memo]').inputValue(), '아직 도착하지 않은 글');
  await save();
  assert.equal((await applicationFor(company)).item.memo, '아직 도착하지 않은 글');
});

test('한 탭에서 별표 응답 전에 수정 창을 열어도 앞 저장과 새 초안을 함께 보존', async () => {
  const company = '가상빠른수정';
  const { row, path } = await openProgressCard(company);
  await duringSave(path, () => row.locator('.pin').click(), () => row.getByLabel('지원 수정').click());
  await row.getByLabel('상단 고정 해제').waitFor({state:'attached'});
  await form().locator('summary').filter({hasText:'참고 링크'}).click();
  await form().locator('[name=memo]').fill('고정한 지원의 새 글');
  assert.equal(await form().getByRole('button', {name:'저장',exact:true}).isEnabled(), true);
  await save();
  const saved = (await applicationFor(company)).item;
  assert.equal(saved.memo, '고정한 지원의 새 글');
  assert.equal(saved.pinned, true);
});

// 첫 저장의 응답을 잡아 둔 동안 메뉴를 바꾸거나 로그아웃합니다.
const leaveBlocked = () => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', {cancelable:true})));
const goHome = () => page.locator('.mobile-bottom-nav').getByRole('button', {name:'홈',exact:true}).click();
const signOut = () => page.getByTitle('로그아웃').click();

test('저장 대기 중에만 새로고침과 탭 닫기 경고를 요청하고 메뉴 이동 뒤에도 유지', async () => {
  const { row, path } = await openProgressCard('가상이탈경고');
  assert.equal(await leaveBlocked(), false);
  const warnings = [];
  await duringSave(path, () => row.locator('.document-result-chip').selectOption('합격'), async () => {
    warnings.push(await leaveBlocked());
    await row.locator('.pin').click();
    await goHome();
    warnings.push(await leaveBlocked());
  });
  await page.locator('.sync-state').filter({hasText:'상단 고정 완료'}).waitFor({state:'attached'});
  assert.deepEqual([...warnings, await leaveBlocked()], [true, true, false]);
});

// 로그아웃만 가로채서 다음 시험도 같은 데모 세션을 쓸 수 있게 합니다.
async function withLogoutLog(run) {
  const events = [];
  const onRequest = req => {
    if (req.method() === 'PATCH') events.push(Object.keys(req.postDataJSON())[0]);
    if (req.url().endsWith('/auth/logout')) events.push('logout');
  };
  const mock = route => route.fulfill({status:204});
  await page.route('**/api/v1/auth/logout', mock);
  page.on('request', onRequest);
  try { await run(events); }
  finally {
    page.off('request', onRequest);
    await page.unroute('**/api/v1/auth/logout', mock);
  }
}

test('저장 대기 중 메뉴를 옮겨 로그아웃하면 별표 응답까지 받은 뒤 한 번만 로그아웃', async () => {
  const company = '가상저장후종료';
  const { row, path } = await openProgressCard(company);
  await withLogoutLog(async events => {
    await duringSave(path, () => row.locator('.document-result-chip').selectOption('합격'), async () => {
      await row.locator('.pin').click();
      await goHome();
      await signOut();
    });
    await page.locator('.login-screen').waitFor();
    assert.deepEqual(events, ['documentResult', 'pinned', 'logout']);
    const saved = (await applicationFor(company)).item;
    assert.equal(saved.documentResult, '합격');
    assert.equal(saved.pinned, true);
    assert.equal(await leaveBlocked(), false);
  });
});

test('저장 대기 중 다른 메뉴에서 응답이 끊기면 그 메뉴와 지원 관리 양쪽에 미확인 안내', async () => {
  const company = '가상메뉴이동';
  const { row, path } = await openProgressCard(company);
  const release = Promise.withResolvers();
  await page.route(url => url.pathname === path, async route => {
    await release.promise;
    await route.abort('connectionreset');
  }, {times:1});
  try {
    await row.locator('.pin').click();
    await goHome();
  } finally { release.resolve(); }
  const notice = page.getByRole('status').filter({hasText:'저장 여부를 확인하지 못했습니다'});
  await notice.waitFor({timeout:2500});
  assert.ok(!(await applicationFor(company)).item.pinned);
  assert.equal(await leaveBlocked(), false);
  await page.locator('.mobile-bottom-nav').getByRole('button', {name:'지원',exact:true}).click();
  await notice.waitFor();
  await row.locator('.pin').click();
  await row.getByLabel('상단 고정 해제').waitFor();
  await notice.waitFor({state:'detached'});
});

test('저장 대기 중 첫 요청이 거절되면 보내지 않은 뒤 변경도 알리고 이탈 경고 해제', async () => {
  const { row, path } = await openProgressCard('가상거절후속');
  const release = Promise.withResolvers();
  await page.route(url => url.pathname === path, async route => {
    await release.promise;
    await route.fulfill({status:500, json:{message:'처리 중 오류가 발생했습니다.'}});
  }, {times:1});
  try {
    await row.locator('.document-result-chip').selectOption('합격');
    await row.locator('.pin').click();
  } finally { release.resolve(); }
  const message = await page.getByRole('alert').innerText();
  assert.match(message, /처리 중 오류/);
  assert.match(message, /그 뒤에 누른 변경은 보내지 않았습니다/);
  assert.equal(await leaveBlocked(), false);
});

test('저장 대기 중 실패를 알린 뒤 로그아웃을 취소하면 같은 계정에서 다시 저장 가능', async () => {
  const { row, path } = await openProgressCard('가상종료취소');
  const release = Promise.withResolvers();
  const messages = [];
  const dismiss = dialog => { messages.push(dialog.message()); return dialog.dismiss(); };
  await page.route(url => url.pathname === path, async route => {
    await release.promise;
    await route.fulfill({status:409, json:{message:'지원 기록 변경'}});
  }, {times:1});
  page.on('dialog', dismiss);
  try {
    await withLogoutLog(async events => {
      try {
        await row.locator('.document-result-chip').selectOption('합격');
        await row.locator('.pin').click();
        await signOut();
      } finally { release.resolve(); }
      await page.getByRole('alert').filter({hasText:'그 뒤에 누른 변경은 보내지 않았습니다'}).waitFor({timeout:2500});
      assert.match(messages.join(' '), /로그아웃/);
      assert.deepEqual(events, ['documentResult']);
      assert.equal(await leaveBlocked(), false);
      await row.locator('.pin').click();
      await row.getByLabel('상단 고정 해제').waitFor();
    });
  } finally { page.off('dialog', dismiss); }
});

// 두 경우 모두 로그아웃 뒤 응답을 보냅니다. 늦은 쓰기와 늦은 충돌 조회를 각각 확인합니다.
let logoutClock;
for (const afterConflict of [false, true]) {
  const kind = afterConflict ? '충돌 조회' : '저장';
  test(`저장 대기 중 시간 제한 뒤 로그아웃하면 늦은 ${kind} 응답이 다음 세션에 영향을 주지 않음`, async () => {
    const { row, path } = await openProgressCard('가상종료제한' + kind);
    const messages = [];
    const accept = dialog => { messages.push(dialog.message()); return dialog.accept(); };
    const release = Promise.withResolvers();
    const latePath = afterConflict ? '/api/v1/bootstrap' : path;
    if (afterConflict) {
      await page.route(url => url.pathname === path, r => r.fulfill({status:409, json:{}}), {times:1});
    }
    await page.route(url => url.pathname === latePath, async route => {
      const response = await route.fetch();
      await release.promise;
      await route.fulfill({response});
    }, {times:1});
    page.on('dialog', accept);
    try {
      await (logoutClock ??= page.clock.install());
      await withLogoutLog(async events => {
        const started = page.waitForRequest(r => new URL(r.url()).pathname === latePath);
        const late = page.waitForResponse(r => new URL(r.url()).pathname === latePath);
        try {
          await row.locator('.document-result-chip').selectOption('합격');
          await started;
          await row.locator('.pin').click();
          await signOut();
          await page.clock.fastForward(10_100);
          await page.locator('.login-screen').waitFor({timeout:2500});
        } finally { release.resolve(); }
        await (await late).finished();
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.match(messages.join(' '), /로그아웃/);
        assert.deepEqual(events, ['documentResult', 'logout']);
        assert.equal(await leaveBlocked(), false);
        assert.equal(await page.locator('.login-error').count(), 0);
      });
    } finally { page.off('dialog', accept); await page.clock.setSystemTime(new Date()); }
  });
}

test('저장 뒤 목록 갱신 실패 시 재조회만 수행', async () => {
  const company = '가상목록복구';
  await page.goto(origin + '/?view=interviews');
  await page.getByRole('button', { name: '+ 일정 추가', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('[name=company]').fill(company);
  await dialog.locator('[name=role]').fill('편집');
  await dialog.locator('[type=date]').fill('2035-04-20');
  await page.route('**/api/v1/bootstrap', r => r.fulfill({status:503, json:{message:'일시적인 조회 오류'}}), { times: 2 });
  await dialog.getByRole('button', { name: '저장', exact: true }).evaluate(button => { button.click(); button.click(); });
  const retry = page.getByRole('button', { name: '목록 다시 불러오기' });
  await retry.click();
  await page.locator('.sync-state').filter({hasText:'목록을 불러오지 못했습니다.'}).waitFor({state:'attached'});
  await retry.click();
  await page.locator('.interview-row').filter({ hasText: company }).waitFor();
  assert.equal(await page.locator('.sync-state').textContent(), '목록 갱신 완료');
  assert.equal((await api('bootstrap')).interviews.filter(item => item.company === company).length, 1);
});

test('공고 본문 없이 저장, 필수 입력 검증과 같은 회사·직무인 공고의 초안 연결', async () => {
  const company = '가상초안', role = '편집';
  const other = await api('jobs', { company, role, url:'https://example.org/other', skills:[] });
  await page.goto(origin + '/?view=jobs');
  await page.getByRole('button', { name: '+ 공고 저장', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const submitJob = dialog.getByRole('button', { name: '공고 저장', exact: true });
  const name = dialog.locator('[name=company]'), url = dialog.locator('[name=url]');
  await name.fill('   ');
  await dialog.locator('[name=role]').fill(role);
  await submitJob.click();
  assert.match(await name.evaluate(el => el.validationMessage), /회사명/);
  await name.fill(company);
  await url.fill('example.org');
  await submitJob.click();
  assert.match(await url.evaluate(el => el.validationMessage), /https/);
  await url.fill('https://example.org/a');
  await submitJob.click();
  const write = dialog.getByRole('button', {name:'지원서 작성'});
  await write.waitFor();
  assert.ok((await write.boundingBox()).y < page.viewportSize().height);
  await write.click();
  await form().getByRole('button', { name: '취소' }).click();
  assert.equal((await applicationFor(company)).item, undefined);
  await page.goto(origin + '/?view=jobs&job=' + other.id);
  await write.click();
  assert.equal(await form().locator('[name=url]').inputValue(), other.url);
  await form().locator('[name=memo]').fill('지원 동기 초안');
  await save();
  await page.reload();
  await card(company).getByLabel('지원 수정').click();
  assert.equal(await form().locator('[name=memo]').inputValue(), '지원 동기 초안');
  const { applications } = await api('bootstrap');
  assert.equal(applications.find(a => a.jobId === other.id).status, '지원 준비');
});

test('면접 단계에서 회사·직무를 가져오고, 긴 메모를 휴대폰과 달력에서 다시 열기', async () => {
  const company = '가상면접테스트', role = '제품 기획';
  const record = await api('applications', { company, role, status:'전형 진행',
    processSteps:[{id:'test',name:'1차 면접',status:'예정',dateTbd:true,date:''}] });
  await page.goto(origin + '/?view=applications');
  await card(company).getByRole('button',{name:'면접 일정 추가'}).click();
  const dialog = page.getByRole('dialog');
  assert.equal(await dialog.locator('[name=jobId]').inputValue(),record.jobId);
  const date = new Date();
  date.setDate(date.getDate() + 1);
  const ymd = [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
  await dialog.locator('[type=date]').fill(ymd);
  await dialog.getByLabel('면접 일시 시', {exact:true}).selectOption('09');
  const memo = '준비물\nhttps://example.org/' + 'q'.repeat(100);
  await dialog.locator('[name=memo]').fill(memo);
  await dialog.getByRole('button',{name:'저장',exact:true}).click();
  await dialog.waitFor({state:'detached'});
  await page.reload();
  const row = page.locator('.interview-row').filter({hasText:company});
  assert.match(await row.innerText(), /D-1\b/);
  assert.deepEqual(await row.evaluate(el => {
    const edit = el.querySelector('.interview-actions button').getBoundingClientRect();
    return [el.scrollWidth <= el.clientWidth, edit.left >= 0 && edit.right <= innerWidth];
  }), [true,true]);
  await page.getByRole('button',{name:'달력 보기 →'}).click();
  await page.locator('.agenda-interview:visible').filter({hasText:company}).first().click();
  assert.equal(await dialog.locator('[name=memo]').inputValue(), memo);
  assert.equal(await dialog.locator('[name=role]').inputValue(), role);
  await dialog.locator('[name=memo]').fill('면접 복기');
  await dialog.getByRole('button',{name:'저장',exact:true}).click();
  await dialog.waitFor({state:'detached'});
  await page.goto(origin + '/?view=applications');
  assert.match(await card(company).locator('.app-card-next').innerText(), /09:00/);
  assert.equal((await applicationFor(company)).item.processSteps[0].date,'');
  const saved = (await api('bootstrap')).interviews.filter(item => item.company === company);
  assert.deepEqual(saved.map(item => [item.date,item.memo]), [[ymd + 'T09:00', '면접 복기']]);
});

test('마감이 다른 지원은 시계를 공유하고 검색으로 목록을 비우면 초읽기가 멈춤', async () => {
  // 서버가 저장하는 현지 날짜와 시각을 사용합니다.
  const local = hours => {
    const d = new Date(Date.now() + 3600000 * hours);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0,16);
  };
  for (const [name,hours] of [['가상시계A',3],['가상시계B',8],['가상시계C',72]]) {
    await api('applications', { company:name, role:'기획', deadline:local(hours) });
  }
  await page.addInitScript(() => {
    const start = window.setInterval, stop = window.clearInterval;
    const timers = new Set();
    window.activeSeconds = () => timers.size;
    window.setInterval = (fn,ms,...args) => {
      const id = start(fn,ms,...args);
      if (ms === 1000) timers.add(id);
      return id;
    };
    window.clearInterval = id => { timers.delete(id); stop(id); };
  });
  await page.goto(origin + '/?view=applications');
  const search = page.locator('.app-search input');
  await search.fill('가상시계');
  const first = card('가상시계A').locator('.deadline-timer b');
  const value = await first.innerText();
  assert.equal(await page.locator('.app-card .deadline-timer').count(), 2);
  assert.equal(await page.evaluate(() => window.activeSeconds()), 1);
  await page.waitForFunction(old => document.querySelector('.app-card .deadline-timer b')?.innerText !== old, value);
  await search.fill('검색결과가없는회사');
  await page.waitForFunction(() => window.activeSeconds() === 0);
});

test('빈 홈에서 공고 저장으로 시작해 지원 작성 후 검색·상태 조건을 한번에 해제', async () => {
  const workspace = await api('bootstrap');
  await page.route('**/api/v1/bootstrap', r => r.fulfill({ json:{ data:{
    ...workspace, jobs:[], applications:[], archivedApplications:[], interviews:[]
  } } }), { times:1 });
  await page.goto(origin);
  await page.locator('.onboarding-strip').getByRole('button',{name:'공고 저장',exact:true}).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('[name=company]').fill('가상첫홈');
  await dialog.locator('[name=role]').fill('기획');
  await dialog.getByRole('button',{name:'공고 저장',exact:true}).click();
  await dialog.getByRole('button',{name:'지원서 작성'}).click();
  await save();
  await card('가상첫홈').waitFor();
  await page.getByRole('tab',{name:/불합격/}).click();
  await page.locator('.app-search input').fill('없는회사명검색');
  await page.getByRole('button',{name:'전체 지원 보기'}).click();
  await card('가상첫홈').waitFor();
  assert.equal(await page.locator('.app-search input').inputValue(),'');
  assert.equal(new URL(page.url()).searchParams.has('status'),false);
});

test('저장 실패는 창 안에 표시하고 입력한 내용은 재시도까지 유지', async () => {
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 590 });
  try {
    await page.goto(origin + '/?view=applications');
    await page.getByRole('button', { name:'지원 추가', exact:true }).click();
    await form().locator('[name=company]').fill('가상재시도');
    await form().locator('[name=role]').fill('교육 기획');
    await form().locator('summary').filter({hasText:'참고 링크'}).click();
    await form().locator('[name=memo]').fill('작성한 초안');
    await page.route('**/api/v1/applications', r => r.fulfill({status:503, json:{message:'잠시 후 다시 시도하세요.'}}), {times:1});
    const submit = form().getByRole('button',{name:'저장',exact:true});
    await submit.click();
    const feedback = form().getByRole('alert');
    await feedback.waitFor();
    await page.waitForFunction(() => {
      const box = document.querySelector('.form-save-error')?.getBoundingClientRect();
      return box && box.top >= 0 && box.bottom <= document.querySelector('.application-modal-actions').getBoundingClientRect().top;
    });
    assert.match(await feedback.innerText(),/잠시 후/);
    assert.equal(await form().locator('[name=memo]').inputValue(),'작성한 초안');
    await feedback.getByRole('button',{name:'오류 닫기'}).click();
    assert.equal(await page.getByRole('alert').count(),0);
    await save();
    assert.equal((await applicationFor('가상재시도')).item.memo, '작성한 초안');
  } finally { await page.setViewportSize(size); }
});

test('기술 목록이 없는 옛 공고도 보관함과 상세 화면에서 열림', async () => {
  const company = '가상옛공고';
  const job = await api('jobs', { company, role:'편집' });
  await page.goto(origin + '/?view=jobs');
  await page.locator('.job-vault-card').filter({hasText:company}).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', {name:'지원서 작성'}).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('job'), job.id);
  assert.equal((await api('bootstrap')).jobs.find(item => item.id === job.id).skills, undefined);
});

test('회사나 직무가 없는 옛 공고가 있어도 면접을 열고 정상 공고를 선택할 수 있음', async () => {
  const data = await api('bootstrap');
  const jobs = [
    { id:'no-company', role:'편집' },
    { id:'no-role', company:'가상직무누락' },
    { id:'empty', company:null, role:'  ' },
    { id:'complete', company:'가상정상', role:'디자인' }
  ];
  const applications = jobs.map(job => ({ id:'a-' + job.id, jobId:job.id, status:'전형 진행' }));
  await page.route('**/api/v1/bootstrap', r => r.fulfill({json:{data:{
    ...data, jobs, applications, interviews:[], archivedApplications:[]
  }}}), {times:1});
  await page.goto(origin + '/?view=interviews');
  await page.getByRole('button', {name:'첫 일정 추가'}).click();
  const dialog = page.getByRole('dialog');
  assert.deepEqual(await dialog.locator('[name=jobId] option').allTextContents(), ['직접 입력','가상정상 · 디자인']);
  await dialog.locator('[name=jobId]').selectOption('complete');
  await dialog.getByRole('button', {name:'취소'}).click();
});

test('빠른 응답으로 다음 통과 버튼이 나타나도 연속 클릭으로 단계를 건너뛰지 않음', async () => {
  const company = '가상연속통과';
  const stages = ['서류 마감','과제','1차 면접','2차 면접','3차 면접','최종 면접'];
  const item = await api('applications', { company, role:'기획', status:'전형 진행',
    processSteps: stages.map((name,i) => ({id:'s'+i, name, status:i<2?'완료':'예정', dateTbd:true, date:''})) });
  await page.goto(origin + '/?view=applications');
  const button = card(company).locator('.advance-step');
  const writes = [];
  const track = req => {
    if (new URL(req.url()).pathname.endsWith('/applications/' + item.id + '/advance')) writes.push(req.postDataJSON().expectedStepId);
  };
  page.on('request', track);
  try {
    for (const [i,delay] of [100,250,400].entries()) {
      await button.click();
      await card(company).locator('.advance-step[title^="' + stages[i+3] + '"]').waitFor();
      // Playwright의 일반 click은 잠금이 풀릴 때까지 기다리므로 실제 연속 입력처럼 즉시 시도합니다.
      await button.evaluate((el,ms) => new Promise(resolve => setTimeout(() => { el.click(); resolve(); },ms)), delay);
      await card(company).locator('.advance-step:enabled').waitFor();
      assert.deepEqual(writes, ['s2','s3','s4'].slice(0,i+1));
      assert.equal((await applicationFor(company)).item.nextProcess, stages[i+3]);
    }
  } finally { page.off('request', track); }
});

test('구형 서버에서는 서류 결과를 버리는 경로로 재시도하지 않고 입력을 유지', async () => {
  const company = '가상서류호환';
  await page.goto(origin + '/?view=applications');
  await page.getByRole('button', { name:'지원 추가', exact:true }).click();
  await form().locator('[name=company]').fill(company);
  await form().locator('[name=role]').fill('편집');
  await form().locator('[name=status]').selectOption('결과 대기');
  await form().locator('summary').filter({hasText:'상세 전형'}).click();
  await form().locator('.document-result-field label').filter({hasText:'합격'}).click();
  const submit = form().getByRole('button', { name:'저장', exact:true });
  const path = '**/api/v1/applications/with-document-result';
  await page.route(path, r => r.fulfill({status:404, json:{code:'NOT_FOUND',message:'API 경로를 찾을 수 없습니다.'}}), {times:1});
  await submit.click();
  const feedback = form().getByRole('alert');
  assert.match(await feedback.innerText(), /서버 업데이트/);
  assert.equal(await form().locator('[name=company]').inputValue(), company);
  assert.equal(await form().locator('[name=documentResult]:checked').inputValue(), '합격');
  assert.equal((await api('bootstrap')).jobs.some(job => job.company === company), false);
  // 프록시가 구형 경로로 바꿔 전달해 201을 반환하더라도 성공으로 표시하지 않습니다.
  await page.route(path, r => r.fulfill({status:201, json:{data:{id:'partial'}}}), {times:1});
  await submit.click();
  await feedback.filter({hasText:'지원 목록'}).waitFor();
  assert.equal(await form().locator('[name=documentResult]:checked').inputValue(), '합격');
  await save();
  assert.equal((await applicationFor(company)).item.documentResult, '합격');
});

function plannerDate(days) {
  const date = new Date();
  date.setDate(date.getDate()+days);
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
}

async function openPlanner(jobs = [], applications = [], interviews = []) {
  const data = await api('bootstrap');
  await page.route('**/api/v1/bootstrap', route => route.fulfill({json:{data:{
    ...data, jobs, applications, interviews, archivedApplications:[]
  }}}), {times:1});
  await page.goto(origin);
  await page.locator('.today-planner').waitFor();
}

test('오늘 일정 · 처음에는 공고 저장과 직접 지원만 안내하고 허구의 일정은 표시하지 않음', async () => {
  await openPlanner();
  assert.equal(await page.locator('.today-row,.today-agenda button').count(), 0);
  assert.equal(await page.locator('.today-week button').count(), 7);
  await page.locator('.today-title').getByRole('button',{name:'지원 추가'}).click();
  await form().waitFor();
  assert.equal(await form().locator('[name=company]').inputValue(), '');
  await form().getByRole('button',{name:'취소'}).click();
});

test('오늘 일정 · 내일 면접은 오늘 건수에서 빼고 주간 일정에서 원래 기록을 열기', async () => {
  const interview = {id:'tomorrow',company:'가상다음날',role:'디자인',date:plannerDate(1)+'T14:00',type:'기술 면접',memo:'질문 세 가지'};
  await openPlanner([],[],[interview]);
  assert.equal(await page.locator('.today-row').count(), 0);
  assert.match(await page.locator('.today-empty').innerText(), /오늘은 등록된 할 일이 없어요/);
  await page.locator('.today-week button').nth(1).click();
  assert.equal(await page.locator('.today-row').count(), 1);
  await page.locator('.today-side').getByRole('button',{name:'오늘',exact:true}).click();
  assert.equal(await page.locator('.today-row').count(), 0);
  await page.locator('.today-agenda button').click();
  const dialog = page.getByRole('dialog');
  assert.equal(await dialog.locator('[name=memo]').inputValue(), interview.memo);
  await dialog.getByRole('button',{name:'취소'}).click();
});

test('오늘 일정 · 마감이 많아도 중복 없이 표시하고 같은 회사의 정확한 초안과 할 일로 이동', async () => {
  const today = plannerDate(0);
  const jobs = Array.from({length:11}, (_,i) => ({id:'job'+i,company:'가상여러공고'+i,role:'설계',deadline:today}));
  const applications = jobs.map((job,i) => ({id:'entry'+i,jobId:job.id,status:'지원 준비',memo:'지원동기 '+i,
    processSteps:[{id:'step'+i,name:'서류 마감',date:today,status:'예정'}]}));
  jobs[1].company = jobs[0].company;
  applications[0].processSteps[0].todos = [{id:'a',text:'초안 검토',done:true},{id:'b',text:'경험 정리',done:false}];
  applications[7].status = '불합격';
  applications[8].processSteps[0].status = '완료';
  applications[9].processSteps[0].status = '취소';
  applications[10].status = '전형 진행';
  await openPlanner(jobs, applications);
  assert.equal(await page.locator('.today-row').count(), 8);
  assert.equal(await page.locator('.today-tasks h2 b').innerText(), '7');
  assert.match(await page.locator('.today-row').last().innerText(), /초안 검토/);
  assert.match(await page.locator('.today-kicker').innerText(), /오늘 23:59 마감/);
  await page.locator('.today-focus').getByRole('button',{name:'이어 쓰기'}).click();
  await form().locator('[name=memo]').waitFor();
  assert.equal(await form().locator('[name=memo]').inputValue(), '지원동기 0');
  assert.equal(new URL(page.url()).searchParams.has('edit'), false);
  await form().getByRole('button',{name:'취소'}).click();
  await openPlanner(jobs, applications);
  await page.locator('.today-row').filter({hasText:'경험 정리'}).click();
  await form().getByRole('textbox', {name:'서류 마감 할 일'}).nth(1).waitFor();
  assert.equal(await form().getByRole('textbox', {name:'서류 마감 할 일'}).nth(1).inputValue(), '경험 정리');
  await form().getByRole('button',{name:'취소',exact:true}).click();
});

const guideJob = {id:'guide', company:'가상별빛연구소', role:'제품 개발', skills:[]};
const guideInterview = {id:'meeting', company:guideJob.company, role:guideJob.role, date:plannerDate(2)+'T14:30', type:'직무 인터뷰'};
const guideApp = {id:'sample', jobId:guideJob.id, status:'전형 진행', processSteps:[
  {id:'round',name:'1차 면접',status:'예정',date:'',dateTbd:true}
]};
async function guidePage(view, extra = {}) {
  const data = await api('bootstrap');
  await page.setViewportSize({width:1180,height:840});
  await page.route('**/api/v1/bootstrap', route => route.fulfill({json:{data:{
    ...data, jobs:[guideJob], applications:[guideApp], interviews:[guideInterview],
    archivedApplications:[], careerFacts:[], ...extra
  }}}), {times:1});
  await page.goto(origin+'/?view='+view);
}

function readCareer(workspace) {
  const mcp = require('./lib/folio-mcp').createMcp({callApi:async () => ({status:200, body:workspace})});
  const message = {jsonrpc:'2.0', id:1, method:'tools/call', params:{name:'folio_get_career'}};
  return mcp.handle([Buffer.from(JSON.stringify(message))], {}, {}, (_,code,body) => body.result.structuredContent);
}

test('안내서 1 · 검토함에서 확인한 프로젝트를 AI가 읽고 개인정보는 제외', async () => {
  await api('career-facts',{category:'project',title:'가상 프로젝트',status:'review'});
  await api('career-facts',{category:'project',title:'비공개 기록',status:'review',sensitive:true});
  await page.goto(origin+'/?view=career');
  await page.locator('.ci-review summary').click();
  const proposal=title=>page.locator('.ci-review .ci-document').filter({hasText:title});
  await proposal('가상 프로젝트').getByText('종류와 내용 확인').click();
  const form=page.getByRole('dialog');
  assert.equal(await form.getByRole('combobox',{name:'종류'}).inputValue(),'project');
  await form.getByLabel('프로젝트명 확인함').check();
  await form.getByRole('button',{name:'저장',exact:true}).click();
  await careerSaved();
  assert.equal(await proposal('가상 프로젝트').count(),0);
  assert.match(await proposal('비공개 기록').innerText(),/나만 보기/);
  assert.deepEqual(await proposal('비공개 기록').getByRole('button').allTextContents(),['안 쓸래요']);
  const workspace=await api('bootstrap');
  const visible=(await readCareer(workspace)).verifiedFacts;
  assert.equal(visible.filter(f=>f.title==='가상 프로젝트').length,1);
  assert.equal(visible.some(f=>f.title==='비공개 기록'),false);
  assert.equal(workspace.profile.projects.some(p=>p.name==='비공개 기록'),false);
  assert.ok(workspace.careerFacts.some(f=>f.title==='비공개 기록'&&f.sensitive));
});

test('안내서 2 · 지원서 변경을 취소하거나 버리기, 화면 이동과 새로고침', async () => {
  await guidePage('home');
  await page.locator('.nav').getByRole('button',{name:'지원 관리',exact:true}).click();
  await page.getByRole('button',{name:'지원 추가',exact:true}).click();
  const name = form().locator('[name=company]');
  await name.fill('가상 초안');
  const messages = [];
  const cancel = async dialog => { messages.push(dialog.type()); await dialog.dismiss(); };
  page.on('dialog', cancel);
  try {
    for (const leave of [
      () => page.locator('.modal-close').click(),
      () => form().getByRole('button',{name:'취소',exact:true}).click(),
      () => page.locator('.modal-backdrop').dispatchEvent('mousedown'),
      () => page.keyboard.press('Escape'),
      () => page.locator('.nav').getByRole('button',{name:'홈',exact:true}).evaluate(el => el.click()),
      async () => {
        const dialog = page.waitForEvent('dialog');
        await page.evaluate(() => history.back());
        await dialog;
        await page.waitForURL('**/*view=applications*');
      }
    ]) {
      await leave();
      assert.equal(messages.pop(),'confirm');
      assert.equal(await name.inputValue(),'가상 초안');
      assert.equal(new URL(page.url()).searchParams.get('view'),'applications');
    }
    await Promise.all([page.waitForEvent('dialog'), page.evaluate(() => location.reload())]);
    assert.equal(messages.pop(),'beforeunload');
    await name.fill('');
    await page.keyboard.press('Escape');
    await form().waitFor({state:'detached'});
    assert.deepEqual(messages,[]);
  } finally { page.off('dialog', cancel); }
  await card(guideJob.company).getByLabel('지원 수정').click();
  await form().locator('[name=considering]').check();
  page.once('dialog', d => d.accept());
  await page.keyboard.press('Escape');
  await form().waitFor({state:'detached'});
});

test('안내서 2 · 초안 원복과 전형 변경 구분', async () => {
  await guidePage('applications&edit=sample&section=memo');
  const memo = form().locator('[name=memo]');
  await memo.fill('아직 저장하지 않은 지원 동기');
  assert.equal(await leaveBlocked(),true);
  await memo.fill('');
  assert.equal(await leaveBlocked(),false);
  await form().locator('summary').filter({hasText:'상세 전형'}).click();
  await form().locator('.pstep-name').fill('2차 면접');
  assert.equal(await leaveBlocked(),true);
  await form().locator('.pstep-name').fill('1차 면접');
  assert.equal(await leaveBlocked(),false);
  await page.keyboard.press('Escape');
  await form().waitFor({state:'detached'});
});

test('안내서 3 · 지원 카드에 면접 일시 표시', async () => {
  await guidePage('applications', {interviews:[{...guideInterview,role:'디자인',date:plannerDate(1)+'T09:00'},guideInterview]});
  const cell = card(guideJob.company).locator('.app-card-next');
  await cell.waitFor();
  assert.match(await cell.innerText(), /14:30/);
});

test('안내서 3 · 같은 면접은 홈에 한 번, 다른 시간과 직무는 유지', async () => {
  const step = {...guideApp.processSteps[0], date:guideInterview.date, dateTbd:false};
  await openPlanner([guideJob],[{...guideApp,processSteps:[step]}],[guideInterview,
    {...guideInterview,id:'later',date:plannerDate(2)+'T17:00'},
    {...guideInterview,id:'other',role:'기획'}]);
  await page.locator('.today-week button').nth(2).click();
  assert.equal(await page.locator('.today-row').count(),3);
});

test('안내서 4 · 봇 미리보기와 JSON은 확인한 이력만 집계, 검토 중과 개인정보 제외', async () => {
  const before=await api('career-book');
  const row={id:'activity',kind:'activity',checked:['name'],values:{name:'가상 멘토링',org:'미확인 기관'}};
  const review={id:'proposal',status:'review',category:'project',title:'가상 과제',skills:[],sourceIds:[]};
  await page.route('**/api/v1/career-book',route=>route.fulfill({json:{data:{...before,
    book:{...before.book,entries:[row],plans:[],none:[]},facts:[review,{...review,id:'private',sensitive:true,title:'비공개'}]}}}),{times:1});
  await guidePage('career');
  await page.getByRole('button',{name:'봇에게 보일 정보'}).click();
  const modal=page.getByRole('dialog');
  assert.match(await modal.innerText(),/확인한 기록 1건/);
  assert.match(await modal.innerText(),/가상 멘토링/);
  assert.equal(await modal.getByText('검토 중인 정보 포함').count(),0);
  await modal.getByText('봇이 읽는 형식 보기').click();
  for(const toggle of ['연락처 · 전화와 이메일','봇이 허용된 칸도 요청할 때의 미리보기']){
    await modal.getByLabel(toggle).check();
    const payload=JSON.parse(await modal.locator('pre').textContent());
    assert.equal(payload.records.length,1);
    assert.deepEqual(payload.records[0].fields,{name:'가상 멘토링'});
    assert.doesNotMatch(JSON.stringify(payload),/비공개|가상 과제|미확인 기관/);
  }
  await modal.getByLabel('닫기').click();
});

test('안내서 5 · 달력 일정 제목의 가로 공간 유지', async () => {
  await guidePage('calendar');
  const title = page.locator('.calendar-list-panel .agenda-row strong').first();
  await title.waitFor();
  for (const width of [1024,1100,1152,1180,1181,1200,1280]) {
    await page.setViewportSize({width,height:840});
    const size = await title.evaluate(el => el.clientWidth);
    assert.ok(size >= 125, width+'px: '+size+'px');
  }
});

test('안내서 6 · 내보내기 응답 파일 이름은 한국 날짜', async () => {
  const response = await page.request.get(origin+'/api/v1/account/export');
  const date = new Date(response.headers().date);
  const day = new Date(date.getTime()+9*3600000).toISOString().slice(0,10);
  assert.equal(response.headers()['content-disposition'],'attachment; filename="folio-export-'+day+'.json"');
});

for (const failure of ['연결 끊김', '503']) {
  test('저장 실패 후 닫기 · ' + failure + ' 뒤 초안을 유지하고 재저장하면 경고 해제', async () => {
    const company = '가상 재저장 ' + failure;
    const {row, path} = await openProgressCard(company);
    const memo = '저장하지 못한 지원 동기';
    await editMemo(row, memo);
    await page.route(url => url.pathname === path, route => failure === '503'
      ? route.fulfill({status:503, json:{message:'잠시 후 다시 시도하세요.'}})
      : route.abort('internetdisconnected'), {times:1});
    await form().getByRole('button', {name:'저장',exact:true}).click();
    await form().getByRole('status').filter({hasText:'확인하지 못했습니다'}).waitFor();
    assert.equal((await applicationFor(company)).item.memo, '');
    const dialogs = [];
    const cancel = dialog => { dialogs.push(dialog.type()); return dialog.dismiss(); };
    page.on('dialog', cancel);
    try {
      await page.keyboard.press('Escape');
      assert.deepEqual(dialogs, ['confirm']);
      assert.equal(await form().locator('[name=memo]').inputValue(), memo);
      assert.equal(await leaveBlocked(), true);
      await save();
      assert.equal((await applicationFor(company)).item.memo, memo);
      assert.equal(await leaveBlocked(), false);
      await row.getByLabel('지원 수정').click();
      await page.keyboard.press('Escape');
      await form().waitFor({state:'detached'});
      assert.deepEqual(dialogs, ['confirm']);
    } finally { page.off('dialog', cancel); }
  });
}

test('옛 민감 이력 · 검토함에서 다시 확인하거나 검토해도 AI에 사본을 노출하지 않음', async t => {
  // Old editing endpoints are available only before the first career-book save.
  const context=page.context(),session=(await context.cookies(origin)).find(c=>c.name==='folio_session');
  await context.addCookies([{...session,value:'other'}]);
  t.after(()=>context.addCookies([session]));
  const title = '가상 비공개 연구';
  const project = {name:title, description:'사본에만 있는 내용', verified:true};
  const before = await api('bootstrap');
  await page.request.put(origin+'/api/v1/profile', {
    data:{projects:[...before.profile.projects,project]}, failOnStatusCode:true
  });
  const fact=await api('career-facts',{category:'project',title,sensitive:true,status:'excluded'});
  const visible=[];
  for(const status of ['excluded','verified','review']){
    if(status!=='excluded')await page.request.patch(origin+'/api/v1/career-facts/'+fact.id,{data:{status},failOnStatusCode:true});
    await page.goto(origin+'/?view=career');
    await careerSaved();
    await openSources();
    const sources=page.getByRole('dialog');
    await sources.getByText('이전 검토함 원문',{exact:false}).click();
    assert.match(await sources.innerText(),new RegExp(title));
    await sources.getByLabel('닫기').click();
    const data=await api('bootstrap');
    assert.ok(data.careerFacts.some(f=>f.title===title&&f.sensitive&&f.status===status));
    assert.deepEqual(data.profile.projects.at(-1),project);
    // The legacy projection must also filter the copy on installations with no new book yet.
    for(const source of [data,{...data,careerBook:require('./lib/career').migrate(data)}]){
      const facts=(await readCareer(source)).verifiedFacts;
      if(facts.some(f=>f.title===title||f.description===project.description))visible.push(status);
    }
  }
  assert.deepEqual(visible,[]);
});

test('면접 구분 · 같은 시각의 임원·실무 면접과 날짜만 같은 서로 다른 면접', async () => {
  const day = plannerDate(2);
  const steps = [
    {...guideApp.processSteps[0], name:'임원 면접',date:guideInterview.date,dateTbd:false},
    {id:'day', name:'1차 면접',status:'예정',date:day,timeTbd:true}
  ];
  await openPlanner([guideJob],[{...guideApp,processSteps:steps}],[
    {...guideInterview,type:'실무 면접'}, {...guideInterview,id:'day',type:'기술 면접',date:day}
  ]);
  await page.locator('.today-week button').nth(2).click();
  assert.equal(await page.locator('.today-row').count(),4);
});

test('저장 실패 후 닫기 · 다른 지원의 별표 저장이 끊겨도 새 지원서 보호', async () => {
  const {row,path} = await openProgressCard('가상 별표');
  const release = Promise.withResolvers();
  await page.route(url => url.pathname === path, async route => {
    await release.promise;
    await route.abort('connectionreset');
  }, {times:1});
  try {
    await row.locator('.pin').click();
    await page.getByRole('button',{name:'지원 추가',exact:true}).click();
    await form().locator('[name=company]').fill('가상 작성 중');
  } finally { release.resolve(); }
  await page.locator('.sync-state').filter({hasText:'저장 여부 확인 필요'}).waitFor({state:'attached'});
  assert.equal(await leaveBlocked(),true);
  page.once('dialog', dialog => dialog.accept());
  await page.keyboard.press('Escape');
  await form().waitFor({state:'detached'});
});

test('면접 구분 · 임원 면접 날짜를 실무 면접으로 채우지 않음', async () => {
  const step = {...guideApp.processSteps[0],name:'임원 면접'};
  await guidePage('applications', {
    applications:[{...guideApp,processSteps:[step]}],
    interviews:[{...guideInterview,type:'실무 면접'}]
  });
  assert.match(await card(guideJob.company).locator('.app-card-next').innerText(), /날짜 미정/);
});

const vaultCard = company => page.locator('.job-vault-card').filter({hasText:company});
const deleteDialog = () => page.getByRole('dialog',{name:'공고 삭제',exact:true});
const deleteButton = scope => scope.getByRole('button',{name:'삭제',exact:true});
async function deletionShot(name) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (process.env.FOLIO_SHOTS) {
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await page.screenshot({path:path.join(process.env.FOLIO_SHOTS,name+'.jpg'),quality:82});
  }
}

test('공고 삭제 · 390px 관심에서 바로 취소·삭제, 새로고침과 추천 재전송', async () => {
  const raw={company:'가상은하',title:'플랫폼 개발자',url:'https://example.org/galaxy'};
  const posting=await api('discovery/postings',raw);
  const {job}=await api('discovery/postings/'+posting.id+'/decision',{decision:'registered'});
  await page.setViewportSize({width:390,height:844});
  await page.goto(origin+'/?view=applications');
  const row=card(raw.company);
  await row.waitFor();
  await row.evaluate(el=>el.scrollIntoView({block:'center'}));
  await deletionShot('phone-interest');
  await deleteButton(row).click();
  const modal=deleteDialog();
  await modal.getByText(/되돌릴 수 없/).waitFor();
  for (const part of [raw.company,raw.title,'관심 1건','추천 공고 1건']) assert.ok((await modal.innerText()).includes(part),part);
  await deletionShot('phone-confirm');
  await modal.getByRole('button',{name:'취소'}).click();
  assert.ok((await api('bootstrap')).jobs.some(j=>j.id===job.id));
  await deleteButton(row).click();
  await deleteButton(modal).click();
  await row.waitFor({state:'detached'});
  assert.equal((await page.request.post(origin+'/api/v1/discovery/postings',{data:raw})).status(),409);
  await page.reload();
  await page.getByRole('button',{name:'지원 추가',exact:true}).waitFor();
  assert.equal(await row.count(),0);
  const data=await api('bootstrap');
  assert.ok(!data.discovery.items.some(item=>item.id===posting.id));
  assert.ok(!data.jobs.some(j=>j.id===job.id));
  await page.goto(origin+'/?view=recommendations');
  await page.getByRole('button',{name:'+ 공고 추가',exact:true}).first().click();
  const add=page.getByRole('dialog',{name:'추천 공고 추가'});
  await add.getByLabel('회사명').fill(raw.company);
  await add.getByRole('textbox',{name:'공고 제목 (필수)'}).fill(raw.title);
  await add.getByRole('textbox',{name:'공고 URL (필수)'}).fill(raw.url);
  await add.getByRole('button',{name:'공고 추가',exact:true}).click();
  await page.getByRole('dialog',{name:raw.title,exact:true}).waitFor();
  const restored=await api('bootstrap');
  assert.ok(restored.discovery.items.some(p=>p.url===raw.url && p.id!==posting.id));
  assert.ok(!restored.applications.some(a=>a.jobId===job.id));
});

test('공고 삭제 · PC 보관 표시와 필터, 카드와 상세에서 확인, 별도 면접 보존', async () => {
  const company='가상물결', role='서비스 기획';
  const item=await api('applications',{company,role,status:'관심',memo:'기획 메모'});
  const interview=await api('interviews',{company,role,date:'2099-02-10',type:'기술 면접'});
  await page.request.delete(origin+'/api/v1/applications/'+item.id,{failOnStatusCode:true});
  await page.setViewportSize({width:1440,height:900});
  await page.goto(origin+'/?view=jobs');
  const row=vaultCard(company);
  assert.equal(await row.locator('.job-status').innerText(),'보관됨');
  const filter=page.getByLabel('공고 지원 상태 필터');
  await filter.selectOption('관심');
  assert.equal(await row.count(),0);
  await filter.selectOption('보관됨');
  await row.waitFor();
  await deletionShot('pc-vault');
  await deleteButton(row).click();
  await deleteDialog().getByText(/보관된 지원 1건/).waitFor();
  await page.keyboard.press('Escape');
  await row.getByText(company,{exact:true}).click();
  await deleteButton(page.locator('.job-workspace')).click();
  await deleteDialog().getByText(/되돌릴 수 없/).waitFor();
  await deletionShot('pc-confirm');
  await deleteButton(deleteDialog()).click();
  await row.waitFor({state:'detached'});
  await page.waitForURL(url=>!url.searchParams.has('job'));
  const data=await api('bootstrap');
  assert.ok(!data.archivedApplications.some(a=>a.id===item.id));
  assert.ok(data.interviews.some(i=>i.id===interview.id));
});

test('공고 삭제 · 진행 중인 지원 및 첨부 보호와 독립 공고 삭제', async () => {
  const company='가상연구소', role='연구원';
  const app=await api('applications',{company,role,status:'지원 준비'});
  const linked=await api('jobs',{company:'가상도서관',role,skills:[],attachmentIds:['sample']});
  const free=await api('jobs',{company:'가상초원',role,skills:[]});
  await page.goto(origin+'/?view=jobs');
  for(const [name,hint] of [[company,/보관함으로 이동/],[linked.company,/첨부 파일/]]){
    await deleteButton(vaultCard(name)).click();
    await deleteDialog().getByText(hint).waitFor();
    assert.equal(await deleteButton(deleteDialog()).count(),0);
    await page.keyboard.press('Escape');
  }
  await deleteButton(vaultCard(free.company)).click();
  await deleteButton(deleteDialog()).click();
  await vaultCard(free.company).waitFor({state:'detached'});
  const data=await api('bootstrap');
  assert.ok(data.applications.some(a=>a.id===app.id));
  assert.ok(data.jobs.some(j=>j.id===linked.id));
  assert.ok(!data.jobs.some(j=>j.id===free.id));
});


test('공고 삭제 · 확인창을 열고 다른 계정으로 바뀌면 삭제하지 않음', async () => {
  const job=await api('jobs',{company:'가상열기구',role:'설계',skills:[]});
  await page.goto(origin+'/?view=jobs');
  await deleteButton(vaultCard(job.company)).click();
  await deleteButton(deleteDialog()).waitFor();
  const context=page.context(), session=(await context.cookies(origin)).find(c=>c.name==='folio_session');
  try {
    await context.addCookies([{...session,value:'other'}]);
    await deleteButton(deleteDialog()).click();
    await deleteDialog().getByRole('alert').filter({hasText:'공고를 찾을 수 없습니다'}).waitFor();
    assert.equal(await deleteButton(deleteDialog()).count(),0);
  } finally {
    await context.addCookies([session]);
  }
  assert.ok((await api('bootstrap')).jobs.some(j=>j.id===job.id));
});

test('공고 삭제 · 이전 문서의 연결 해제를 알리고 본문과 제목 유지', async () => {
  const context=page.context(), session=(await context.cookies(origin)).find(c=>c.name==='folio_session');
  try {
    await context.addCookies([{...session,value:'other'}]);
    await page.goto(origin+'/?view=jobs');
    const row=vaultCard('가상서점');
    await deleteButton(row).click();
    await deleteDialog().getByText(/지원 문서 1건은 연결만/).waitFor();
    await deleteButton(deleteDialog()).click();
    await row.waitFor({state:'detached'});
    assert.deepEqual((await api('bootstrap')).docs,[{id:'old-doc',title:'과거 지원서',content:'보존할 글'}]);
  } finally {
    await context.addCookies([session]);
  }
});

test('삭제 보완 · 옛 서버의 경로 없음은 업데이트 안내로 표시', async () => {
  const job = await api('jobs',{company:'가상구름길',role:'설계',skills:[]});
  await page.goto(origin+'/?view=jobs');
  const row = vaultCard(job.company);
  const missing = route => route.fulfill({status:404,json:{code:'NOT_FOUND',message:'API 경로를 찾을 수 없습니다.'}});
  for (const preview of [true,false]) {
    const path = '**/api/v1/jobs/'+job.id+(preview ? '/deletion' : '');
    await page.route(path,missing);
    try {
      await deleteButton(row).click();
      if (!preview) await deleteButton(deleteDialog()).click();
      assert.match(await deleteDialog().getByRole('alert').innerText(), /서버가 아직 업데이트되지 않았어요/);
      assert.equal(await deleteButton(deleteDialog()).count(),0);
      await page.keyboard.press('Escape');
      assert.ok(await row.isVisible());
    } finally { await page.unroute(path,missing); }
  }
  assert.ok((await api('bootstrap')).jobs.some(j=>j.id===job.id));
});

for (const stage of ['확인 전','확인 후','삭제 응답 유실']) {
  test('삭제 보완 · '+stage+'에 사라진 공고의 목록 자동 갱신', async () => {
    const job = await api('jobs',{company:'가상등대 '+stage,role:'운영',skills:[]});
    await page.goto(origin+'/?view=jobs');
    const row = vaultCard(job.company);
    await row.waitFor();
    const path = 'jobs/'+job.id;
    if (stage !== '확인 전') {
      await deleteButton(row).click();
      await deleteButton(deleteDialog()).waitFor();
    }
    if (stage === '삭제 응답 유실') {
      await page.route('**/api/v1/'+path,async route=>{
        assert.equal((await route.fetch()).status(),204);
        await route.abort('connectionreset');
      },{times:1});
    } else {
      const {version} = await api(path+'/deletion');
      await page.request.delete(origin+'/api/v1/'+path,{data:{version},failOnStatusCode:true});
    }
    const other = await api('jobs',{company:'가상새별 '+stage,role:'기획',skills:[]});
    await deleteButton(stage === '확인 전' ? row : deleteDialog()).click();
    await vaultCard(other.company).waitFor();
    assert.equal(await row.count(),0);
    assert.equal(await deleteDialog().count(),0);
  });
}

test('삭제 보완 · 390px 공고보관함 삭제 버튼 높이 40px 이상', async () => {
  const job = await api('jobs',{company:'가상가로수',role:'편집',skills:[]});
  await page.setViewportSize({width:390,height:844});
  await page.goto(origin+'/?view=jobs');
  const button = deleteButton(vaultCard(job.company));
  await button.waitFor();
  const {height} = await button.boundingBox();
  assert.ok(height>=40, '삭제 버튼 높이 '+height+'px');
});

test('삭제 보완 · 요청이 서버에 닿지 않으면 목록만 갱신하고 공고 유지', async () => {
  const job = await api('jobs',{company:'가상해안길',role:'기획',skills:[]});
  await page.goto(origin+'/?view=jobs');
  const row = vaultCard(job.company);
  await deleteButton(row).click();
  await deleteButton(deleteDialog()).waitFor();
  const other = await api('jobs',{company:'가상보름달',role:'설계',skills:[]});
  const path = '**/api/v1/jobs/'+job.id;
  let requests = 0;
  const abort = route => { requests++; return route.abort('connectionreset'); };
  await page.route(path,abort);
  try {
    await deleteButton(deleteDialog()).click();
    await deleteDialog().getByRole('alert').waitFor();
    await vaultCard(other.company).waitFor();
    assert.ok(await row.isVisible());
    assert.equal(requests,1);
    assert.ok((await api('bootstrap')).jobs.some(j=>j.id===job.id));
  } finally { await page.unroute(path,abort); }
});

test('삭제 보완 · 닫은 확인창의 늦은 목록 갱신이 다른 공고의 편집을 닫지 않음', async () => {
  const gone = await api('jobs',{company:'가상노을',role:'기획',skills:[]});
  const other = await api('jobs',{company:'가상단풍',role:'개발',skills:[]});
  await page.goto(origin+'/?view=jobs');
  const row = vaultCard(gone.company);
  await row.getByText(gone.company,{exact:true}).click();
  const path = 'jobs/'+gone.id;
  const {version} = await api(path+'/deletion');
  await page.request.delete(origin+'/api/v1/'+path,{data:{version},failOnStatusCode:true});

  const editor = page.locator('.job-overview-edit');
  await duringSave('/api/v1/bootstrap', () => deleteButton(page.locator('.job-workspace')).click(), async () => {
    await deleteDialog().getByRole('button',{name:'취소'}).click();
    await page.getByRole('button',{name:'← 공고 목록'}).click();
    await vaultCard(other.company).getByText(other.company,{exact:true}).click();
    await page.getByRole('button',{name:'공고 편집',exact:true}).click();
    await editor.getByLabel('회사명').fill('');
    await editor.getByLabel('공고 내용').fill('아직 저장할 수 없는 초안');
  });
  await row.waitFor({state:'detached'});
  assert.equal(new URL(page.url()).searchParams.get('job'),other.id);
  assert.equal(await editor.getByLabel('공고 내용').inputValue(),'아직 저장할 수 없는 초안');
});

test('390px 추천 · 다른 기기가 먼저 거절하면 관심 저장을 멈추고 이유를 직접 수정할 수 있다', async()=>{
  await page.setViewportSize({width:390,height:844});
  const item=await api('discovery/postings',{company:'가상달숲',title:'편집자',url:'https://example.org/moon-forest',deadline:'2099-12-30'});
  const path='discovery/postings/'+item.id+'/decision';
  const read=async()=>(await api('discovery/status')).items.find(p=>p.id===item.id);
  const [status]=await Promise.all([
    page.waitForResponse(r=>r.url().endsWith('/discovery/status')),
    page.goto(origin+'/?view=recommendations')
  ]);
  await status.finished();
  const saveInterest=page.getByRole('button',{name:'가상달숲 · 편집자 관심 저장',exact:true});
  await saveInterest.waitFor();
  const {posting}=await api(path,{decision:'rejected',reasons:['근무 지역'],note:'통근 시간'});
  const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith(path)),saveInterest.click()]);
  assert.equal(response.status(),409);
  await page.locator('.discovery-notice.error').filter({hasText:'다른 기기에서 거절했어요'}).waitFor();
  assert.equal(await page.getByRole('alert').filter({hasText:'다른 기기에서 거절했어요'}).count(),1);
  assert.deepEqual((await read()).decision,posting.decision);
  assert.equal((await read()).applicationId,'');
  await page.getByRole('button',{name:/^거절함/}).first().click();
  const row=page.locator('.rl-item').filter({hasText:item.company});
  await row.locator('.rl-main').click();
  await page.getByRole('button',{name:'이유 수정',exact:true}).click();
  const form=page.locator('.decision-form');
  assert.equal(await form.getByLabel('자세한 이유').inputValue(),'통근 시간');
  await form.getByRole('button',{name:'근무 지역',pressed:true}).click();
  await form.getByLabel('자세한 이유').fill('');
  await form.getByRole('button',{name:'수정 저장'}).click();
  await form.waitFor({state:'detached'});
  const updated=await read();
  assert.deepEqual([updated.hidden,updated.decision.reasons,updated.decision.note],[true,[],'']);
  await row.getByRole('button',{name:'거절 취소'}).click();
  await row.waitFor({state:'detached'});
  await page.locator('.discovery-tabs button').first().click();
  await saveInterest.click();
  await saveInterest.waitFor({state:'detached'});
  assert.ok((await read()).applicationId);
});

test('홈에서 거절한 뒤 다른 기기가 이유를 바꾸면 예전 되돌리기로 지우지 않는다',async()=>{
  const item=await api('discovery/postings',{company:'가상아침',title:'기획자',url:'https://example.org/fictional-sun',deadline:'2099-11-30'});
  await page.goto(origin+'/?view=home');
  const home=page.locator('.home-recommendations');
  await home.getByRole('button',{name:'가상아침 · 기획자 거절'}).click();
  await page.getByRole('button',{name:'거절하기',exact:true}).click();
  const undo=home.getByRole('button',{name:'되돌리기'});
  await undo.waitFor();
  const {posting}=await api('discovery/postings/'+item.id+'/decision',{decision:'rejected',note:'다른 기기의 의견'});
  await undo.click();
  await home.getByRole('alert').filter({hasText:'다른 기기에서 공고'}).waitFor();
  const current=(await api('discovery/status')).items.find(p=>p.id===item.id);
  assert.equal(current.hidden,true);
  assert.deepEqual(current.decision,posting.decision);
  assert.equal(await undo.count(),0);
});

test('이미 연 이유 수정 창에서는 다른 기기의 새 이유를 지우지 않고 입력한 글도 남긴다',async()=>{
  const item=await api('discovery/postings',{company:'가상호수',title:'번역',url:'https://example.org/fictional-lake'});
  const path='discovery/postings/'+item.id+'/decision';
  await api(path,{decision:'registered',reasons:['맞춤 이유'],note:'기존 내용'});
  await page.goto(origin+'/?view=recommendations&posting='+item.id);
  await page.getByRole('button',{name:'이유 수정',exact:true}).click();
  const form=page.locator('.decision-form');
  await form.getByRole('button',{name:'맞춤 이유',pressed:true}).click();
  await form.getByLabel('자세한 이유').fill('내가 고친 내용');
  const {posting}=await api(path,{decision:'registered',note:'다른 기기의 내용'});
  await form.getByRole('button',{name:'수정 저장'}).click();
  await form.getByRole('alert').filter({hasText:'다른 기기에서 공고'}).waitFor();
  assert.equal(await form.getByLabel('자세한 이유').inputValue(),'내가 고친 내용');
  assert.deepEqual((await api('discovery/status')).items.find(p=>p.id===item.id).decision,posting.decision);
});

test('390px 추천 · 다른 기기가 같은 관심을 저장했다면 기존 지원 하나로 이어진다',async()=>{
  await page.setViewportSize({width:390,height:844});
  const item=await api('discovery/postings',{company:'모의들꽃',title:'설계',url:'https://example.org/flower',deadline:'2099-12-30'});
  const path='discovery/postings/'+item.id+'/decision';
  await page.goto(origin+'/?view=recommendations');
  const button=page.getByRole('button',{name:'모의들꽃 · 설계 관심 저장',exact:true});
  await button.waitFor();
  const first=await api(path,{decision:'registered',reasons:['거리'],note:'먼저 저장'});
  const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith(path)),button.click()]);
  assert.equal(response.status(),200);
  assert.deepEqual((await response.json()).data,first);
  const notice=page.locator('.discovery-notice').filter({hasText:'지원서 작성'});
  await notice.getByRole('button',{name:'지원서 작성'}).click();
  await form().waitFor();
  assert.equal(await form().locator('[name=memo]').inputValue(),'거리 · 먼저 저장');
  assert.deepEqual((await api('bootstrap')).applications.filter(a=>a.jobId===first.job.id),[first.application]);
});
