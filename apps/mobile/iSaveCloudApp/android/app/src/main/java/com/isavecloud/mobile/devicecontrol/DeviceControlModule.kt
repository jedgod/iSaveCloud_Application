package com.isavecloud.mobile.devicecontrol
import android.app.Activity;import android.app.admin.DevicePolicyManager;import android.content.*;import android.media.*;import android.os.Build;import android.provider.Settings;import com.facebook.react.bridge.*;import com.isavecloud.mobile.deviceagent.admin.ISaveCloudDeviceAdminReceiver;import java.util.concurrent.atomic.AtomicReference
import android.security.keystore.KeyGenParameterSpec;import android.security.keystore.KeyProperties;import android.util.Base64;import java.security.KeyPairGenerator;import java.security.KeyStore;import java.security.PrivateKey;import java.security.Signature;import java.security.spec.ECGenParameterSpec
class DeviceControlModule(private val context:ReactApplicationContext):ReactContextBaseJavaModule(context){companion object{private val player=AtomicReference<MediaPlayer?>(null)};override fun getName()="IsaveDeviceControl";private fun dpm()=context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager;private fun admin()=ComponentName(context,ISaveCloudDeviceAdminReceiver::class.java)
@ReactMethod fun getCapabilities(p:Promise){val d=dpm();val a=admin();p.resolve(Arguments.createMap().apply{putString("platform","android");putBoolean("isAdminActive",d.isAdminActive(a));putBoolean("isDeviceOwner",d.isDeviceOwnerApp(context.packageName));putBoolean("canForceLock",d.isAdminActive(a));putBoolean("canEnableLockTask",d.isDeviceOwnerApp(context.packageName));putBoolean("canPlayAlarm",true);putInt("sdkInt",Build.VERSION.SDK_INT)})}
@ReactMethod fun requestAdminActivation(p:Promise){val a:Activity=context.currentActivity?:return p.reject("NO_ACTIVITY","No active Android activity.");a.startActivity(Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN).apply{putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN,admin());putExtra(DevicePolicyManager.EXTRA_ADD_EXPLANATION,"Enable iSaveCloud recovery controls.")});p.resolve(true)}
@ReactMethod fun forceLock(p:Promise){val d=dpm();if(!d.isAdminActive(admin()))return p.reject("ADMIN_REQUIRED","Verified device administration is required.");try{d.lockNow();p.resolve(true)}catch(e:SecurityException){p.reject("LOCK_FAILED","Android rejected the lock request.",e)}}
@ReactMethod fun enableLostMode(message:String,callback:String?,p:Promise){val d=dpm();if(!d.isDeviceOwnerApp(context.packageName))return p.reject("DEVICE_OWNER_REQUIRED","Lost Mode requires Device Owner enrollment.");try{d.setLockTaskPackages(admin(),arrayOf(context.packageName));context.getSharedPreferences("isavecloud_lost_mode",Context.MODE_PRIVATE).edit().putBoolean("enabled",true).putString("message",message).putString("callbackNumber",callback).apply();context.startActivity(Intent(context,LostModeActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP));p.resolve(true)}catch(e:Exception){p.reject("LOST_MODE_FAILED","Unable to enable Android lost mode.",e)}}
@ReactMethod fun disableLostMode(p:Promise){try{context.getSharedPreferences("isavecloud_lost_mode",Context.MODE_PRIVATE).edit().putBoolean("enabled",false).apply();val d=dpm();if(d.isDeviceOwnerApp(context.packageName))d.setLockTaskPackages(admin(),arrayOf());context.startActivity(Intent(context,LostModeActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));p.resolve(true)}catch(e:Exception){p.reject("LOST_MODE_STOP_FAILED","Unable to leave Android lost mode.",e)}}
@ReactMethod fun runSecurityScan(mode:String,p:Promise){Thread{try{p.resolve(SecurityScanner.run(context,mode))}catch(e:Exception){p.reject("SCAN_FAILED","The device scan could not complete.",e)}}.start()}
@ReactMethod fun playAlarm(_sound:String?,p:Promise){try{player.getAndSet(null)?.release();val audio=context.getSystemService(Context.AUDIO_SERVICE) as AudioManager;audio.setStreamVolume(AudioManager.STREAM_ALARM,audio.getStreamMaxVolume(AudioManager.STREAM_ALARM),0);val m=MediaPlayer().apply{setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build());setDataSource(context,Settings.System.DEFAULT_ALARM_ALERT_URI);isLooping=true;prepare();start()};player.set(m);p.resolve(true)}catch(e:Exception){p.reject("ALARM_FAILED","Unable to play alarm.",e)}}
@ReactMethod fun stopAlarm(p:Promise){player.getAndSet(null)?.let{try{if(it.isPlaying)it.stop()}finally{it.release()}};p.resolve(true)}
// Managed restrictions apply only to a provisioned Device Owner. Read back actual OS policy before reporting success.
@ReactMethod fun setFormatProtection(enabled:Boolean,p:Promise){
 val d=dpm();val a=admin()
 if(!d.isDeviceOwnerApp(context.packageName))return p.reject("DEVICE_OWNER_REQUIRED","Managed reset restrictions require Device Owner enrollment.")
 try{
  for(key in arrayOf(android.os.UserManager.DISALLOW_FACTORY_RESET,android.os.UserManager.DISALLOW_SAFE_BOOT,android.os.UserManager.DISALLOW_ADD_USER)){
   if(enabled)d.addUserRestriction(a,key) else d.clearUserRestriction(a,key)
  }
  val rules=d.getUserRestrictions(a)
  p.resolve(Arguments.createMap().apply{
   putBoolean("deviceOwner",d.isDeviceOwnerApp(context.packageName))
   putBoolean("factoryResetBlocked",rules.getBoolean(android.os.UserManager.DISALLOW_FACTORY_RESET))
   putBoolean("safeBootBlocked",rules.getBoolean(android.os.UserManager.DISALLOW_SAFE_BOOT))
   putBoolean("addUserBlocked",rules.getBoolean(android.os.UserManager.DISALLOW_ADD_USER))
  })
 }catch(e:Exception){p.reject("POLICY_FAILED","Android did not confirm the requested restrictions.",e)}
}
// ---- R6 device attestation: a non-exportable P-256 key generated in the TEE/StrongBox, with the platform attestation chain
private fun keyStore():KeyStore=KeyStore.getInstance("AndroidKeyStore").apply{load(null)}
private fun pem(der:ByteArray)="-----BEGIN PUBLIC KEY-----\n"+Base64.encodeToString(der,Base64.NO_WRAP).chunked(64).joinToString("\n")+"\n-----END PUBLIC KEY-----\n"
@ReactMethod fun generateAttestedKey(alias:String,challenge:String,p:Promise){Thread{try{val ks=keyStore();if(ks.containsAlias(alias))ks.deleteEntry(alias)
fun generate(strongBox:Boolean){val spec=KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_SIGN).setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1")).setDigests(KeyProperties.DIGEST_SHA256).setAttestationChallenge(challenge.toByteArray(Charsets.UTF_8)).apply{if(strongBox&&Build.VERSION.SDK_INT>=28)setIsStrongBoxBacked(true)}.build();KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC,"AndroidKeyStore").apply{initialize(spec)}.generateKeyPair()}
try{generate(true)}catch(e:Exception){if(ks.containsAlias(alias))ks.deleteEntry(alias);generate(false)}
val chain=ks.getCertificateChain(alias)?:return@Thread p.reject("NO_ATTESTATION","Android did not return an attestation certificate chain.")
if(chain.size<2)return@Thread p.reject("NO_ATTESTATION","This device cannot produce hardware key attestation.")
p.resolve(Arguments.createMap().apply{putString("publicKeyPem",pem(chain[0].publicKey.encoded));putArray("chain",Arguments.createArray().apply{chain.forEach{pushString(Base64.encodeToString(it.encoded,Base64.NO_WRAP))}})})}catch(e:Exception){p.reject("KEY_GENERATION_FAILED","Unable to create the device key.",e)}}.start()}
@ReactMethod fun hasKey(alias:String,p:Promise){try{p.resolve(keyStore().containsAlias(alias))}catch(e:Exception){p.resolve(false)}}
@ReactMethod fun deleteKey(alias:String,p:Promise){try{keyStore().deleteEntry(alias);p.resolve(true)}catch(e:Exception){p.reject("KEY_DELETE_FAILED","Unable to remove the device key.",e)}}
@ReactMethod fun signWithKey(alias:String,message:String,p:Promise){try{val key=(keyStore().getKey(alias,null) as? PrivateKey)?:return p.reject("NO_KEY","The device key is not available.");val sig=Signature.getInstance("SHA256withECDSA").apply{initSign(key);update(message.toByteArray(Charsets.UTF_8))}.sign();p.resolve(Base64.encodeToString(sig,Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING))}catch(e:Exception){p.reject("SIGN_FAILED","Unable to sign with the device key.",e)}}
}
