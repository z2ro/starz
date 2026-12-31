// Runs the parts of the matrix at the same time, each in a process with one browser, and joins their reports and pictures in the output folder.
const fs=require('node:fs/promises'),path=require('node:path'),{spawn}=require('node:child_process');
async function runParts(script,count,output){
 const parts=await Promise.all(Array.from({length:count},async(_,k)=>{
  const folder=path.join(output,`part-${k}`);
  const code=await new Promise(resolve=>{const child=spawn(process.execPath,[script],{stdio:['ignore','inherit','inherit'],env:{...process.env,STARZ_QA_PARTS:'',STARZ_QA_SHARD:`${k}/${count}`,STARZ_QA_OUTPUT:folder}});child.once('error',()=>resolve(1));child.once('close',resolve);});
  let report;try{report=JSON.parse(await fs.readFile(path.join(folder,'results.json')));for(const name of await fs.readdir(folder))if(name!=='results.json')await fs.rename(path.join(folder,name),path.join(output,name));await fs.rm(folder,{recursive:true});}catch{}
  return {k,code,report};
 }));
 const reports=parts.map(p=>p.report??{status:'INCOMPLETE',fatal:`Part ${p.k} left no report.`,expectedCases:0,reusedCases:0,security:[],results:[]}),sum=key=>reports.reduce((n,r)=>n+r[key],0);
 const order=['NOT_RUN','INCOMPLETE','FAIL'],status=order.find(s=>reports.some(r=>r.status===s))??reports[0].status;
 await fs.writeFile(path.join(output,'results.json'),JSON.stringify({status,fatal:reports.find(r=>r.fatal)?.fatal,expectedCases:sum('expectedCases'),reusedCases:sum('reusedCases'),fixtureOnly:true,usesDatabase:false,security:reports.flatMap(r=>r.security),results:reports.flatMap(r=>r.results)},null,2));
 console.log(`${count} parts: ${reports.reduce((n,r)=>n+r.results.length,0)} of ${sum('expectedCases')} checks; ${status}.`);
 return parts.some(p=>p.code)||reports.some(r=>r.fatal)?1:0;
}
module.exports={runParts};
