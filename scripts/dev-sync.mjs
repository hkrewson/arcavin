import { fixtureFetch, fixtureId, readCredential } from "./fixture-io.mjs";
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
const fixture=JSON.parse(readFileSync('.local/agents/fixture.json','utf8'));
const ids={workspace_id:fixtureId(fixture.workspace_id),source_id:fixtureId(fixture.source_id)};
const token=readCredential('.local/owner.token');
const base=`http://127.0.0.1:${process.env.ARCAVIN_API_PORT||8080}/api/v1/workspaces/${ids.workspace_id}`;
async function api(path,body){const r=await fixtureFetch(base+path,{method:body?'POST':'GET',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});if(!r.ok)throw Error(`Sync request failed (${r.status})`);return r.json();}
try{
 const name='Inventory mirror';const tables=await api('/tables');
 let table=tables.find(t=>t.name===name);
 if(!table)table=await api('/mirrors',{request_id:randomUUID(),name,source_id:ids.source_id,source_table:{schema:'public',table:'inventory'},interval_minutes:null});
 const details=await api(`/tables/${table.id}`);if(!details.mirror||details.mirror.source_id!==ids.source_id)throw Error('Inventory mirror name is already in use by a different table.');
 const run=await api(`/tables/${table.id}/sync`,{request_id:randomUUID()});
 for(let i=0;i<120;i++){const state=(await api(`/tables/${table.id}/sync/runs`)).find(r=>r.id===run.id);if(state?.state==='published'){console.log(`Published ${state.record_count} source records to ${name}. Open Studio and select this table.`);process.exit(0);}if(['failed','cancelled'].includes(state?.state))throw Error(`Sync ${state.state}: ${state.error}`);await new Promise(r=>setTimeout(r,500));}
 throw Error('Sync remains pending. Check the worker, agent and source configuration.');
}catch(e){console.error(e.message.replaceAll(token,'[REDACTED]'));process.exitCode=1;}
