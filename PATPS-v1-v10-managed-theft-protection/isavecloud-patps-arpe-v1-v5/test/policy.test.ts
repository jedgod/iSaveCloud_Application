import { describe,it,expect } from "vitest";
import { canEnableAntiReset } from "../src/arpe/policy";
const d:any={id:"d",tenantId:"t",ownerId:"u",platform:"ANDROID",trustState:"MANAGED_ACTIVE",managed:true,stolen:false,trustGeneration:1,lastAttestedAt:new Date(),managementProviderId:"mdm"};
describe("ARPE policy",()=>{
 it("allows eligible managed device",()=>expect(canEnableAntiReset(d).allowed).toBe(true));
 it("denies personal device",()=>expect(canEnableAntiReset({...d,managed:false}).allowed).toBe(false));
 it("denies stolen device",()=>expect(canEnableAntiReset({...d,stolen:true}).allowed).toBe(false));
 it("denies missing MDM binding",()=>expect(canEnableAntiReset({...d,managementProviderId:null}).allowed).toBe(false));
});
