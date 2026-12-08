const solc=require('solc'),fs=require('fs'),path=require('path');
const src={'PolysiumStaking.sol':{content:fs.readFileSync(path.join(__dirname,'..','PolysiumStaking.sol'),'utf8')},'PolysiumStakingFactory.sol':{content:fs.readFileSync(path.join(__dirname,'..','PolysiumStakingFactory.sol'),'utf8')},'MockToken.sol':{content:fs.readFileSync(path.join(__dirname,'MockToken.sol'),'utf8')},'PolysiumCopyAccount.sol':{content:fs.readFileSync(path.join(__dirname,'..','PolysiumCopyAccount.sol'),'utf8')},'PolysiumCopyFactory.sol':{content:fs.readFileSync(path.join(__dirname,'..','PolysiumCopyFactory.sol'),'utf8')}};
const input={language:'Solidity',sources:src,settings:{optimizer:{enabled:true,runs:200},evmVersion:'paris',outputSelection:{'*':{'*':['abi','evm.bytecode.object','evm.deployedBytecode.object']}}}};
const out=JSON.parse(solc.compile(JSON.stringify(input),{import:p=>{try{return{contents:fs.readFileSync(p.startsWith('@')?path.join(__dirname,'..','node_modules',p):path.join(__dirname,'..',p),'utf8')}}catch(e){return{error:'nf '+p}}}}));
let bad=false;for(const e of out.errors||[]){console.log(e.formattedMessage);if(e.severity==='error')bad=true}
if(bad)process.exit(1);
const o={};for(const f in out.contracts)for(const c in out.contracts[f])o[c]={abi:out.contracts[f][c].abi,bytecode:'0x'+out.contracts[f][c].evm.bytecode.object,size:out.contracts[f][c].evm.deployedBytecode.object.length/2};
fs.writeFileSync(path.join(__dirname,'build.json'),JSON.stringify(o));console.log(Object.entries(o).map(([k,v])=>k+' '+v.size+'B').join('\n'));
