export function requireConfig(env=process.env) {
 const required=['R6_IOS_TEAM_ID','R6_IOS_BUNDLE_ID','R6_ANDROID_PACKAGE','R6_ANDROID_CERT_SHA256','R6_PUBLIC_ORIGIN'];
 const missing=required.filter(k=>!env[k]);
 if(missing.length) throw new Error(`R6 configuration missing: ${missing.join(', ')}`);
 if(!/^https:\/\//.test(env.R6_PUBLIC_ORIGIN)) throw new Error('R6_PUBLIC_ORIGIN must be https');
 return Object.fromEntries(required.map(k=>[k,env[k]]));
}
