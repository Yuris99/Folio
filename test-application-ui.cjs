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
  server = spawn(process.execPath, ['server.js'], {
    cwd: __dirname, stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, FOLIO_DATA_DIR: dir, PORT: String(port), NODE_ENV: 'development',
      APP_ORIGIN: origin, FOLIO_TEST: '1', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '',
      FOLIO_ATTACHMENT_LIMIT_BYTES: '1000', FOLIO_WORKSPACE_LIMIT_BYTES: '20000000' }
  });
  const [ready] = await once(server.stdout, 'data', { signal: AbortSignal.timeout(10000) });
  assert.match(String(ready), /Folio is running/);
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    blocked.push(url.origin);
    return route.abort();
  });
  await page.routeWebSocket('**/*', socket => {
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
  assert.equal(await card(company).getByRole('button', { name: /다음 단계/ }).count(), 1);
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
  await page.getByRole('button', { name: '지원 건 만들기' }).click();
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

test('커리어 원본은 그대로 보관하고 직접 등록한 항목만 수정하고 확인', async () => {
  await page.goto(origin + '/?view=career');
  await page.getByRole('button', { name: /자료 보관함/ }).click();
  const pdf = Buffer.from('%PDF-1.4\nSample\n%%EOF');
  await page.locator('.source-actions input[type=file]').setInputFiles({
    name:'한도 확인.pdf',mimeType:'application/pdf',buffer:Buffer.concat([pdf,Buffer.alloc(1000)])
  });
  await page.getByRole('alert').filter({hasText:/첨부.*용량/}).waitFor();
  assert.equal((await api('bootstrap')).careerSources.length,0);
  await page.locator('.source-actions input[type=file]').setInputFiles({
    name: '모의 이력서.pdf', mimeType: 'application/pdf', buffer: pdf
  });
  await page.getByText('모의 이력서.pdf', { exact: true }).waitFor();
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
  await dialog.waitFor({ state: 'detached' });
  await page.reload();
  await page.getByRole('button', { name: /자료 보관함/ }).click();
  await page.locator('.source-card').filter({ hasText: '작업 기록' }).getByText('열기').click();
  assert.equal(await dialog.getByLabel('원문').inputValue(), original);
  await dialog.getByRole('button', { name: '닫기' }).click();
  const data = await api('bootstrap');
  assert.equal(data.careerSources.length, 2);
  assert.deepEqual(data.careerFacts, []);
  const file = data.careerSources.find(source => source.attachmentId);
  assert.deepEqual(await (await page.request.get(origin + '/api/v1/files/' + file.attachmentId)).body(), pdf);

  await page.locator('.vault-overview').getByText('내 커리어').click();
  await page.getByRole('button', { name: /가져온 정보 검토함/ }).click();
  await page.getByRole('button', { name: '정보 직접 추가' }).click();
  await dialog.locator('[name=title]').fill('검색 화면');
  await dialog.getByLabel('작업 기록').check();
  await dialog.getByRole('button', { name: '저장' }).click();
  await page.locator('.fact-card').getByText('수정').click();
  await dialog.locator('[name=title]').fill('검색 화면 개선');
  await dialog.locator('[name=status]').selectOption('verified');
  await dialog.getByRole('button', { name: '저장' }).click();
  await page.locator('.fact-card').getByText('확인 완료', { exact: true }).waitFor();
  const saved = await api('bootstrap');
  assert.deepEqual(saved.careerFacts.map(f => [f.title, f.status, f.sourceIds]),
    [['검색 화면 개선', 'verified', [data.careerSources.find(source => source.rawText).id]]]);
});
