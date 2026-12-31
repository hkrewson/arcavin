// No Node globals, module loader or host functions are injected into the guest.
// Treat every byte of output as untrusted, including the proposed writes.
import { getQuickJS } from "quickjs-emscripten";
import { readFileSync } from "node:fs";
function execute() {
  const { source, ...input } = JSON.parse(readFileSync(0, "utf8"));
  const runtime = engine.newRuntime();
  runtime.setMemoryLimit(8 * 1024 * 1024);
  runtime.setMaxStackSize(256 * 1024);
  const deadline = performance.now() + 200;
  let interrupted = false;
  runtime.setInterruptHandler(
    () => (interrupted ||= performance.now() > deadline),
  );
  const vm = runtime.newContext();
  const code = `(()=>{
 const input=JSON.parse(${JSON.stringify(JSON.stringify(input))});
 const updates=[];
 const table={
   query:()=>input.records,
   get:id=>input.records.find(r=>r.id===id),
   update:(id,values)=>{updates.push({id,values});}
 };
 const ctx={...input,tables:{byId(id){
   if(id!==input.tableId)throw Error("Table unavailable");
   return table;
 }}};
 const result=Function("ctx",${JSON.stringify('"use strict";\n' + source)})(ctx);
 if(result!==undefined && typeof result!=="string")throw Error("Expected text");
 return JSON.stringify({updates,message:result??""});
 })()`;
  const result = vm.evalCode(code, "automation.js", { type: "global" });
  if (interrupted) return { error: "timeout" };
  if (result.error) {
    const name = vm.getString(vm.getProp(result.error, "name"));
    return {
      error:
        name === "SyntaxError"
          ? "syntax"
          : name === "InternalError"
            ? "resource_limit"
            : "exception",
    };
  }
  if (vm.typeof(result.value) !== "string") return { error: "invalid_output" };
  const text = vm.getString(result.value);
  return Buffer.byteLength(text) > 16384
    ? { error: "output_limit" }
    : JSON.parse(text);
}
const engine = await getQuickJS();
try {
  process.stdout.write(JSON.stringify(execute()));
} catch {
  process.stdout.write('{"error":"exception"}');
}
