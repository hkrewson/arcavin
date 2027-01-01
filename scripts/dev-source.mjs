import { fixtureFetch, fixtureId, readCredential } from "./fixture-io.mjs";
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
const fixture=JSON.parse(readFileSync('.local/agents/fixture.json','utf8'));
const ids={workspace_id:fixtureId(fixture.workspace_id),source_id:fixtureId(fixture.source_id)};
const token=readCredential('.local/owner.token');
const base=`http://127.0.0.1:${process.env.ARCAVIN_API_PORT||8080}/api/v1/workspaces/${ids.workspace_id}`;
async function api(path,body){const r=await fixtureFetch(base+path,{method:body?'POST':'GET',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});if(!r.ok)throw Error(`Source request failed (${r.status})`);return r.json();}
try{
 const mode=process.argv[2]||'discover';if(!['discover','read'].includes(mode))throw Error('Use discover or read [after-uuid]');
 const operation=mode==='discover'?{operation:'discover'}:{operation:'read',table:{schema:'public',table:'inventory'},after:process.argv[3]||null,limit:100};
 const job=await api(`/sources/${ids.source_id}/requests`,{request_id:randomUUID(),operation});
 let complete=false;
 for(let i=0;i<120;i++){const state=await api(`/source-jobs/${job.id}`);if(state.status==='complete'){console.log(JSON.stringify(state.output,null,2));complete=true;break;}if(['expired','cancelled'].includes(state.status))throw Error(`Read ${state.status}`);await new Promise(r=>setTimeout(r,500));}
 if(!complete)throw Error('Read remains pending. Check the agent and source configuration.');
}catch(e){console.error(e.message.replaceAll(token,'[REDACTED]'));process.exitCode=1;}
