const path=require('path'),http=require('http'),assert=require('assert');
// Run: npm run test:pipeline  (needs a LOCAL Redis; database and OnlineCompiler are faked)
const root=path.join(__dirname,'..');
Object.assign(process.env,{REDISH_HOST:'127.0.0.1',REDIS_PORT:process.env.TEST_REDIS_PORT||'6379',ONLINECOMPILER_API_KEY:'pipeline-test-key'});
delete process.env.REDISH_KEY;
const req=require('module').createRequire(path.join(root,'package.json'));
const r=p=>require.resolve(path.join(root,'src',p));
const mock=(p,v)=>require.cache[r(p)]={id:r(p),filename:r(p),loaded:true,exports:v};
const axios=req('axios');

// ---- tiny in-memory models ----
const get=(o,k)=>k.split('.').reduce((v,x)=>Array.isArray(v)?v.map(e=>e?.[x]):v?.[x],o);
const set=(o,k,v)=>{const p=k.split('.'),l=p.pop();p.reduce((a,x)=>a[x]??={},o)[l]=v;};
const match=(d,q)=>Object.entries(q).every(([k,v])=>{const x=get(d,k);
  if(v&&v.$ne!==undefined) return Array.isArray(x)?!x.map(String).includes(String(v.$ne)):x!==v.$ne;
  if(v&&v.$lt!==undefined) return x<v.$lt; if(v&&v.$in) return v.$in.includes(x); return String(x)===String(v);});
function model(){const rows=[];let n=0;
  const wrap=d=>d&&Object.assign(d,{save:d.save||(async()=>d)});
  const apply=(d,u)=>{for(const[k,v]of Object.entries(u.$set||(!Object.keys(u).some(k=>k[0]==='$')?u:{})))set(d,k,v);
    for(const[k,v]of Object.entries(u.$push||{}))(d[k]??=[]).push(v);
    for(const[k,v]of Object.entries(u.$inc||{}))d[k]=(d[k]||0)+v;
    for(const[k,v]of Object.entries(u.$max||{}))if(!d[k]||v>d[k])d[k]=v;};
  const M={rows,
    create:async d=>{const x=wrap({_id:'id'+(++n)+Math.random().toString(36).slice(2,6),...d});rows.push(x);return x;},
    findById:async id=>rows.find(d=>String(d._id)===String(id))||null,
    updateOne:async(q,u,o={})=>{let d=rows.find(d=>match(d,q));if(d){apply(d,u);return{modifiedCount:1};}
      if(o.upsert){d=await M.create({...q,...u.$setOnInsert});}return{modifiedCount:0};},
    findOneAndUpdate:async(q,u)=>{let d=rows.find(d=>match(d,q));if(!d)d=await M.create({userId:q.userId,rating:1200,bestRating:1200,wins:0,losses:0,totalDuels:0,winStreak:0});return d;},
    countDocuments:async q=>rows.filter(d=>match(d,q)).length,
    find:q=>{const res=rows.filter(d=>match(d,q));const c={populate:()=>c,lean:async()=>res.map(x=>({...x})),select:()=>c,limit:()=>c,then:f=>f(res)};return c;}};
  return M;}
const [Sub,CSub,UP,Room,Stats,Rank]=[model(),model(),model(),model(),model(),model()];
const cases=Array.from({length:25},(_,i)=>({input:String(i),output:String(i)}));
mock('models/problemschema',{findById:async()=>({difficulty:'easy',hiddenTestCases:cases,driverCode:[{language:'javascript',code:'run()'}]})});
mock('models/Submission',Sub);mock('models/ContestSubmission',CSub);mock('models/Userdetail',UP);
mock('models/DuelRoom',Room);mock('models/DuelStats',Stats);mock('models/Contestrank',Rank);mock('models/Userschema',{});

// ---- fake OnlineCompiler synchronous API ----
let executions=0,activeExecutions=0,maxConcurrentExecutions=0;
axios.request=async(request)=>{
  assert.equal(request.url,'https://api.onlinecompiler.io/api/run-code-sync/');
  assert.equal(request.headers.Authorization,process.env.ONLINECOMPILER_API_KEY);
  executions++;
  activeExecutions++;
  maxConcurrentExecutions=Math.max(maxConcurrentExecutions,activeExecutions);
  await new Promise(resolve=>setTimeout(resolve,5));
  activeExecutions--;
  const {code,input}=request.data;
  if(code.includes('OUTAGE'))return{status:503,data:'{"error":"temporarily unavailable"}'};
  if(code.includes('INVALID_KEY'))return{status:404,data:'{"error":"Invalid or inactive API key"}'};
  const output=code.includes('WRONG')?'not the expected answer':input;
  return{status:200,data:JSON.stringify({
    output,error:'',status:'success',exit_code:0,signal:null,truncated:false,
    time:'0.01',total:'0.02',memory:'100',files:[],files_truncated:false,
    time_limit:30,memory_limit:512
  })};
};

