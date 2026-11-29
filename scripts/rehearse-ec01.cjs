// Run against a checkout of the candidate webapp. Writes technical QA evidence only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
let playwright;
try { playwright = require('playwright'); }
catch { playwright = require(path.join(os.homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright')); }

async function rehearse() {
  const source = path.resolve(process.argv[2] || '../energycore-webapp/public/experiments/ec-01');
  const out = path.resolve(process.argv[3] || 'assets/evidence/tb2/ec01');
  fs.mkdirSync(out, {recursive:true});
  const edge = process.env['PROGRAMFILES(X86)'] && path.join(process.env['PROGRAMFILES(X86)'],'Microsoft/Edge/Application/msedge.exe');
  const browser = await playwright.chromium.launch({executablePath: process.env.BROWSER_EXECUTABLE || (edge && fs.existsSync(edge) ? edge : undefined)});
  const results = [];
  try {
    for (const width of [1280,390]) {
      for (const [variant,scenario] of [['control','success'],['treatment','success'],['control','help'],['treatment','abandoned'],['control','timeout'],['treatment','withdraw'],['control','decline']]) {
        const page = await browser.newPage({viewport:{width,height:850}});
        const errors = []; page.on('pageerror',e=>errors.push(e.message));
        await page.clock.install();
        await page.goto(pathToFileURL(path.join(source,'index.html')).href);
        await page.locator('#condition').selectOption(variant);
        if (scenario==='decline') await page.locator('#decline').click();
        else {
          await page.locator('#start').click();
          assert.equal(await page.locator('#advice').isVisible(), variant==='treatment');
          assert.deepEqual(await page.locator('#rows tr td:nth-child(2)').allTextContents(),['900 W','350 W','120 W']);
          if (scenario==='success') {
            if(width===1280) await page.screenshot({path:path.join(out,variant+'.png')});
            await page.getByRole('button',{name:'Elegir Iluminación LED'}).click();
            await page.locator('#confirm').click(); assert.equal(await page.locator('#task').isVisible(),true);
            await page.getByRole('button',{name:'Elegir Climatización'}).click();
            await page.locator('#confirm').click();
          } else if (scenario==='timeout') await page.clock.fastForward(600001);
          else await page.locator({help:'#help',abandoned:'#stop',withdraw:'#withdraw'}[scenario]).click();
        }
        assert.equal(await page.locator('#end').isVisible(),true);
        if (scenario==='decline' || scenario==='withdraw') {
          assert.equal(await page.locator('#download').isVisible(),false);
          assert.equal(await page.evaluate(()=>trace===null),true);
          results.push({width,variant,scenario,exportable:false});
        } else {
          const waiting=page.waitForEvent('download'); await page.locator('#download').click();
          const download=await waiting; const trace=JSON.parse(fs.readFileSync(await download.path(),'utf8'));
          const last=trace.events.at(-1); assert.equal(last.termination_reason,scenario);
          assert.equal(trace.kind,'technical_rehearsal'); assert.equal(trace.variant,variant);
          assert.equal(trace.events.filter(e=>e.event==='task_finished').length,1);
          assert.equal(new Set(trace.events.map(e=>e.event_id)).size,trace.events.length);
          assert.equal(last.completion_observed,scenario==='success');
          assert.equal(last.analysis_time_ms,scenario==='success'?last.elapsed_ms:600000);
          if(scenario==='success') {
            assert.equal(last.wrong_action_count,1);
            const actions=trace.events.filter(e=>e.event.startsWith('device_action_'));
            assert.deepEqual(actions.map(e=>e.event),['device_action_started','device_action_completed']);
            assert.equal(actions[0].operation_id,actions[1].operation_id); assert.equal(actions[1].scope_size,1);
          }
          results.push({width,variant,scenario,exportable:true,trace});
        }
        assert.deepEqual(errors,[]); await page.close();
      }
    }
    const report={recorded_at:new Date().toISOString(),browser:browser.version(),actor:'automated-browser',human_participants:0,
      confirmation:'local_simulator',fixture:'assets/evidence/implemented/energy-power-smoke.json#snapshots[0]',runs:results};
    fs.writeFileSync(path.join(out,'rehearsal.json'),JSON.stringify(report,null,2)+'\n');
    console.log('EC-01:',results.length,'technical scenarios passed.');
  } finally { await browser.close(); }
}
rehearse().catch(error=>{console.error(error);process.exitCode=1;});
