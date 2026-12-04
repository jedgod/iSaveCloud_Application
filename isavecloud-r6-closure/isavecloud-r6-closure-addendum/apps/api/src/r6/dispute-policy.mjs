const allowed = Object.freeze({OPEN:['UNDER_REVIEW'],UNDER_REVIEW:['EVIDENCE_REQUESTED','RESOLVED','REJECTED'],EVIDENCE_REQUESTED:['UNDER_REVIEW'],RESOLVED:[],REJECTED:[]});
export function validateDisputeTransition({from,to,reason,actorId,ownerId}) {
 if(typeof actorId!=='string'||!actorId||actorId===ownerId) throw new Error('independent reviewer required');
 if(typeof reason!=='string'||reason.trim().length<20||reason.length>2000) throw new Error('reason must be 20-2000 characters');
 if(!Object.hasOwn(allowed,from)||!allowed[from].includes(to)) throw new Error('invalid dispute transition');
 return {from,to,reason:reason.trim(),actorId};
}
export function requireNoOwnershipTransferOnDecision(decision) {
 if(decision?.transferOwnership || decision?.newOwnerId) throw new Error('ownership transfer requires independent separately approved workflow');
 return true;
}
