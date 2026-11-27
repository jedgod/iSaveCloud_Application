const {createPatpsService}=require('../src/patps/service');
test('Remote Wipe is disabled unless explicit release flag is enabled',async()=>{
 const s=createPatpsService({pool:{},env:{},adapters:{}});
 await expect(s.remoteWipe({userId:'u',deviceId:'d',key:'0123456789abcdef'})).rejects.toMatchObject({code:'WIPE_DISABLED'});
});
