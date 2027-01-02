import assert from 'node:assert/strict';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {mkdirSync,writeFileSync} from 'node:fs';
export async function syncChecks({checkTransfer,request,sql,docker,db,owner,ws,view,edit,sourceId,sourceSql,sourceDb,enqueue,result,base}){
 const root=`/workspaces/${ws}`, key='00000000-0000-4000-8000-000000000001';
 const tick=()=>docker('run','--rm','--network','arcavin-dev_default','-e',`DATABASE_URL=postgres://arcavin_app:local-app-only@database:5432/${db}`,'--entrypoint','/usr/local/bin/arcavin-worker',process.env.ARCAVIN_TEST_IMAGE ?? 'arcavin-dev-api','--sync-once');
 const tableRef={schema:'public',table:'inventory'};
 // Hold a writer lock until extraction is waiting on its SELECT. The snapshot was
 // already established by the agent's role/catalog reads; it must see pre-commit data.
 const writer=spawn('docker',['compose','exec','-T','source','psql','-U','source_bootstrap','-d',sourceDb,'-At','-v','ON_ERROR_STOP=1'],{stdio:['pipe','pipe','pipe']});
 let output='';writer.stdout.on('data',b=>output+=b.toString());
 try{
  writer.stdin.write("BEGIN; LOCK TABLE inventory IN ACCESS EXCLUSIVE MODE; UPDATE inventory SET label='concurrent'; SELECT 'locked';\n");
  for(let i=0;i<100&&!output.includes('locked');i++)await new Promise(r=>setTimeout(r,20));assert(output.includes('locked'));
  const job=await enqueue(sourceId,{operation:'snapshot',table:tableRef});let blocked=false;
  for(let i=0;i<30;i++){if(sourceSql("SELECT count(*) FROM pg_stat_activity WHERE application_name='arcavin-agent' AND wait_event_type='Lock'")!=='0'){blocked=true;break;}await new Promise(r=>setTimeout(r,20));}
  writer.stdin.end('COMMIT;\n');assert(blocked,'source SELECT waited on concurrent writer');
  const consistent=await result(job);assert.equal(consistent.kind,'snapshot');assert.equal(consistent.rows[0].label,'first');assert.equal(consistent.rows[1].label,'second');
 }finally{writer.stdin.end();writer.kill('SIGTERM');}
 sourceSql("UPDATE inventory SET label=CASE WHEN id='00000000-0000-4000-8000-000000000001' THEN 'first' WHEN id='00000000-0000-4000-8000-000000000002' THEN 'second' ELSE 'third' END");
 const snapshot=await result(await enqueue(sourceId,{operation:'snapshot',table:tableRef}));
 assert.equal(snapshot.kind,'snapshot');assert.equal(snapshot.rows.length,3);assert(snapshot.source_snapshot);assert(snapshot.captured_at);
 await request(root+'/mirrors',view.token,403,'POST',{request_id:randomUUID(),name:'Denied mirror',source_id:sourceId,source_table:tableRef});
 const create={request_id:randomUUID(),name:'Inventory mirror',source_id:sourceId,source_table:tableRef};
 const pk={source:{name:"id",data_type:"uuid",primary_key:true,nullable:false},name:"External ID"};
 const labelMapping={source:{name:"label",data_type:"text",primary_key:false,nullable:true},name:"Item"};
 for(const columns of [[],[labelMapping],[pk,pk],[pk,{...labelMapping,name:" external ID "}],[pk,{...labelMapping,name:" "}],[pk,{...labelMapping,source:{...labelMapping.source,data_type:"unsupported"}}]]){
   await request(root+'/mirrors',owner,400,'POST',{...create,request_id:randomUUID(),columns});
 }
 await request(root+'/mirrors',owner,404,'POST',{...create,request_id:randomUUID(),columns:[pk],dataset_id:randomUUID()});
 let table=await request(root+'/mirrors',owner,200,'POST',create);
 assert.equal((await request(root+'/mirrors',owner,200,'POST',create)).id,table.id);
 const path=root+`/tables/${table.id}`;
 const quality=()=>request(path+'/sync/quality',owner);await request(path+'/sync/quality',owner,409);
 const get=()=>request(path,owner),records=()=>request(path+'/records',owner);
 const runs=()=>request(path+'/sync/runs',owner);
 await checkTransfer(path+'/sync',tick);
 const start=async()=>{const body={request_id:randomUUID()};const run=await request(path+'/sync',owner,200,'POST',body);assert.equal((await request(path+'/sync',owner,200,'POST',body)).id,run.id);return run;};
 async function until(run,state){for(let i=0;i<30;i++){const r=(await runs()).find(r=>r.id===run.id);if(r.state===state)return r;if(['failed','published','cancelled'].includes(r.state))throw Error(`Expected ${state}, got ${r.state}: ${r.error}`);tick();await new Promise(r=>setTimeout(r,100));}throw Error('Sync state timeout: '+state);}
 let run=await start();await request(path+'/sync',owner,409,'POST',{request_id:randomUUID()});
 await until(run,'staged');assert.equal((await records()).records.length,0);assert.equal((await get()).fields.length,0);
 // Every tick uses a new process: the staged snapshot must survive process exit/restart.
 await Promise.all([1,2].map(()=>promisify(execFile)('docker',['run','--rm','--network','arcavin-dev_default','-e',`DATABASE_URL=postgres://arcavin_app:local-app-only@database:5432/${db}`,'--entrypoint','/usr/local/bin/arcavin-worker',process.env.ARCAVIN_TEST_IMAGE ?? 'arcavin-dev-api','--sync-once'])));
 await until(run,'published');assert.equal(sql(`SELECT count(*) FROM metadata.audit_events WHERE event_type='table.sync_published' AND data->>'run_id'='${run.id}'`),'1');table=await get();let rows=(await records()).records;
 assert.equal(rows.length,3);assert.equal(table.fields.length,3);assert(rows.every(r=>r.source.present));
 const initial=await quality();assert.deepEqual([initial.published_run_id,initial.present,initial.retained,initial.missing_keys,initial.duplicate_keys],[run.id,3,0,0,0]);
 const amount=table.fields.find(f=>f.source_column==='amount').id,label=table.fields.find(f=>f.source_column==='label').id;
 const automation=root+'/automations';
 const check={table_id:table.id,name:'Inventory check',enabled:true,conditions:[{field:amount,op:'filled'}]};
 await request(automation,owner,400,'POST',{request_id:randomUUID(),expected_version:0,definition:{...check,trigger:'created'}});
 const savedCheck=await request(automation,owner,200,'POST',{request_id:randomUUID(),expected_version:0,definition:{...check,trigger:'manual'}});
 const checks=automation+'/'+savedCheck.id+'/runs';
 await request(checks,owner,200,'POST',{request_id:randomUUID(),expected_version:savedCheck.version});
 await (await import("./automation-checks.mjs")).automationTick(db);
 assert.equal((await request(checks,owner))[0].matches,2);
 assert.equal(rows[0].values[amount],'9007199254740993.123456789012345678');assert.equal(rows[1].values[amount],null);assert.equal(rows[2].values[amount],'0');
 await request(path+'/records',owner,403,'POST',{request_id:randomUUID(),values:{}});
 await request(path+`/records/${key}`,owner,400,'PATCH',{request_id:randomUUID(),expected_revision:rows[0].revision,values:{[label]:'attempt'}});
 await request(path+`/records/${key}`,owner,403,'DELETE',{request_id:randomUUID(),expected_revision:rows[0].revision});
 table=await request(path+'/fields',owner,201,'POST',{request_id:randomUUID(),expected_version:table.version,name:'Local note',kind:'text',options:[]});
 const note=table.fields.find(f=>f.name==='Local note').id;
 await request(path+`/records/${key}`,owner,200,'PATCH',{request_id:randomUUID(),expected_revision:rows[0].revision,values:{[note]:'Keep me'}});
 const checkpoint=await request(path+'/sync',owner,200,'PATCH',{request_id:randomUUID(),expected_version:table.mirror.version,enabled:true,interval_minutes:120,incremental:true});
 assert(checkpoint.next_run_at);
 const stable=(await records()).records;
 run=await start();await until(run,'staged');
 assert.equal(sql(`SELECT count(*) FROM metadata.sync_staging WHERE run_id='${run.id}'`),'0');
 assert.equal(sql(`SELECT jsonb_array_length(j.result->'rows') FROM metadata.sync_runs r JOIN metadata.agent_jobs j ON j.id=r.agent_job_id WHERE r.id='${run.id}'`),'0');
 await until(run,'published');
 assert.equal((await get()).mirror.next_run_at,checkpoint.next_run_at);
 assert.deepEqual((await records()).records.map(r=>r.revision),stable.map(r=>r.revision));
 const baseline=run.id;
 // Simulate out-of-band warehouse drift during a staged run in this disposable database.
 const physical='workspace.t_'+table.id.replaceAll('-',''), column='f_'+label.replaceAll('-','');
 // Exercise damaged keys in the disposable publication and restore the UUID keys.
 const keyColumn='f_'+table.fields.find(f=>f.source_column==='id').id.replaceAll('-','');
 sql(`UPDATE ${physical} SET ${keyColumn}=CASE WHEN id='${key}' THEN NULL ELSE '${key}'::uuid END`);
 const damaged=await quality();
 assert.deepEqual([damaged.missing_keys,damaged.duplicate_keys],[1,1]);
 sql(`UPDATE ${physical} SET ${keyColumn}=id`);
 run=await start();await until(run,'staged');
 sql(`UPDATE ${physical} SET ${column}='drift' WHERE id='${key}'`);
 await until(run,'failed');
 const conflict=(await get()).mirror;
 assert.equal(conflict.last_error,'warehouse_conflict');
 const health=async()=> (await request(root+'/sync/health',owner)).find(h=>h.table_id===table.id);
 await request(root+'/sync/health',view.token,403);
 const operator=await request('/me',owner);
 const readOnly=await request(root+'/tokens',owner,201,'POST',{principal_id:operator.principal_id,scopes:['workspace_manage','table_read'],table_ids:null,label:"Sync overview",expires_in_hours:1});
 await request(root+'/sync/health',readOnly.token);
 await request(path+'/sync/runs',readOnly.token,403);
 await request(path+'/sync/quality',readOnly.token,403);
 await request(path+'/sync',readOnly.token,403,'POST',{request_id:randomUUID()});
 await request(root+'/tokens/'+readOnly.id,owner,204,'DELETE');
 const issue=await health();
 assert.equal(issue.latest_run_id,run.id);
 assert.equal(issue.latest_error,'warehouse_conflict');
 assert.equal(issue.agent_status,'recent');
 assert.equal(issue.mirror.published_run_id,baseline);
 const retry={request_id:randomUUID(),retry:{run_id:run.id,expected_version:conflict.version,full_snapshot:true}};
 const restart=(data,status=200)=>request(path+'/sync',owner,status,'POST',data);
 await restart({...retry,retry:{...retry.retry,expected_version:0}},409);
 await restart({...retry,retry:{...retry.retry,run_id:randomUUID()}},409);
 const repeat=await restart(retry);
 assert.equal(repeat.incremental,false);
 assert.equal((await restart(retry)).id,repeat.id);
 await restart({...retry,request_id:randomUUID()},409);
 await until(repeat,'failed');
 assert.equal((await health()).latest_error,'warehouse_conflict');
 assert.equal((await get()).mirror.incremental,true);
 assert.equal((await get()).mirror.published_run_id,baseline);
 console.log('Health scope, full retry, replay, stale request and warehouse protections passed.');
 assert.equal((await runs()).find(r=>r.id===run.id).conflict_record_id,key);
 assert.equal(conflict.next_run_at,null);
 assert.equal(conflict.published_run_id,baseline);
 assert.equal((await records()).records[0].values[label],'drift');
 sql(`UPDATE ${physical} SET ${column}='first' WHERE id='${key}'`);
 sourceSql(`UPDATE inventory SET label='refreshed' WHERE id='${key}'; DELETE FROM inventory WHERE id='00000000-0000-4000-8000-000000000002'`);
 run=await start();await until(run,'published');rows=(await records()).records;
 assert.equal((await health()).latest_error,null);
 await restart({...retry,request_id:randomUUID()},409);
 assert((await get()).mirror.next_run_at);assert.equal(rows[0].values[note],'Keep me');assert.equal(rows[0].values[label],'refreshed');assert.equal(rows[1].source.present,false);
 const changes=(await runs()).find(r=>r.id===run.id);
 assert.deepEqual([changes.updated_count,changes.absent_count,changes.unchanged_count],[1,1,1]);
 for(const change of [{operation:'create',rows:[{[note]:'Denied'}]},{operation:'delete',targets:[{id:key,expected_revision:rows[0].revision}]}]){
  await request(path+'/records/batch',owner,403,'POST',{request_id:randomUUID(),expected_version:table.version,change});
 }
 await request(path+'/records/batch',owner,400,'POST',{request_id:randomUUID(),expected_version:table.version,change:{operation:'update',targets:[{id:key,expected_revision:rows[0].revision}],values:{[label]:'Denied'}}});
 // Atomic publication: rejection of its outbox event rolls back all imported rows and presence flags.
 sourceSql(`UPDATE inventory SET label='after rollback' WHERE id='${key}'`);
 run=await start();await until(run,'staged');
 sql("ALTER TABLE metadata.outbox ADD CONSTRAINT reject_sync CHECK(event_type<>'table.sync_published') NOT VALID");
 assert.throws(tick);assert.equal((await records()).records[0].values[label],'refreshed');assert.equal((await runs()).find(r=>r.id===run.id).state,'staged');
 sql('ALTER TABLE metadata.outbox DROP CONSTRAINT reject_sync');await until(run,'published');
 assert.equal((await records()).records[0].values[label],'after rollback');
 assert.equal(sql(`SELECT count(*) FROM metadata.audit_events WHERE event_type='table.sync_published' AND data->>'run_id'='${run.id}'`),'1');
 // Complete oversized snapshots fail, never publish a misleading partial copy.
 const published=(await get()).mirror.published_run_id;
 sourceSql(`INSERT INTO inventory SELECT md5(i::text)::uuid,1,'bulk' FROM generate_series(1,1001)i`);
 run=await start();await until(run,'failed');assert.equal((await get()).mirror.published_run_id,published);
 assert.equal((await health()).latest_error,'result_too_large');
 sourceSql("DELETE FROM inventory WHERE label='bulk'; ALTER TABLE inventory ADD COLUMN drift text");
 run=await start();await until(run,'failed');assert.equal((await get()).mirror.published_run_id,published);
 assert.equal((await health()).latest_error,'definition_or_schema_changed');
 sourceSql('ALTER TABLE inventory DROP COLUMN drift');
 sourceSql(`UPDATE inventory SET amount=100000000000000000000 WHERE id='${key}'`);run=await start();await until(run,'failed');assert.equal((await get()).mirror.published_run_id,published);
 sourceSql(`UPDATE inventory SET amount=5,label=repeat('x',4000) WHERE id='${key}'; INSERT INTO inventory SELECT md5(i::text)::uuid,1,repeat('x',4000) FROM generate_series(1,150)i`);run=await start();await until(run,'failed');assert.equal((await get()).mirror.published_run_id,published);
 sourceSql("DELETE FROM inventory WHERE length(label)=4000 AND id<>'00000000-0000-4000-8000-000000000001'; UPDATE inventory SET label='restored'");

 // Empty is a valid complete snapshot; retain local records/annotations as absent.
 sourceSql('DELETE FROM inventory');run=await start();await until(run,'published');rows=(await records()).records;assert.equal(rows.length,3);assert(rows.every(r=>!r.source.present));assert.equal(rows[0].values[note],'Keep me');
 const retained=await quality();assert.deepEqual([retained.present,retained.retained,retained.retained_with_local_values],[0,3,1]);
 sourceSql(`INSERT INTO inventory VALUES('${key}',5,'returned')`);run=await start();await until(run,'published');rows=(await records()).records;assert(rows[0].source.present);assert.equal(rows[0].values[note],'Keep me');
 assert.equal((await quality()).retained_with_local_values,0);
 if(process.argv.includes('--preparation')){
  const prep={...check,conditions:[],name:'Prepare label',trigger:'manual',script:{
   preparation:true,dry_run:true,read_fields:[label,note],write_fields:[note],
   source:'const t=ctx.tables.byId(ctx.tableId);for(const r of t.query())t.update(r.id,{[ctx.writable[0]]:r.values[ctx.fields[0]].toUpperCase()});return "Prepared";'
  }};
  await request(automation,owner,400,'POST',{request_id:randomUUID(),expected_version:0,definition:{...prep,script:{...prep.script,write_fields:[label]}}});
  const workflow=await request(automation,owner,200,'POST',{request_id:randomUUID(),expected_version:0,definition:prep});
  const history=automation+'/'+workflow.id+'/runs';
  await (await import('./script-checks.mjs')).withRunner(db,async execute=>{
   await request(history,owner,200,'POST',{request_id:randomUUID(),expected_version:workflow.version});
   execute();
   const [result]=await request(history,owner);
   assert.equal(result.matches,1,JSON.stringify(result));
   assert.equal(result.preview.length,1);
   assert.equal(result.preview[0].before,'Keep me');
   assert.equal(result.preview[0].after,'RETURNED');
   assert.deepEqual((await records()).records,rows);
  });
 }
 // Definition changes cancel staged publication, and old work cannot become visible.
 run=await start();await until(run,'staged');table=await get();
 let config=await request(path+'/sync',owner,200,'PATCH',{request_id:randomUUID(),expected_version:table.mirror.version,enabled:false,interval_minutes:null});tick();assert.equal((await runs()).find(r=>r.id===run.id).state,'cancelled');
 config=await request(path+'/sync',owner,200,'PATCH',{request_id:randomUUID(),expected_version:config.version,enabled:true,interval_minutes:1});
 sql(`UPDATE metadata.mirrors SET next_run_at=now()-interval '5 minutes 10 seconds' WHERE table_id='${table.id}'`);tick();run=(await runs())[0];assert(run.scheduled&&run.incremental);await until(run,'published');assert.equal(sql(`SELECT next_run_at>now() AND next_run_at<now()+interval '55 seconds' FROM metadata.mirrors WHERE table_id='${table.id}'`),'t');
 assert.equal((await health()).schedule_authorization,'token');
 assert.equal((await health()).source_freshness,'unmonitored');
 // Simulate a reporting clock independently of sync publication.
 for(const [timestamp,state] of [["now()","fresh"],["now()-interval '36 minutes'","stale"],["now()+interval '5 minutes'","clock_skew"],["NULL","unknown"]]){
   sql(`UPDATE metadata.sources SET max_age_minutes=35,file_modified_at=${timestamp} WHERE id='${sourceId}'`);
   assert.equal((await health()).source_freshness,state);
 }
 sql(`UPDATE metadata.sources SET max_age_minutes=NULL WHERE id='${sourceId}'`);
 // Create a disposable cookie session without replacing the harness bootstrap account.
 const session=randomUUID(), secret='avs_'+randomBytes(32).toString('hex');
 sql(`INSERT INTO metadata.access_tokens(id,workspace_id,principal_id,label,token_hash,scopes,session_seen,expires_at)
   SELECT '${session}',workspace_id,principal_id,'Schedule fixture','${createHash('sha256').update(secret).digest('hex')}',scopes,now(),now()+interval '1 hour'
   FROM metadata.access_tokens WHERE id=(SELECT token_id FROM metadata.mirrors WHERE table_id='${table.id}')`);
 const headers={'content-type':'application/json','sec-fetch-site':'same-origin','x-arcavin-studio':session,cookie:'__Host-arcavin='+secret};
 const saved=await fetch(base+'/api/v1'+path+'/sync',{method:'PATCH',headers,body:JSON.stringify({request_id:randomUUID(),expected_version:config.version,enabled:true,interval_minutes:15})});
 assert.equal(saved.status,200);
 config=await saved.json();
 assert.equal((await fetch(base+'/api/v1/auth/logout',{method:'POST',headers,body:'{}'})).status,204);
 assert.equal((await health()).schedule_authorization,'durable');
 const grant=sql(`SELECT token_id FROM metadata.mirrors WHERE table_id='${table.id}'`);
 assert.notEqual(grant,session);
 const due=()=>sql(`UPDATE metadata.mirrors SET next_run_at=now()-interval '1 second' WHERE table_id='${table.id}'`);
 due();tick();run=(await runs())[0];assert(run.scheduled);await until(run,'published');
 const lastGood=(await get()).mirror.published_run_id;
 due();tick();run=(await runs())[0];await until(run,'staged');
 await request(root+'/tokens/'+grant,owner,204,'DELETE');
 await until(run,'failed');
 assert.equal((await get()).mirror.published_run_id,lastGood);
 assert.equal((await health()).schedule_authorization,'unavailable');
 due();tick();assert.equal((await health()).mirror.last_error,'schedule_authorization_unavailable');
 await request(path+'/sync',owner,200,'PATCH',{request_id:randomUUID(),expected_version:config.version,enabled:true,interval_minutes:null});
 assert.equal((await health()).schedule_authorization,'none');
 // Revocation after extraction must prevent publication, even with a complete staged result.
 const me=await request('/me',owner);
 const delegated=await request(root+'/tokens',owner,201,'POST',{principal_id:me.principal_id,scopes:['workspace_manage','table_read','table_schema'],table_ids:null,label:"Sync revocation test",expires_in_hours:1});
 const beforeRevocation=(await get()).mirror.published_run_id;
 run=await request(path+'/sync',delegated.token,200,'POST',{request_id:randomUUID()});await until(run,'staged');
 await request(root+`/tokens/${delegated.id}`,owner,204,'DELETE');await until(run,'failed');assert.equal((await get()).mirror.published_run_id,beforeRevocation);
 if(process.argv.includes('--studio'))await (await import('./studio-browser.mjs')).studioBrowser({base,owner,view,request,ws,sourceId,tick});
 if(process.argv.includes('--relationships'))await (await import('./relationship-checks.mjs')).relationshipChecks({request,sql,owner,ws,view,edit,mirror:await get(),markAbsent:async()=>{sourceSql('DELETE FROM inventory');const run=await start();await until(run,'published');}});
 if(process.argv.includes('--sync-browser'))await (await import('./sync-browser.mjs')).syncBrowser({base,owner,table:await get()});
 assert.equal(sql('SELECT count(*) FROM metadata.sync_staging'),'0');
 mkdirSync('docs/evidence/p1-07',{recursive:true});writeFileSync('docs/evidence/p1-07/integration.json',JSON.stringify({checks:['repeatable-read snapshot across concurrent source commit','complete bounded snapshot with marker','owner authorization','request retry deduplication','one active run per mirror','two workers publish once','restart from private staging','typed exact decimal/null/zero import','source ownership enforced','local annotation preservation','absent and reappearing rows','atomic publication and audit/outbox rollback','row and byte bounds, decimal overflow and schema drift preserve prior publication','empty snapshot','definition cancellation','scheduled run','staging cleanup','revoked token cannot publish staged snapshot']},null,2)+'\n');
 console.log('P1-07 snapshot, staging, publication and schedule checks passed');
}
