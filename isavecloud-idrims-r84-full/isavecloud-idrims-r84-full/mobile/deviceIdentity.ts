import * as Device from 'expo-device';
import {Platform} from 'react-native';
export function deviceIdentity(){return {manufacturer:Device.manufacturer??null,model:Device.modelId??Device.modelName??null,modelName:Device.modelName??null,category:Device.deviceType===Device.DeviceType.TABLET?'tablet':Platform.OS==='ios'?'iphone':Platform.OS==='android'?'android':'unknown'};}
