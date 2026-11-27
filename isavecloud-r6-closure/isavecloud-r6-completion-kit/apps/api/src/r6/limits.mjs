// Fail closed unless a shared limiter is injected (Redis recommended).
export function requireDistributedLimiter(limiter) {
 if(!limiter || typeof limiter.consume !== 'function') throw new Error('R6 distributed limiter required');
 return async (req,res,next)=>{
  try {
   const user=req.user?.id || req.user?.sub;
   if(!user) return res.status(401).json({code:'AUTH_REQUIRED'});
   const key=`r6:${req.ip}:${user}:${req.path}`;
   const result=await limiter.consume(key,{limit:10,windowSeconds:60});
   if(!result?.allowed) return res.status(429).json({code:'RATE_LIMITED'});
   next();
  } catch { res.status(503).json({code:'RATE_LIMIT_UNAVAILABLE'}); }
 };
}
