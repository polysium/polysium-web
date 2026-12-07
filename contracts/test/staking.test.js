const ganache=require('ganache'),{ethers}=require('ethers'),B=require('./build.json');
const E=ethers.parseEther, D=86400;
let fails=0; const ok=(c,m)=>{ if(!c){fails++;console.log('FAIL',m)} else console.log('ok  ',m) };
const near=(a,b,tol=10n**12n)=>(a>b?a-b:b-a)<=tol;
{const o=ethers.JsonRpcSigner.prototype.sendUncheckedTransaction; ethers.JsonRpcSigner.prototype.sendUncheckedTransaction=function(tx){ if(tx.gasLimit==null) tx={...tx,gasLimit:3000000n}; return o.call(this,tx)}}
(async()=>{
  const g=ganache.provider({logging:{quiet:true},chain:{hardfork:'merge'},wallet:{totalAccounts:5,defaultBalance:1e6}});
  const p=new ethers.BrowserProvider(g); const [own,a,b,c,x]=await Promise.all([0,1,2,3,4].map(i=>p.getSigner(i)));
  const warp=async s=>{await p.send('evm_increaseTime',[s]);await p.send('evm_mine',[])};
  const S=await (await new ethers.ContractFactory(B.PolysiumStaking.abi,B.PolysiumStaking.bytecode,own).deploy(await own.getAddress(),ethers.ZeroAddress)).waitForDeployment();
  const T=await (await new ethers.ContractFactory(B.MockToken.abi,B.MockToken.bytecode,own).deploy()).waitForDeployment();
  const H=ethers.ZeroAddress, tA=await T.getAddress(), sA=await S.getAddress();
  const A=await a.getAddress(), Bb=await b.getAddress();
  const rev=async(f,m)=>{try{const t=await f(); if(t&&t.wait) await t.wait(); ok(false,m)}catch(e){ok(true,m)}};

  await rev(()=>S.connect(a).addRewardToken(H,30*D),'non-owner cannot add reward');
  await (await S.addRewardToken(H,10*D)).wait();
  await rev(()=>S.addRewardToken(H,10*D),'cannot add same reward twice');
  await rev(()=>own.sendTransaction({to:sA,value:E('1')}),'plain HYPE transfers rejected');

  // HYPE reward only: 1000 HYPE over 10 days; A stakes 100, B stakes 300
  await (await S.connect(a).stake(E('100'),{value:E('100')})).wait();
  await (await S.connect(b).stake(E('300'),{value:E('300')})).wait();
  await (await S.notifyRewardAmount(H,E('1000'),{value:E('1000')})).wait();
  let o=await S.overview(A); ok(o.tokens.length==1 && o.rates[0]==E('1000')/BigInt(10*D),'overview shows HYPE rate while running');
  await warp(10*D+5);
  const eA=await S.earned(A,H), eB=await S.earned(Bb,H);
  ok(near(eA,E('250'),E('0.01'))&&near(eB,E('750'),E('0.01')),`split 1:3 -> A ${ethers.formatEther(eA)} B ${ethers.formatEther(eB)}`);
  o=await S.overview(A); ok(o.rates[0]==0n,'rate reads 0 after the stream ends (APR off)');

  // add Polysium token reward, run both together
  await (await S.addRewardToken(tA,10*D)).wait();
  await (await T.approve(sA,E('5000'))).wait();
  await (await S.notifyRewardAmount(tA,E('5000'))).wait();
  await (await S.notifyRewardAmount(H,E('500'),{value:E('500')})).wait();
  o=await S.overview(A); ok(o.rates[0]>0n&&o.rates[1]>0n,'both rewards run at the same time');
  await warp(5*D);
  // stop HYPE reward halfway: owner gets ~250 back, users keep what was earned
  const tx=await (await S.stopReward(H)).wait();
  const back=S.interface.parseLog(tx.logs.find(l=>l.address==sA)).args[1];
  ok(near(back,E('250'),E('0.01')),`stopReward returns the unstreamed half: ${ethers.formatEther(back)}`);
  o=await S.overview(A); ok(o.rates[0]==0n&&o.rates[1]>0n,'HYPE off, POLY still on');
  await warp(6*D);
  const pA=await S.earned(A,tA); ok(near(pA,E('1250'),E('0.01')),`A POLY ${ethers.formatEther(pA)} of 1250`);
  const hA=await S.earned(A,H); ok(near(hA,E('250')+E('62.5'),E('0.01')),`A HYPE ${ethers.formatEther(hA)} of 312.5`);

  // claim and exit
  const t0=await T.balanceOf(A); await (await S.connect(a).claim(tA)).wait();
  ok(near((await T.balanceOf(A))-t0,E('1250'),E('0.01')),'claim(token) pays one reward');
  const bal0=BigInt(await p.send('eth_getBalance',[A,'latest'])); const r=await (await S.connect(a).exit()).wait();
  const got=BigInt(await p.send('eth_getBalance',[A,'latest']))-bal0+r.gasUsed*r.gasPrice;
  ok(near(got,E('100')+E('312.5'),E('0.01')),`exit returns stake + HYPE reward: ${ethers.formatEther(got)}`);
  ok(await S.balanceOf(A)==0n,'A fully out');
  await rev(()=>S.connect(b).withdraw(E('301')),'cannot withdraw more than staked');

  // pause: no new stakes, withdrawals still work
  await (await S.setStakingPaused(true)).wait();
  await rev(()=>S.connect(c).stake(E('1'),{value:E('1')}),'stake blocked while paused');
  await (await S.connect(b).withdraw(E('100'))).wait(); ok(true,'withdraw works while paused');
  await (await S.setStakingPaused(false)).wait();

  // owner cannot take staked HYPE or listed rewards
  await rev(()=>S.recoverERC20(tA,1n),'owner cannot pull reward token');
  await rev(()=>S.recoverERC20(H,1n),'owner cannot pull staked HYPE');
  await rev(()=>S.renounceOwnership(),'ownership cannot be renounced');

  // idle: reward funded while nobody stakes goes to idle, owner recovers it
  await (await S.connect(b).exit()).wait();
  ok(await S.totalStaked()==0n,'pool empty');
  await (await T.approve(sA,E('1000'))).wait();
  await (await S.notifyRewardAmount(tA,E('1000'))).wait();
  await warp(2*D);
  const tb=await T.balanceOf(await own.getAddress()); await (await S.recoverIdle(tA)).wait();
  const idle=(await T.balanceOf(await own.getAddress()))-tb; ok(idle>E('199')&&idle<E('201'),`idle reward recovered: ${ethers.formatEther(idle)}`);

  // solvency: contract always holds staked + owed + idle + unstreamed
  const solv=async m=>{ for(const t of [H,tA]){ const rd=await S.rewardData(t); const bal=t==H?BigInt(await p.send('eth_getBalance',[sA,'latest'])):await T.balanceOf(sA);
    const now=BigInt((await p.getBlock('latest')).timestamp); const rem=now<rd.periodFinish?(rd.periodFinish-now)*rd.rate:0n;
    const need=(t==H?await S.totalStaked():0n)+rd.owed+rd.idle+rem; if(bal<need){ok(false,`${m} insolvent ${t}`);return} } ok(true,m) };
  // fuzz: random stakes/withdraws/claims/fundings
  const users=[a,b,c,x]; let rnd=7; const R=n=>{rnd=(rnd*1103515245+12345)%2147483648;return rnd%n};
  try{ await S.notifyRewardAmount.staticCall(H,E('77'),{value:E('77')}); }catch(e){ console.log('STATIC',e.revert&&e.revert.name,e.shortMessage, (await S.rewardData(H)), (await p.getBlock('latest')).timestamp); }
  try{ await (await S.notifyRewardAmount(H,E('77'),{value:E('77')})).wait(); }catch(e){ const tr=await p.send('debug_traceTransaction',[e.receipt.hash,{disableStorage:true,disableMemory:true}]).catch(x=>null); console.log('TX FAIL', tr&&tr.returnValue, tr&&tr.structLogs&&tr.structLogs.slice(-3).map(x=>x.op)); throw e }
  for(let i=0;i<120;i++){
    const u=users[R(4)], ua=await u.getAddress(), k=R(6);
    try{
      if(k<2){ const v=E(String(1+R(50))); await (await S.connect(u).stake(v,{value:v,gasLimit:2e6})).wait(); }
      else if(k==2){const bb=await S.balanceOf(ua); if(bb>0n) await (await S.connect(u).withdraw(bb/BigInt(1+R(3)),{gasLimit:2e6})).wait();}
      else if(k==3) await (await S.connect(u).getReward({gasLimit:2e6})).wait();
      else if(k==4 && R(4)==0){ await (await T.approve(sA,E('300'))).wait(); await (await S.notifyRewardAmount(tA,E('300'),{gasLimit:2e6})).wait(); }
      else await warp(R(3*D));
    }catch(e){ let why=''; try{ if(k==3) await S.connect(u).getReward.staticCall(); else if(k<2) await S.connect(u).stake.staticCall(E('1'),{value:E('1')}); }catch(e2){ why=(e2.revert&&e2.revert.name)||e2.data||e2.shortMessage } ok(false,'fuzz step '+i+' k='+k+' '+why+' | '+(e.message||'').slice(0,300))}
  }
  await solv('solvent after 120 random actions');
  for(const u of users) await (await S.connect(u).exit({gasLimit:2e6})).wait();
  await warp(30*D); for(const t of [H,tA]) await (await S.stopReward(t,{gasLimit:2e6})).wait();
  for(const t of [H,tA]){const rd=await S.rewardData(t); console.log('dbg',t==H?'HYPE':'POLY','owed',rd.owed,'idle',rd.idle,'rate',rd.rate,'fin',rd.periodFinish);}
  for(const u of users){const ua=await u.getAddress(); console.log('dbg user',ua.slice(0,8),await S.balanceOf(ua),await S.earned(ua,H),await S.rewards(ua,H));}
  console.log('dbg total',await S.totalStaked());
  const left=BigInt(await p.send('eth_getBalance',[sA,'latest'])), leftT=await T.balanceOf(sA);
  ok(left<10n**9n && leftT<10n**9n,`after everyone exits only dust remains: ${left} wei HYPE, ${leftT} POLY units`);

  // ---------- factory and token pools ----------
  const F=await (await new ethers.ContractFactory(B.PolysiumStakingFactory.abi,B.PolysiumStakingFactory.bytecode,own).deploy(await own.getAddress())).waitForDeployment();
  await rev(()=>F.connect(a).createPool(H),'only the owner creates pools');
  await (await F.createPool(H)).wait();
  await (await F.createPool(tA)).wait();
  await rev(()=>F.createPool(tA),'one pool per token');
  await rev(()=>F.createPool(A),'a wallet address is not a token');
  const list=await F.pools(); ok(list.length==2,'factory lists 2 pools');
  const P=new ethers.Contract(list[1],B.PolysiumStaking.abi,own);
  ok((await P.stakingToken())==tA && (await P.owner())==await own.getAddress(),'POLY pool takes POLY and is owned by the owner');
  // POLY pool paying HYPE and POLY (POLY is both staked and paid out)
  const poolA=list[1];
  await (await T.transfer(A,E('1000'))).wait(); await (await T.transfer(Bb,E('3000'))).wait();
  await rev(()=>P.connect(a).stake(E('10'),{value:E('10')}),'token pool rejects HYPE');
  await (await T.connect(a).approve(poolA,E('1000'))).wait(); await (await P.connect(a).stake(E('1000'))).wait();
  await (await T.connect(b).approve(poolA,E('3000'))).wait(); await (await P.connect(b).stake(E('3000'))).wait();
  await (await P.addRewardToken(H,10*D)).wait(); await (await P.notifyRewardAmount(H,E('40'),{value:E('40')})).wait();
  await (await P.addRewardToken(tA,10*D)).wait(); await (await T.approve(poolA,E('400'))).wait(); await (await P.notifyRewardAmount(tA,E('400'))).wait();
  ok(await P.totalStaked()==E('4000'),'token pool counts what it received');
  await warp(10*D+5);
  ok(near(await P.earned(A,H),E('10'),E('0.001'))&&near(await P.earned(A,tA),E('100'),E('0.001')),'token pool splits HYPE and POLY rewards 1:3');
  const tb0=await T.balanceOf(A), hb0=BigInt(await p.send('eth_getBalance',[A,'latest']));
  const rx=await (await P.connect(a).exit()).wait();
  const gotT=(await T.balanceOf(A))-tb0, gotH=BigInt(await p.send('eth_getBalance',[A,'latest']))-hb0+rx.gasUsed*rx.gasPrice;
  ok(near(gotT,E('1100'),E('0.001'))&&near(gotH,E('10'),E('0.001')),`exit pays back 1000 POLY + 100 POLY reward + 10 HYPE: ${ethers.formatEther(gotT)} POLY, ${ethers.formatEther(gotH)} HYPE`);
  await rev(()=>P.recoverERC20(tA,1n),'owner cannot pull the staked token');
  await (await P.connect(b).exit()).wait();
  ok(await T.balanceOf(poolA)<10n**6n && BigInt(await p.send('eth_getBalance',[poolA,'latest']))<10n**6n,'token pool empty after everyone exits');

  console.log(fails?`\n${fails} FAILED`:'\nall passed');
})().catch(e=>{console.error(e);process.exit(1)});
