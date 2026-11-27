export function scoreRisk(signals={}){
 const weights={attestationFailed:60,keyRevoked:90,simChanged:25,unusualLocation:15,rapidCommands:20,rootReported:30,sessionAnomaly:35,agentReplay:70};
 let score=0;const reasons=[];
 for(const [key,weight] of Object.entries(weights))if(signals[key]===true){score+=weight;reasons.push(key);}
 return {score:Math.min(100,score),level:score>=80?'critical':score>=50?'high':score>=25?'medium':'low',reasons};
}
