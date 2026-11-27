export const normalize = value => typeof value === 'string' ? value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ').slice(0,160) : '';
export const categories = new Set(['android','iphone','tablet','laptop','desktop','unknown']);
export function fallback(category){return {kind:'generic',assetKey:`${categories.has(category)?category:'unknown'}.svg`,representative:true};}
export async function matchDevice(db,device){
 const brand=normalize(device.manufacturer), model=normalize(device.model), color=normalize(device.confirmedColor);
 if(!brand || !model) return fallback(device.category);
 const {rows}=await db.query(`SELECT m.id,m.category,i.asset_key,i.color FROM idrims.aliases a JOIN idrims.models m ON m.id=a.model_id LEFT JOIN LATERAL (SELECT asset_key,color FROM idrims.images WHERE model_id=m.id AND approved AND (color='' OR color=$3) ORDER BY (color=$3) DESC LIMIT 1) i ON true WHERE a.manufacturer=$1 AND a.identifier=$2`,[brand,model,color]);
 const r=rows[0]; if(!r?.asset_key)return fallback(r?.category??device.category);
 return {kind:r.color?'model_color':'model',assetKey:r.asset_key,representative:true,modelId:String(r.id)};
}
