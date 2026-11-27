import {createHash,randomUUID} from 'node:crypto';
export async function sanitizeImage(sharp, bytes){
 if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>5*1024*1024) throw Object.assign(Error('INVALID_IMAGE_SIZE'),{status:400});
 const image=sharp(bytes,{limitInputPixels:16000000,failOn:'error'});
 const m=await image.metadata();
 if(!['jpeg','png','webp'].includes(m.format)|| (m.pages??1)>1) throw Object.assign(Error('INVALID_IMAGE_FORMAT'),{status:400});
 const output=await image.rotate().resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true}).webp({quality:85}).toBuffer();
 if(output.length>5*1024*1024)throw Object.assign(Error('IMAGE_TOO_LARGE'),{status:400});
 return {id:randomUUID(),bytes:output,sha256:createHash('sha256').update(output).digest('hex')};
}
export function licenseFields(body){
 const fields=['source','license','licenseReference'];
 if(!fields.every(k=>typeof body?.[k]==='string'&&body[k].trim().length>0&&body[k].length<=2000)||body.rightsConfirmed!==true)throw Object.assign(Error('LICENSE_REQUIRED'),{status:400});
 return fields.map(k=>body[k].trim());
}
export function decodeUpload(value){if(typeof value!=='string'||value.length>6990508||! /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value))throw Object.assign(Error('INVALID_UPLOAD'),{status:400});return Buffer.from(value,'base64');}
