#import <React/RCTBridgeModule.h>

// Exposes IsaveDeviceAttest (IsaveDeviceAttest.swift) to JavaScript as NativeModules.IsaveDeviceAttest.
@interface RCT_EXTERN_MODULE(IsaveDeviceAttest, NSObject)

RCT_EXTERN_METHOD(isSupported:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(generateKey:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(attestKey:(NSString *)keyId challenge:(NSString *)challenge resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(generateAssertion:(NSString *)keyId message:(NSString *)message resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject)

@end
