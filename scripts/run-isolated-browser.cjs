'use strict';
const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),{spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..'),web=path.join(root,'apps/web');
const secrets=require('dotenv').parse(fs.readFileSync(path.join(root,'infrastructure/staging/.secrets/staging.env')));
const env={...process.env,NODE_ENV:'test',TEST_DATABASE_URL:`postgresql://isave_validation:${encodeURIComponent(secrets.STAGING_DB_PASSWORD)}@127.0.0.1:15432/isavecloud_validation_test`,INTERNAL_API_BASE_URL:'http://127.0.0.1:4120/api',NODE_PATH:path.join(root,'tmp/browser-driver/node_modules'),CHROME_PATH:'C:/Program Files/Google/Chrome/Application/chrome.exe'};
async function portFree(port){await new Promise((resolve,reject)=>{const server=net.createServer();server.once('error',()=>reject(new Error(`Required isolated port ${port} is occupied`)));server.listen(port,'127.0.0.1',()=>server.close(resolve));});}
(async()=>{let server;try{
 for(const port of [3830,4120,3899])await portFree(port);
 server=spawn(process.execPath,[require.resolve('next/dist/bin/next',{paths:[web]}),'start','-p','3830','-H','127.0.0.1'],{cwd:web,env:{...env,NODE_ENV:'production'},stdio:['ignore','ignore','ignore']});
 let ready=false;for(let n=0;n<30;n++){try{const response=await fetch('http://127.0.0.1:3830/login',{signal:AbortSignal.timeout(5000)});if(response.ok){ready=true;break;}}catch{}await new Promise(resolve=>setTimeout(resolve,1000));}
 if(!ready)throw new Error('Isolated web server did not become ready');
 const child=spawn(process.execPath,[path.join(root,'scripts/e2e/step-up-browser.e2e.cjs')],{cwd:root,env,stdio:'inherit'});
 process.exitCode=await new Promise(resolve=>{child.on('error',()=>resolve(1));child.on('exit',code=>resolve(code??1));});
 }finally{if(server)server.kill();}})().catch(error=>{console.error(error.message);process.exitCode=1;});
