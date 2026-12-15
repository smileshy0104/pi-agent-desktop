import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdir, readFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const out='test-results/workspace-pages';
await mkdir(out,{recursive:true});
await build({entryPoints:['e2e/workspace-pages.fixture.jsx'],bundle:true,platform:'browser',format:'iife',
  outfile:`${out}/fixture.js`,jsx:'automatic',define:{'process.env':'{"NODE_ENV":"production"}'}});
const js=await readFile(`${out}/fixture.js`);
const css=(await Promise.all(['globals','settings','native-theme'].map(name=>readFile(`app/${name}.css`,'utf8'))))
  .map(s=>s.replace(/^@import[^;]*;/gm,'')).join('\n');
const base='http://localhost:31200/';
const now=Date.now(), iso=offset=>new Date(now+offset).toISOString();
const snapshots=['waiting','running','done','aborted','failed'].map((status,i)=>({sessionId:String(i),running:i<2,
  waiting:i===0?[{method:'confirm',prompt:'Approve the revised release notes?'}]:[],activity:{kind:'tool',name:'read'},
  lastRun:i<2?null:{finishedAt:now-i*60000,outcome:{status,error:'Service unavailable'}}}));
const runs=['failed','succeeded','skipped'].map((status,i)=>({runId:`run-${i}`,taskId:'daily',trigger:'schedule',status,
  startedAt:iso(-60000-i*86400000),endedAt:iso(-34000-i*86400000),sessionId:i===2?undefined:`session-${i}`,
  error:i===0?'Service unavailable':undefined}));
const daily={id:'daily',name:'Morning review',prompt:'Review the changelog.',schedule:{kind:'cron',expr:'0 9 * * *',timezone:'UTC'},
  enabled:true,toolPreset:'read-only',maxDurationMin:20,cwd:'/projects/studio',nextRunAt:iso(3600000),lastRun:runs[0],unreadRuns:2};
const artifacts=['Release notes','Design preview'].map((title,i)=>({title,identifier:`note-${i}`,kind:'artifact',type:i?'html':'markdown',
  cwd:'/projects/studio',sessionId:`s-${i}`,sessionTitle:'Workspace review',updated:iso(-360000),favorite:!i,versionCount:1,activeContent:Boolean(i)}));
