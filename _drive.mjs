import fs from 'fs';
const env={};for(const l of fs.readFileSync('.env.local','utf8').split(/\r?\n/)){const m=l.match(/^([A-Z_]+)=(.*)$/);if(m)env[m[1]]=m[2].trim();}
const H={Authorization:`Bearer ${env.CRON_SECRET}`};
for(let i=1;i<=15;i++){
  const t0=Date.now();
  const r=await fetch('http://localhost:3000/api/roster-tasks?sweep=1',{headers:H}).catch(e=>null);
  if(!r){console.log(`call ${i}: request died`);await new Promise(s=>setTimeout(s,15000));continue;}
  const b=await r.json().catch(()=>({}));
  const secs=Math.round((Date.now()-t0)/1000);
  if(b.ready){console.log(`READY after ${i} calls:`,JSON.stringify(b.counts));break;}
  console.log(`call ${i}: ${r.status} ${secs}s nextPage=${b.nextPage??'-'} soFar=${b.rosterTasksSoFar??'-'} ${b.locked?'LOCKED':''} ${b.fetchError||''}`);
  await new Promise(s=>setTimeout(s,15000));
}
