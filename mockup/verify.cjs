// Use an existing test toolchain; this concept has no installed dependencies.
const { createRequire } = require('node:module');
const toolRequire = process.env.ARCAVIN_TEST_NODE_MODULES
 ? createRequire(require('node:path').resolve(process.env.ARCAVIN_TEST_NODE_MODULES, '..', 'package.json'))
 : require;
const { chromium } = toolRequire('playwright-core');
const AxeBuilder = toolRequire('@axe-core/playwright').default;
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.ARCAVIN_CHROMIUM_PATH ? {executablePath:process.env.ARCAVIN_CHROMIUM_PATH} : {})});
 const context=await browser.newContext({viewport:{width:1440,height:900}});
 const page=await context.newPage();
 const errors=[]; page.on('pageerror',e=>errors.push(e.message));
 const checks=[]; const check=(name,actual,expected)=>{assert.deepEqual(actual,expected,name);checks.push(name);};
 const nav=async name=>page.locator('.tabs').getByRole('button',{name,exact:true}).click();
 const capture=async name=>page.screenshot({path:path.join(__dirname,'evidence',name),fullPage:true});
 await page.goto(process.env.ARCAVIN_PREVIEW_URL || 'http://127.0.0.1:8767/mockup/');
 check('initial calculated cost',await page.locator('td.calc').first().textContent(),'$13.80');
 await capture('desktop.png');
 await page.getByLabel('Host manager Monthly cost',{exact:true}).fill('20');
 await page.getByLabel('Host manager Monthly cost',{exact:true}).press('Tab');
 check('cost change recalculates',await page.locator('td.calc').first().textContent(),'$23.00');
 await page.getByLabel('Rename source field').fill('Base cost');await page.getByRole('button',{name:'Rename',exact:true}).click();
 check('rename preserves stable reference',await page.getByLabel('Formula',{exact:true}).inputValue(),'ROUND(({Base cost} * (1 + $table.{Reserve rate})), 2)');
 await nav('Variables 2');await page.getByLabel('Reserve rate',{exact:true}).fill('0.25');await page.locator('#save-reserve').click();
 await nav('Data');check('variable change recalculates',await page.locator('td.calc').first().textContent(),'$25.00');
 await page.getByLabel('Formula',{exact:true}).fill('{Missing field} + 1');await page.getByRole('button',{name:'Save formula'}).click();
 check('invalid draft preserves active value',await page.locator('td.calc').first().textContent(),'$25.00');
 assert.match(await page.locator('#formula-status').textContent(),/Unknown reference/); checks.push('invalid reference feedback');await capture('formula-error.png');
 await page.getByRole('button',{name:'Reset draft'}).click();
 await page.getByLabel('Formula',{exact:true}).fill('ROUND({Base cost} / 0, 2)');await page.getByRole('button',{name:'Save formula'}).click();assert.match(await page.locator('#formula-status').textContent(),/divide by zero/);checks.push('division by zero rejected');
 await page.getByRole('button',{name:'Reset draft'}).click();
 await page.getByLabel('Search services').fill('nothing matches');assert.equal(await page.getByRole('heading',{name:'No matching services'}).count(),1);checks.push('empty state recovery');await capture('empty.png');await page.getByRole('button',{name:'Clear filters',exact:true}).click();
 await page.locator('[data-table="synced"]').click();check('source owned fields disabled',await page.locator('[data-cost]:disabled').count(),4);await capture('permission.png');
 await nav('Connections');await page.getByRole('button',{name:'Simulate outage'}).click();assert.match(await page.locator('#sync-detail').textContent(),/unavailable/);checks.push('outage preserves stale snapshot');await capture('partial.png');
 await page.getByRole('button',{name:'Retry sync'}).click();assert.match(await page.locator('#sync-detail').textContent(),/Connecting/);checks.push('loading state');await capture('loading.png');await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('sync complete'));checks.push('retry success');
 await nav('Automations');await page.getByRole('button',{name:'Run preview'}).click();assert.match(await page.locator('#run-result').textContent(),/No webhook sent/);checks.push('automation dry run');
 await nav('Relationships');await capture('graph.png');await page.getByRole('button',{name:'＋ Relationship',exact:true}).click();await page.getByRole('button',{name:'Create in mockup'}).click();check('visual logical relationship creation',await page.locator('.edge-select').count(),2);assert.match(await page.locator('.graph-inspector').textContent(),/Logical link/);checks.push('logical link enforcement visible');
 await page.getByRole('button',{name:'＋ Table occurrence',exact:true}).click();check('table occurrence added',await page.locator('.graph-node').count(),4);await page.getByRole('button',{name:'Create in mockup'}).click();check('self relationship via occurrence',await page.locator('.edge-select').count(),3);await capture('graph-created.png');
 await page.getByRole('button',{name:'＋ Relationship',exact:true}).click();await page.getByLabel('From field').selectOption('projects.id');await page.getByLabel('To field').selectOption('services.id');await page.getByLabel('Cardinality').selectOption('N:N');await page.getByLabel('Relationship name').fill('Project membership');await page.getByRole('button',{name:'Create in mockup'}).click();assert.match(await page.locator('.graph-inspector').textContent(),/Requires a link table/);checks.push('many-to-many junction requirement');
 const a11y=[];
 for(const name of ['Data','Relationships','Interfaces','Variables 2','Automations','Connections','Data integrity']){await nav(name);const result=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();a11y.push({page:name,violations:result.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.map(n=>n.target)}))});}
 await page.reload();await page.setViewportSize({width:390,height:844});await capture('mobile.png');
 for(const name of ['Data','Relationships','Interfaces','Variables 2','Automations','Connections','Data integrity']){await nav(name);check(name+' mobile document no overflow',await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);}
 await nav('Relationships');await capture('graph-mobile.png');
 await nav('Data');await page.keyboard.press('Tab');const focus=await page.evaluate(()=>({tag:document.activeElement.tagName,outline:getComputedStyle(document.activeElement).outlineStyle}));checks.push('keyboard focus sampled: '+JSON.stringify(focus));
 await page.emulateMedia({reducedMotion:'reduce'});check('reduced motion media',await page.evaluate(()=>matchMedia('(prefers-reduced-motion: reduce)').matches),true);
 check('no JavaScript runtime errors',errors,[]);
 fs.writeFileSync(path.join(__dirname,'evidence','checks.json'),JSON.stringify({checks,a11y,errors},null,2));
 console.log(JSON.stringify({passed:checks.length,violations:a11y},null,2));await browser.close();
})().catch(e=>{console.error(e);process.exit(1);});