const browser=await chromium.launch({channel:process.env.E2E_BROWSER_CHANNEL});
try {
  for(const [width,theme,locale] of [[1280,'light','zh-CN'],[390,'dark','en'],[320,'dark','zh-TW']]) {
    const page=await browser.newPage({viewport:{width,height:900},colorScheme:theme,hasTouch:width<640});
    page.setDefaultTimeout(6000);
    const errors=[],writes=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(({theme,locale})=>{localStorage.setItem('pi-theme',theme);localStorage.setItem('pi-locale',locale);},{theme,locale});
    let refresh=false, older=0, release;
    const delay=new Promise(resolve=>{release=resolve;});
    await page.route('**/*',async route=>{
      const req=route.request(), url=new URL(req.url()), path=url.pathname;
      if(!req.url().startsWith(base))return route.abort();
      if(req.method()!=='GET')writes.push(path);
      if(path==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/fixture.js"></script>'});
      if(path==='/style.css')return route.fulfill({contentType:'text/css',body:css});
      if(path==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:js});
      if(path==='/api/agent/tasks')return route.fulfill({json:{tasks:snapshots}});
      if(path==='/api/scheduled-tasks/events')return route.fulfill({status:204});
      if(path==='/api/scheduled-tasks')return route.fulfill({json:{scheduler:{owner:true},tasks:[
        {...daily,unreadRuns:refresh?1:2},{...daily,id:'weekly',name:'Weekly report',lastRun:null,enabled:false,nextRunAt:null,unreadRuns:0},
      ]}});
      if(path.endsWith('/runs')){
        if(url.searchParams.has('before')){
          if(++older===1)return route.fulfill({status:503,json:{error:'Try again'}});
          await delay;
          return route.fulfill({json:{runs:[{...runs[0],runId:'stale',error:'Stale page'}],hasMore:false}});
        }
        return route.fulfill({json:{runs:refresh?[runs[1]]:runs,hasMore:!refresh}});
      }
      if(path==='/api/artifacts')return route.fulfill({json:{artifacts:artifacts.filter(a=>a.title.includes(url.searchParams.get('q'))),truncated:true}});
      if(path==='/api/artifacts/item'){
        const a=artifacts.find(item=>item.identifier===url.searchParams.get('identifier'));
        return route.fulfill({json:{versions:[{...a,entryId:'abc',timestamp:a.updated,onActiveBranch:true,complete:true,lang:'',
          content:a.activeContent?'<script>document.title="Not executed"</script>':'# Release notes\n\nVersion 1.0'}]}});
      }
      return route.fulfill({json:{}});
    });
    const shot=async name=>{
      assert.ok(await page.evaluate(()=>[...document.querySelectorAll('.scheduled-view,.artifacts-list-pane,.artifacts-detail-pane')].every(el=>el.scrollWidth<=el.clientWidth+1)),name+' overflow at '+width);
      await page.screenshot({path:`${out}/${name}-${width}.png`,animations:'disabled'});
    };
    const choose=async (index,shotName)=>{
      await page.locator('.work-list-tools .app-select-trigger').click();
      await page.locator('.app-menu [role=option]').nth(index).waitFor();
      if(shotName)await shot(shotName);
      await page.locator('.app-menu [role=option]').nth(index).click();
    };
    try {
      await page.goto(base+'?tasks');
      await page.locator('.tasks-card--attention:focus').waitFor();
      for(const tone of ['done','aborted','failed','idle'])assert.equal(await page.locator(`.tasks-card--${tone}`).count(),1);
      await shot('tasks');
      const input=page.locator('.work-list-tools input');
      await input.fill(' ATLAS ');
      assert.equal(await page.locator('.tasks-card').count(),2);
      await input.fill('absent');
      await page.locator('.tasks-card--attention').click();
      assert.equal(await page.evaluate(()=>window.opened),'0');
      await page.goto(base+'?scheduled');
      await input.fill('morning');
      await choose(1,'status-menu');
      await input.press('Escape');
      assert.equal(await page.locator('.scheduled-card').count(),1);
      await page.locator('.scheduled-card').click();
      await page.locator('.scheduled-run--failed').waitFor();
      await shot('history');
      await choose(4);
      assert.equal(await page.locator('.scheduled-run').count(),1);
      const more=page.locator('.scheduled-runs + button');
      await more.click();
      await page.locator('.scheduled-error button').click();
      await page.locator('.scheduled-runs + button:disabled').waitFor();
      refresh=true;
      await page.evaluate(()=>window.refreshTasks());
      await page.locator('.scheduled-run--failed').waitFor({state:'detached'});
      const oldResponse=page.waitForResponse(r=>r.url().includes('before='));
      release();
      await (await oldResponse).finished();
      await choose(0);
      assert.deepEqual(await page.locator('.scheduled-run').evaluateAll(rows=>rows.map(r=>r.className)),['scheduled-run scheduled-run--succeeded']);
      await page.goto(base+'?artifacts');
      const rows=page.locator('.artifacts-item');
      await rows.nth(1).click();
      await page.locator('.artifacts-detail-body').getByText(/Not executed/).first().waitFor({state:'attached'});
      assert.equal(await page.locator('iframe').count(),0,'scripted HTML stays in source');
      if(width<640)await page.locator('.artifacts-back').click();
      await page.locator('.artifacts-favorite-filter').click();
      assert.equal(await rows.count(),1);
      if(width>640)await page.locator('.artifacts-outside').waitFor();
      await shot('artifacts');
      await page.locator('.artifacts-search').fill('no-match');
      await rows.first().waitFor({state:'detached'});
      await page.locator('.artifacts-filter-reset').click();
      await rows.nth(1).waitFor();
      assert.equal(await page.locator('.artifacts-search').inputValue(),'');
      assert.deepEqual(writes,[]);
      assert.deepEqual(errors,[]);
    } catch(error){
      await page.screenshot({path:`${out}/failure.png`});
      console.error({width,errors});throw error;
    } finally {release();await page.close();}
  }
  console.log('PASS: task priority, run history retry and stale paging, preview safety and reset; 1280/390/320');
} finally { await browser.close(); }
