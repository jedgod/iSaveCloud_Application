// Play Integrity network decoding; cryptographic binding to enrolled key must be independently verified.
export async function verifyPlayIntegrity({token,expectedNonce,config,accessToken,fetchImpl=fetch}) {
 if(!token || !accessToken) throw new Error('integrity verification unavailable');
 const url=`https://playintegrity.googleapis.com/v1/${encodeURIComponent(config.R6_ANDROID_PACKAGE)}:decodeIntegrityToken`;
 const response=await fetchImpl(url,{method:'POST',headers:{Authorization:`Bearer ${accessToken}`,'Content-Type':'application/json'},body:JSON.stringify({integrity_token:token}),signal:AbortSignal.timeout(5000)});
 if(!response.ok) throw new Error('integrity verification failed');
 const {tokenPayloadExternal:p}=await response.json();
 if(!p?.requestDetails || !p?.appIntegrity || !p?.deviceIntegrity) throw new Error('invalid integrity response');
 if(p.requestDetails.requestHash!==expectedNonce) throw new Error('integrity nonce mismatch');
 if(p.appIntegrity.packageName!==config.R6_ANDROID_PACKAGE) throw new Error('package mismatch');
 if(p.appIntegrity.appRecognitionVerdict!=='PLAY_RECOGNIZED') throw new Error('unrecognized app');
 const certs=p.appIntegrity.certificateSha256Digest||[];
 if(!certs.includes(config.R6_ANDROID_CERT_SHA256)) throw new Error('signer mismatch');
 const levels=p.deviceIntegrity.deviceRecognitionVerdict||[];
 if(!levels.includes('MEETS_DEVICE_INTEGRITY')) throw new Error('device integrity missing');
 const ts=Number(p.requestDetails.timestampMillis);
 if(!Number.isFinite(ts)||Math.abs(Date.now()-ts)>120000) throw new Error('stale integrity response');
 return {platform:'android',level:levels};
}
// IMPORTANT: Play Integrity alone does NOT bind an arbitrary P-256 public key to hardware.
// Production enrollment additionally requires Android Key Attestation certificate-chain verification,
// challenge binding, attestation security level, verified boot and root-chain revocation checks.
export async function verifyAndroidKeyAttestation() { throw new Error('Android key attestation verifier not installed'); }
