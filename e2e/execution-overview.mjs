// Against the existing dev server. All session data and agent events are local fixtures.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const base = process.env.E2E_BASE_URL || 'http://127.0.0.1:30141';
const out = 'test-results/execution-overview';
await mkdir(out, {recursive:true});
const cwd = '/fixture/Orbit Web';
const modified = new Date().toISOString();
const sessions = ['root', 'other', 'child'].map((id, i) => ({
  id, name: ['登录模块重构', '项目说明', '验证登录流程'][i], cwd, modified, created: modified,
  path:`${cwd}/${id}.jsonl`, firstMessage:'Example', messageCount:2, workspaceKind:'project',
  ...(id === 'root' ? {branch:'refactor/login'} : {}),
  ...(id === 'child' ? {relation:{kind:'subagent', parentSessionId:'root', profile:'review', description:'检查会话管理逻辑', status:'completed'}} : {}),
}));
const messages = [{role:'user',content:'分析登录流程并验证变更。'},
  {role:'assistant',model:'fixture',provider:'test',content:[{type:'toolCall',toolCallId:'p',toolName:'update_plan',input:{plan:[{step:'分析登录流程',status:'completed'},{step:'运行测试',status:'in_progress'}]}}]},
  {role:'toolResult',toolCallId:'p',toolName:'update_plan',content:[{type:'text',text:'OK'}],durationMs:40},
  {role:'assistant',model:'fixture',provider:'test',content:[{type:'toolCall',toolCallId:'r',toolName:'read',input:{path:'auth.ts'}}]},
  {role:'toolResult',toolCallId:'r',toolName:'read',content:[{type:'text',text:'OK'}],durationMs:129},
  {role:'assistant',model:'fixture',provider:'test',content:[{type:'toolCall',toolCallId:'w',toolName:'edit',input:{path:'auth.ts',oldText:'false',newText:'true'}}]},
  {role:'toolResult',toolName:'edit',toolCallId:'w',content:[{type:'text',text:'OK'}]}];
