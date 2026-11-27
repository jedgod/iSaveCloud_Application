'use strict';
const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');
const root = path.resolve(__dirname, '..');
const locations = ['.env', 'apps/api/.env', 'apps/api/.env.test', 'apps/web/.env.local', 'apps/mobile/iSaveCloudApp/.env'];
const publicKeys = ['NODE_ENV', 'PORT', 'PGHOST', 'PGPORT', 'PGDATABASE', 'R6_AGENT_SIGNING', 'R6_STRICT_BOOT', 'COMMAND_POLICY_REQUIRE_ATTESTATION', 'EXPO_PUBLIC_ENVIRONMENT'];
const urlKeys = ['DATABASE_URL', 'TEST_DATABASE_URL', 'REDIS_URL', 'PUBLIC_WEB_URL', 'INTERNAL_API_BASE_URL', 'NEXT_PUBLIC_API_URL', 'EXPO_PUBLIC_API_BASE_URL'];
function safeUrl(value) {
  try {const url = new URL(value); return {protocol:url.protocol, host:url.hostname, port:url.port || null, path:url.pathname, credentialsPresent:Boolean(url.username || url.password)};}
  catch {return {configured:true, validUrl:false};}
}
const result = locations.filter(file => fs.existsSync(path.join(root,file))).map(file => {
  const config = dotenv.parse(fs.readFileSync(path.join(root,file)));
  const values = Object.fromEntries(publicKeys.filter(key => config[key] !== undefined).map(key => [key,config[key]]));
  const endpoints = Object.fromEntries(urlKeys.filter(key => config[key]).map(key => [key,safeUrl(config[key])]));
  const securityConfiguration = Object.fromEntries(Object.keys(config).filter(key => /R6_|R7_|JWT_SECRET|REFRESH_TOKEN_PEPPER|KEY|SECRET|TOKEN|PASSWORD|SERVICE_ACCOUNT/.test(key) && !publicKeys.includes(key)).map(key => [key,Boolean(config[key])]));
  return {file, values, endpoints, securityConfiguration};
});
console.log(JSON.stringify({readOnly:true, configuration:result},null,2));
