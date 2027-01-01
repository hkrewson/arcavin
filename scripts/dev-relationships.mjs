import { fixtureFetch, readCredential } from "./fixture-io.mjs";
import {randomUUID} from 'node:crypto';
const token=readCredential('.local/owner.token');
const base=`http://127.0.0.1:${process.env.ARCAVIN_API_PORT||8080}/api/v1`;
async function api(path,body){const r=await fixtureFetch(base+path,{method:body?'POST':'GET',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});if(!r.ok)throw Error(`Relationship demo request failed (${r.status})`);return r.json();}
const cmd=body=>({request_id:randomUUID(),...body});
try{
 const me=await api('/me'),root=`/workspaces/${me.workspace_id}`;
 let list=await api(root+'/tables');
 async function table(name,fields){let t=list.find(t=>t.name===name);if(!t)t=await api(root+'/tables',cmd({name}));t=await api(root+`/tables/${t.id}`);if(t.mirror)throw Error('Demo table name is used by a mirror');for(const [name,kind]of fields){const f=t.fields.find(f=>f.name===name);if(f){if(f.kind!==kind||f.source_column)throw Error('Existing demo field has incompatible ownership/type');}else t=await api(root+`/tables/${t.id}/fields`,cmd({name,kind,expected_version:t.version}));}return t;}
 let p=await table('Relationship demo projects',[['Name','text']]),c=await table('Relationship demo services',[['Name','text'],['Project','uuid']]);
 let graph=await api(root+'/relationships/graph');
 async function occurrence(t,name,x){let o=graph.occurrences.find(o=>o.name===name);if(o&&o.table_id!==t.id)throw Error('Occurrence name belongs to another table');if(!o)o=await api(root+'/occurrences',cmd({table_id:t.id,name,x,y:40}));return o;}
 const po=await occurrence(p,'Demo projects',40),co=await occurrence(c,'Demo services',440);
 const cf=c.fields.find(f=>f.name==='Project').id;
 let rel=graph.relationships.find(r=>r.name==='Demo project services');
 if(!rel){const definition=cmd({name:'Demo project services',parent_occurrence:po.id,child_occurrence:co.id,kind:'native',child_field:cf,expected_parent_version:p.version,expected_child_version:c.version});const review=await api(root+'/relationships/review',definition);if(!review.valid)throw Error('Demo relation has existing orphan references');rel=await api(root+'/relationships',definition);}
 if(rel.parent_table!==p.id||rel.child_table!==c.id||rel.child_field!==cf)throw Error('Existing demo relationship does not match');
 const pf=p.fields.find(f=>f.name==='Name').id;let parent=(await api(root+`/tables/${p.id}/records`)).records.find(r=>r.values[pf]==='HomeLab');if(!parent)parent=await api(root+`/tables/${p.id}/records`,cmd({values:{[pf]:'HomeLab'}}));
 let children=await api(root+`/relationships/${rel.id}/query`,{record_id:parent.id,direction:'children'});
 if(!children.records.length)await api(root+`/relationships/${rel.id}/records`,cmd({parent_record:parent.id,values:{[c.fields.find(f=>f.name==='Name').id]:'Arcavin'}}));
 console.log('Created/verified Demo projects → Demo services with an enforced parent reference. View the two Relationship demo tables in Studio; graph authoring and the related-record panel arrive in P1-09.');
}catch(e){console.error(e.message.replaceAll(token,'[REDACTED]'));process.exitCode=1;}
