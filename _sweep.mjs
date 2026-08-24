import fs from 'fs';
const env={};for(const l of fs.readFileSync('.env.local','utf8').split(/\r?\n/)){const m=l.match(/^([A-Z_]+)=(.*)$/);if(m)env[m[1]]=m[2].trim();}
const H={Authorization:`Bearer ${env.CRON_SECRET}`};
for(let i=1;i<=12;i++){
  const r=await fetch('http://localhost:3000/api/roster-tasks?sweep=1',{headers:H});
  const b=await r.json().catch(()=>({}));
  if(b.ready){console.log('READY after',i,'calls:',JSON.stringify(b.counts));break;}
  console.log(`call ${i}: status=${r.status} nextPage=${b.nextPage??'?'} soFar=${b.rosterTasksSoFar??'-'} ${b.error||b.locked?'locked':''} ${b.fetchError||''}`);
  if(b.error){console.log('ERR',JSON.stringify(b).slice(0,300));break;}
  await new Promise(s=>setTimeout(s,20000));
}
