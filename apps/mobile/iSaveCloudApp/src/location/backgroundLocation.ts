import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import {requireFeature} from '../config/features';
import {enqueueJob, getOfflineDeviceId} from '../offline/syncQueue';
import {currentBatteryPercent} from '../services/battery';
export const LOCATION_TASK='isavecloud-background-location';
TaskManager.defineTask(LOCATION_TASK,async({data,error})=>{
	if(error||!data)return;
	const deviceId=await getOfflineDeviceId();
	const batch=(data as {locations:Location.LocationObject[]}).locations;
	if(!batch.length)return;
	const newest=batch.reduce((a,b)=>b.timestamp>a.timestamp?b:a);
	const battery=await currentBatteryPercent(); // only the newest fix gets it: older queued fixes were taken earlier, when the battery was different
	for(const item of batch){
		await enqueueJob('location-upload',{
			deviceId:deviceId||undefined,
			latitude:item.coords.latitude,
			longitude:item.coords.longitude,
			accuracy:item.coords.accuracy,
			capturedAt:new Date(item.timestamp).toISOString(),
			networkType:'BACKGROUND_TASK',
			battery:item===newest?battery:undefined,
		});
	}
});
export async function enableBackgroundLocation(){requireFeature('backgroundLocation');if((await Location.requestForegroundPermissionsAsync()).status!=='granted')throw new Error('Foreground location permission is required.');if((await Location.requestBackgroundPermissionsAsync()).status!=='granted')throw new Error('Background location permission was not granted.');if(!await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK))await Location.startLocationUpdatesAsync(LOCATION_TASK,{accuracy:Location.Accuracy.Balanced,distanceInterval:100,deferredUpdatesInterval:300000,foregroundService:{notificationTitle:'iSaveCloud recovery tracking',notificationBody:'Opted-in recovery tracking is active.'}})}
export async function disableBackgroundLocation(){if(await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK))await Location.stopLocationUpdatesAsync(LOCATION_TASK)}