(async()=>{
  const redis=require(r('config/redis'));await redis.connect();
  const {Server}=req('socket.io'),ioc=req('socket.io-client'),{createAdapter}=req('@socket.io/redis-adapter');
  const srv=http.createServer(),io=new Server(srv);const pub=redis.duplicate(),sub=redis.duplicate();
  await pub.connect();await sub.connect();io.adapter(createAdapter(pub,sub));
  io.on('connection',s=>s.join(['user-u1','ROOM1','contest-c1']));
  await new Promise(x=>srv.listen(4556,x));
  const events=[];const c=ioc('http://localhost:4556',{transports:['websocket']});c.onAny((e,p)=>events.push([e,p]));
  await new Promise(x=>c.on('connect',x));
  const {submissionQueue:Q,deadLetterQueue:D}=require(r('queues/submissionQueue'));
  await Q.obliterate({force:true});await D.obliterate({force:true});
  const worker=require(r('workers/submissionWorker')).startWorker();
  const done=async id=>{for(;;){const j=await Q.getJob(id);const s=j&&await j.getState();if(s==='completed'||s==='failed')return j;await new Promise(x=>setTimeout(x,100));}};
  const sleep=ms=>new Promise(x=>setTimeout(x,ms));
  const data=(d,extra)=>({submissionId:d._id,userId:'u1',problemId:'p',code:d.code,language:'javascript',...extra});
  const mk=(M,code)=>M.create({status:'pending',code,userId:'u1',submittedAt:new Date()});

  // practice
  const s1=await mk(Sub,'ok');await Q.add('practice',data(s1),{jobId:'practice-'+s1._id});await done('practice-'+s1._id);await sleep(200);
  assert.equal(s1.status,'accepted');assert.equal(s1.testCasesPassed,25);assert.equal(executions,25);
  assert(events.some(([e,p])=>e==='submission_result'&&p.submissionId===s1._id&&p.accepted));
  console.log('PASS practice: 25 synchronous runs, verdict reached socket via Redis');
  const s2=await mk(Sub,'WRONG');await Q.add('practice',data(s2),{jobId:'practice-'+s2._id});await done('practice-'+s2._id);
  assert.equal(s2.status,'wrong');console.log('PASS wrong answer verdict');

  // contest: same solve processed twice counts once
  for(let i=0;i<2;i++){const s=await mk(CSub,'ok');await Q.add('contest',data(s,{contestId:'c1'}),{jobId:'contest-'+s._id});await done('contest-'+s._id);}
  await sleep(200);assert.equal(Rank.rows.length,1);assert.equal(Rank.rows[0].totalSolved,1);
  assert(events.some(([e])=>e==='contest:leaderboard_update'));console.log('PASS contest: solve counted once, leaderboard pushed');

  // duel: both correct at once -> one winner, ELO once
  const room=await Room.create({roomCode:'ROOM1',status:'active',problemId:'p',player1:{userId:'u1'},player2:{userId:'u2'}});
  const ctl=require(r('controller/duelController'));
  const call=(fn,q)=>new Promise(ok=>{const res={status(c){this.c=c;return this},json(b){ok([this.c,b])}};fn(q,res);});
  const roomQ=room; Room.findById=(f=>id=>{const p=f(id);p.populate=async()=>({...roomQ,problemId:{driverCode:[{language:'javascript'}]},player1:roomQ.player1,player2:roomQ.player2});return p;})(Room.findById);
  const submit=u=>call(ctl.submitDuelCode,{result:{_id:u},params:{roomId:room._id},body:{code:'ok',language:'javascript'}});
  const [a,b]=await Promise.all([submit('u1'),submit('u2')]);assert.equal(a[0],202);assert.equal(b[0],202);
  const ja=await done(a[1].jobId),jb=await done(b[1].jobId);await sleep(200);
  assert.equal([ja,jb].filter(j=>j.returnvalue.won).length,1);
  assert.equal(Stats.rows.reduce((s,x)=>s+x.totalDuels,0),2);
  assert.equal(events.filter(([e])=>e==='duel:finished').length,1);console.log('PASS duel: one winner, ELO applied once');
  assert(maxConcurrentExecutions>1);console.log('PASS concurrent submissions: provider executions overlap');
  const own=await call(ctl.getDuelJob,{result:{_id:'u1'},params:{jobId:a[1].jobId}}),other=await call(ctl.getDuelJob,{result:{_id:'zz'},params:{jobId:a[1].jobId}});
  assert.equal(own[0],200);assert.equal(other[0],404);console.log('PASS duel polling: owner only');

  // judge outage -> 3 attempts -> DLQ, not stuck pending
  const s3=await mk(Sub,'OUTAGE');await Q.add('practice',data(s3),{jobId:'practice-'+s3._id});await done('practice-'+s3._id);await sleep(500);
  const j=await Q.getJob('practice-'+s3._id);assert.equal(j.attemptsMade,3);assert.equal(s3.status,'error');
  assert.equal((await D.getJobCounts('waiting')).waiting,1);console.log('PASS outage: 3 retries, dead-letter queue, status error');

  // invalid credentials are permanent and should not consume retry attempts
  const s4=await mk(Sub,'INVALID_KEY');await Q.add('practice',data(s4),{jobId:'practice-'+s4._id});await done('practice-'+s4._id);await sleep(500);
  const authJob=await Q.getJob('practice-'+s4._id);assert.equal(authJob.attemptsMade,1);assert.equal(s4.status,'error');
  assert.match(s4.errorMessage,/authentication failed/i);
  assert.equal((await D.getJobCounts('waiting')).waiting,2);console.log('PASS invalid API key: failed once, dead-lettered, status error');
  await worker.shutdown();process.exit(0);
})().catch(e=>{console.error('FAIL',e);process.exit(1)});