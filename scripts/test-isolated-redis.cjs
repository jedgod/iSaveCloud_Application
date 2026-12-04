'use strict';
// Uses only the independently provisioned validation Redis, never a default URL.
const fs=require('node:fs'),net=require('node:net'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const secrets=require('dotenv').parse(fs.readFileSync(require('node:path').join(__dirname,'../infrastructure/staging/.secrets/staging.env')));
const {createRedisLimiter,rateLimit}=require('../apps/api/src/r6/limits.cjs');
const socket=net.createConnection({host:'127.0.0.1',port:16379});
let buffer=Buffer.alloc(0);const pending=[];
socket.setTimeout(5000,()=>socket.destroy(new Error('Validation Redis timed out')));
socket.on('error',error=>{while(pending.length)pending.shift().reject(error);});
socket.on('data',data=>{buffer=Buffer.concat([buffer,data]);while(pending.length){const end=buffer.indexOf('\r\n');if(end<0)return;const type=String.fromCharCode(buffer[0]),value=buffer.subarray(1,end).toString();let used=end+2,result=value;if(type==='$'){const length=Number(value);if(length<0)result=null;else{if(buffer.length<used+length+2)return;result=buffer.subarray(used,used+length).toString();used+=length+2;}}else if(type===':')result=Number(value);buffer=buffer.subarray(used);const waiter=pending.shift();if(type==='-')waiter.reject(new Error('Validation Redis command refused'));else waiter.resolve(result);}});
const command=(...args)=>new Promise((resolve,reject)=>{pending.push({resolve,reject});socket.write(`*${args.length}\r\n`+args.map(arg=>`$${Buffer.byteLength(String(arg))}\r\n${arg}\r\n`).join(''));});
(async()=>{try{
 await command('AUTH',secrets.STAGING_REDIS_PASSWORD);assert.equal(await command('PING'),'PONG');
 const client={incr:key=>command('INCR',key),expire:(key,seconds)=>command('EXPIRE',key,seconds),get:key=>command('GET',key)};
 const prefix=`validation:${crypto.randomUUID()}:`,first=createRedisLimiter(client,{prefix}),second=createRedisLimiter(client,{prefix});
 const options={limit:2,windowSeconds:3600};
 assert.equal((await first.consume('shared',options)).allowed,true);
 assert.equal((await second.consume('shared',options)).count,2);
 assert.equal((await first.consume('shared',options)).allowed,false);
 assert.equal(await second.count('shared',options),3);
 const key=`${prefix}${crypto.createHash('sha256').update('shared').digest('hex')}:${Math.floor(Date.now()/1000/3600)}`;
 assert.ok(await command('TTL',key)>0);await command('DEL',key);
 const error=await new Promise(resolve=>rateLimit({limiter:{consume:async()=>{throw new Error('offline');}},limit:1,keysOf:()=>['x']})({}, {},resolve));
 assert.equal(error.status,503);
 console.log('PASS authenticated Redis, shared counters, limit refusal, TTL, isolated cleanup, fail-closed middleware');
 }finally{socket.end();}})().catch(()=>{console.error('FAIL isolated Redis validation (secret values withheld)');process.exitCode=1;socket.destroy();});
