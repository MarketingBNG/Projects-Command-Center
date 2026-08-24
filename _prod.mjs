import fs from 'fs';
const env={};for(const l of fs.readFileSync('.env.local','utf8').split(/\r?\n/)){const m=l.match(/^([A-Z_]+)=(.*)$/);if(m)env[m[1]]=m[2].trim();}
const H={Authorization:`Bearer ${env.CRON_SECRET}`};
const URL='https://projects-command-center.vercel.app/api/roster-tasks?sweep=1';
// give Vercel time to build and promote before the first call
await new Promise(s=>setTimeout(s,90000));
for(let i=1;i<=30;i++){
  const t0=Date.now();
  const r=await fetch(URL,{headers:H}).catch(()=>null);
  const secs=Math.round((Date.now()-t0)/1000);
  if(!r){console.log(`call ${i}: request died after ${secs}s`);await new Promise(s=>setTimeout(s,15000));continue;}
  const b=await r.json().catch(()=>({parse:'fail'}));
  if(b.ready){console.log(`READY after ${i} calls:`,JSON.stringify(b.counts));break;}
  console.log(`call ${i}: ${r.status} ${secs}s page=${b.nextPage??'-'} soFar=${b.rosterTasksSoFar??'-'}${b.budgetHit?' BUDGET':''}${b.locked?' LOCKED':''} ${b.fetchError||b.error||''}`);
  await new Promise(s=>setTimeout(s,15000));
}
