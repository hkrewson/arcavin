import { chooseTable } from "./workspace-navigation.mjs";
import {spawn} from 'node:child_process';
import {resolve} from 'node:path';
import {mkdirSync,writeFileSync} from 'node:fs';
import {chromium,expect} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
export async function syncBrowser({base,owner,table}){
 const evidence='docs/evidence/p1-07';mkdirSync(evidence,{recursive:true});
 const vite=spawn(process.execPath,[resolve('node_modules/vite/bin/vite.js'),'--host','127.0.0.1','--port','5177','--strictPort'],{cwd:resolve('apps/web'),env:{...process.env,ARCAVIN_API_TARGET:base},stdio:'ignore'});
 let browser;
 try{
 for(let i=0;i<60;i++){try{if((await fetch('http://127.0.0.1:5177')).ok)break;}catch{}await new Promise(r=>setTimeout(r,200));}
 browser=await chromium.launch(process.env.ARCAVIN_CHROMIUM_PATH?{executablePath:process.env.ARCAVIN_CHROMIUM_PATH}:{});
 const context=await browser.newContext({viewport:{width:1440,height:900}});
 const page=await context.newPage(),runtimeErrors=[];
 page.on('pageerror',e=>runtimeErrors.push(e.message));
 await page.goto('http://127.0.0.1:5177');await page.getByText("Use an API token", {exact:true}).click();await page.getByLabel('Access token').fill(owner);await page.getByRole('button',{name:'Connect',exact:true}).click();await expect(page.getByText('Access confirmed by the server.')).toBeVisible();
 await chooseTable(page,table.id);
 await expect(page.getByText(/Source mirror · failed/)).toBeVisible();
 await expect(page.getByRole('button',{name:'Add record',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Open record 1',exact:true}).click();
 await expect(page.getByText('Source · read only',{exact:true})).toHaveCount(3);
 await expect(page.getByRole('button',{name:'Delete record',exact:true})).toHaveCount(0);
 await page.getByLabel('Local note',{exact:false}).first().fill('Browser local annotation');
 await page.getByRole('button',{name:'Save record',exact:true}).click();await expect(page.locator('.record-grid')).toContainText('Browser local annotation');
 await page.getByRole('button',{name:'Open record 2',exact:true}).click();await expect(page.getByText(/Absent from latest snapshot/)).toBeVisible();
 const scans=[];
 for(const viewport of [{width:1440,height:900},{width:390,height:844}]){
 await page.setViewportSize(viewport);const scan=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();expect(scan.violations).toEqual([]);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 scans.push({viewport:`${viewport.width}x${viewport.height}`,violations:scan.violations.length});await page.screenshot({path:`${evidence}/${viewport.width===1440?'desktop':'mobile'}.png`,fullPage:true});
 }
 expect(runtimeErrors).toEqual([]);writeFileSync(evidence+'/browser.json',JSON.stringify({scans,runtimeErrors,checks:['source fields read only','record create/delete hidden','local annotation saved','absent record provenance','failure retains published data']},null,2)+'\n');
 }finally{await browser?.close();vite.kill('SIGTERM');}
}