const usage = { input: 100, output: 50, cacheRead: 0, cacheWrite: 0, cost: { total: 0.02 } };
const reviewHistory = [
  { role: 'user', content: '更新登录模块和测试。', timestamp: 1000 },
  { role: 'assistant', model: 'fixture', provider: 'test', usage, content: ['auth.ts', 'auth.test.ts'].map(path =>
    ({ type: 'toolCall', toolName: 'write', toolCallId: path, input: { path, content: 'export const ok = true;' } })) },
  ...['auth.ts', 'auth.test.ts'].map(path => ({ role: 'toolResult', toolName: 'write', toolCallId: path, content: [{ type: 'text', text: 'OK' }] })),
  { role: 'assistant', model: 'fixture', provider: 'test', usage: {...usage,cost:{total:0.01}}, content:[
    { type:'toolCall', toolName:'bash', toolCallId:'verify', input:{command:'node --test'} },
  ] },
  { role:'toolResult',toolName:'bash',toolCallId:'verify',content:[{type:'text',text:'# tests 24\n# suites 2\n# pass 23\n# fail 0\n# cancelled 0\n# skipped 1\n# todo 0\n# duration_ms 504.1'}] },
  { role: 'assistant', model: 'fixture', provider: 'test', usage, timestamp: 8000, durationMs: 1000, stopReason: 'stop',
    content: [{ type: 'text', text: '已更新登录模块和测试文件。' }] },
];
const browser = await chromium.launch({channel:process.env.E2E_BROWSER_CHANNEL});
try {
  for (const [width,theme] of [[1360,'light'],[390,'dark']]) {
    const page = await browser.newPage({viewport:{width,height:820},locale:'zh-CN',colorScheme:theme});
    page.setDefaultTimeout(10000);
    const errors=[];
    page.on('pageerror', e=>errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem('pi-locale','zh-CN');
      window.EventSource = class extends EventTarget {
        readyState=1;
        close(){this.readyState=2;}
        constructor(url){
          super();
          if (!url.includes('/agent/root/events')) return;
          window.emitAgent = event => this.onmessage?.(new MessageEvent('message',{data:JSON.stringify(event)}));
          queueMicrotask(()=>window.emitAgent({type:'connected',sessionId:'root',running:false}));
        }
      };
    });
    let review = false;
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      const info = sessions.find(s=>path === '/api/sessions/'+s.id);
      const history = info?.id === 'root' ? (review ? reviewHistory : messages) : [{role:'user',content:'另一条会话'}];
      if (path.startsWith('/api/files/')) return route.fulfill({json:{content:'export const ok = true;',size:23,truncated:false}});
      if (path === '/api/git/diff') {
        const file = new URL(route.request().url()).searchParams.get('path');
        return route.fulfill({json: file === `${cwd}/auth.ts` ? {supported:true,status:'modified',
          patch:'--- a/auth.ts\n+++ b/auth.ts\n@@ -1 +1 @@\n-export const ok = false;\n+export const ok = true;\n'} : {supported:false}});
      }
      const json = path === '/api/sessions' ? {sessions,sessionListVersion:1,runningSessionIds:[],waitingTaskSessionIds:['other']}
        : path === '/api/sessions/ui-state' ? {state:{version:1,revision:0,sessions:{},projects:{}}}
        : info ? {info,sessionId:info.id,filePath:info.path,tree:[],leafId:null,context:{messages:history,entryIds:history.map((_,i)=>String(i)),oldestEntryId:'0',hasMore:false,thinkingLevel:'off',model:null}}
        : path === '/api/models' ? {models:{},modelList:[]}
        : path === '/api/worktrees' ? {worktrees:[]}
        : path === '/api/scheduled-tasks' ? {tasks:[]}
        : path === '/api/chat-workspace' ? {cwd:'/fixture/chat'} : {running:false};
      return route.fulfill({json});
    });
    await page.goto(base+'/?session=root');
    const more = page.locator('.app-topbar-more-trigger');
    const shortcut = page.locator('.workbench-overview-toggle');
    const separator = page.locator('[data-resize-handle="right-panel"]');
    if (width > 640) {
      await page.locator('.workbench-branch').getByText('refactor/login').waitFor();
      await page.locator('.app-topbar-title small').getByText('Orbit Web').waitFor();
      await shortcut.click();
      await page.locator('.execution-overview').waitFor();
      assert.equal(await shortcut.getAttribute('aria-pressed'),'true');
      assert.equal(await separator.getAttribute('aria-valuenow'),'360');
      await separator.press('ArrowLeft');
      assert.equal(await separator.getAttribute('aria-valuenow'),'372');
      assert.equal(await page.evaluate(()=>localStorage.getItem('pi-right-panel-width')),null);
      await shortcut.click();
      await page.locator('.execution-overview').waitFor({state:'detached'});
      assert.equal(await shortcut.getAttribute('aria-pressed'),'false');
    }
    await more.click();
    const menu = page.locator('.app-topbar-more-menu');
    await menu.getByRole('menuitem',{name:/执行概览/}).hover();
    await menu.screenshot({path:`${out}/menu-${theme}.png`});
    await menu.getByRole('menuitem',{name:/执行概览/}).click();
    const panel=page.locator('.execution-overview');
    await panel.getByText('分析登录流程',{exact:true}).waitFor();
    await page.evaluate(()=>{
      window.emitAgent({type:'agent_start'});
      window.emitAgent({type:'tool_execution_start',toolName:'bash',toolCallId:'b'});
    });
    await panel.locator('code').filter({hasText:'bash'}).waitFor();
    assert.equal(await panel.locator('code').count(),4);
    assert.equal(await panel.locator('.execution-plan-meter [data-state=completed]').count(),1);
    assert.equal(await panel.locator('.execution-plan-meter [data-state=in_progress]').count(),1);
    const label = panel.locator('.execution-file-path').filter({hasText:'auth.ts'});
    await label.waitFor();
    assert.ok(await label.evaluate(el => {
      const icon = el.previousElementSibling.getBoundingClientRect();
      const gap = el.getBoundingClientRect().left - icon.right;
      return icon.width <= 18 && gap >= 0 && gap <= 8;
    }), 'file icon keeps its intrinsic size beside the path');
    if (width > 640) {
      assert.equal(await separator.getAttribute('aria-valuenow'),'372');
      await separator.press('Enter');
      await page.waitForFunction(()=>Math.abs(document.getElementById('file-panel').offsetWidth-360)<=1);
    }
    await page.screenshot({path:`${out}/workspace-${theme}.png`,animations:'disabled'});
    assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await panel.screenshot({path:`${out}/${theme}-${width}.png`,animations:'disabled'});
    await panel.locator('.execution-child').click();
    await panel.waitFor({state:'detached'});
    await page.getByText('另一条会话',{exact:true}).first().waitFor();
    await more.click();
    await menu.getByRole('menuitem',{name:/执行概览/}).click();
    await panel.getByText('尚无工具调用记录。').waitFor();
    assert.equal(await panel.locator('code, .execution-child').count(),0);
    assert.equal(await page.locator('[data-tab-id="execution:overview"]').count(),1);
    await page.locator('[data-tab-id="execution:overview"] .file-tab-close').click();
    await panel.waitFor({state:'detached'});
    review = true;
    await page.goto(base+'/?session=root');
    const summary = page.locator('.turn-summary');
    await summary.getByText('$0.05').waitFor();
    await summary.getByText('23 / 24').waitFor();
    await summary.locator('summary').click();
    await summary.getByText(/23 通过 · 0 失败 · 1 跳过/).waitFor();
    await summary.getByText('8s').waitFor();
    const metrics = await summary.locator('dl').evaluate(el => ({
      width: el.clientWidth, columns: getComputedStyle(el).gridTemplateColumns.split(' ').length,
    }));
    assert.equal(metrics.columns,metrics.width <= 500 ? 2 : 4,'summary metrics use balanced rows');
    const answer = page.locator('.message-assistant[data-answer]').last();
    assert.equal(await answer.locator('.message-author').innerText(),'Pi Agent');
    const checkAnswerEdges = async () => {
      const bounds = await answer.evaluate(el => {
        const frame = el.getBoundingClientRect();
        const body = el.querySelector('.message-assistant-content').getBoundingClientRect();
        const files = el.querySelector('.turn-files-card').getBoundingClientRect();
        return { right: files.right - frame.right, left: files.left - body.left, overflow: el.scrollWidth - el.clientWidth };
      });
      assert.ok(Math.abs(bounds.right) <= 1 && Math.abs(bounds.left) <= 1 && bounds.overflow <= 1, JSON.stringify(bounds));
    };
    await checkAnswerEdges();
    assert.equal(await answer.locator('.message-assistant-model .message-meta').count(),1);
    assert.equal(await answer.locator('.message-assistant-footer .message-meta').count(),0);
    assert.ok(await page.locator('.app-topbar').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await page.screenshot({path:`${out}/conversation-${theme}.png`,animations:'disabled'});
    await summary.screenshot({path:`${out}/summary-${theme}.png`});
    if(width>640){
      await more.click();
      await menu.getByRole('menuitem',{name:/执行概览/}).click();
      await panel.locator('.execution-files-section').getByText('auth.ts',{exact:true}).click();
    } else await summary.getByRole('button',{name:'审查文件'}).click();
    const bar = page.locator('.turn-review-bar');
    await bar.getByText('auth.ts',{exact:true}).waitFor();
    await page.locator('.file-diff-view').waitFor();
    if (width > 640) {
      assert.equal(await separator.getAttribute('aria-valuenow'),String(Math.round(width * .42)));
      await page.screenshot({path:`${out}/split-review-${theme}.png`,animations:'disabled'});
      await checkAnswerEdges();
    }
    await bar.getByText('标为已查看').click();
    await bar.getByText('已查看 1 / 2 个文件').waitFor();
    await page.locator('.right-panel-body').screenshot({path:`${out}/review-${theme}.png`,animations:'disabled'});
    await bar.getByText('下一处未查看').click();
    await bar.getByText('auth.test.ts',{exact:true}).waitFor();
    await page.locator('.file-viewer-shell').getByText('auth.test.ts',{exact:true}).waitFor();
    await page.locator('.file-diff-view').waitFor({state:'detached'});
    await bar.getByText('标为已查看').click();
    await bar.getByText('已查看 2 / 2 个文件').waitFor();
    assert.equal(await bar.getByText('下一处未查看').count(),0);
    await bar.getByText('标为未查看').click();
    await bar.getByText('已查看 1 / 2 个文件').waitFor();
    assert.ok(await bar.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    if(width>640){
      await page.locator('.sidebar-new-row').click();
      const recent=page.locator('.new-session-recent');
      await recent.getByText('项目说明',{exact:true}).waitFor();
      assert.equal(await recent.locator('button').count(),2,'nested agents are not resume targets');
      await page.screenshot({path:`${out}/home-${theme}.png`,animations:'disabled'});
      await recent.getByText('项目说明',{exact:true}).click();
      await page.getByText('另一条会话',{exact:true}).first().waitFor();
    }
    assert.deepEqual(errors,[]);
    console.log('PASS',width,theme);
    await page.close();
  }
} finally { await browser.close(); }
