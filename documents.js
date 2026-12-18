'use strict';
// Allegati originali immutati; eventuale JPEG ridotto usato solo per l'analisi.
const BFDocs = (() => {
  const MAX=8*1024*1024, COUNT=10;
  const types=['image/jpeg','image/png','image/webp','image/gif','application/pdf'];
  const size=data=>Math.floor(data.length*3/4)-(data.endsWith('==')?2:data.endsWith('=')?1:0);
  function split(data) {
    const m=typeof data==='string' && data.match(/^data:(image\/(?:jpeg|png|webp|gif)|application\/pdf);base64,([A-Za-z0-9+/]+={0,2})$/);
    if(!m || m[2].length%4!==0)throw Error('Formato allegato non valido.');
    const h=atob(m[2].slice(0,24));
    const ok={'image/jpeg':h.startsWith('\xff\xd8\xff'),'image/png':h.startsWith('\x89PNG\r\n\x1a\n'),'image/webp':h.startsWith('RIFF')&&h.slice(8,12)==='WEBP','image/gif':/^GIF8[79]a/.test(h),'application/pdf':h.startsWith('%PDF-')}[m[1]];
    if(!ok)throw Error('Il contenuto non corrisponde al formato del file.');
    return {media_type:m[1],data:m[2],bytes:size(m[2])};
  }
  function validate(docs) {
    if(!Array.isArray(docs)||docs.length>COUNT)throw Error('Massimo 10 allegati.');
    let total=0;
    for(const d of docs){
      if(!d||typeof d.name!=='string'||!d.name||d.name.length>250)throw Error('Nome allegato non valido.');
      total+=split(d.original).bytes;
      if(total>MAX)throw Error('Massimo 8 MB complessivi di originali.');
    }
    return docs;
  }
  async function load(files,existing=[]) {
    const next=[...existing];
    if(next.length+files.length>COUNT)throw Error('Massimo 10 allegati.');
    if(next.reduce((n,d)=>n+split(d.original).bytes,0)+files.reduce((n,f)=>n+f.size,0)>MAX)throw Error('Massimo 8 MB complessivi.');
    for(const f of files){
      let type=f.type.toLowerCase();
      if(!type)type=({pdf:'application/pdf',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif'})[f.name.split('.').pop().toLowerCase()];
      if(!types.includes(type))throw Error('Usa JPG, PNG, WebP, GIF o PDF. Converti eventuali HEIC in JPG.');
      const original=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve('data:'+type+';base64,'+String(reader.result).split(',')[1]);reader.onerror=()=>reject(Error('File non leggibile.'));reader.readAsDataURL(f);});
      split(original);next.push({name:f.name.slice(0,250),original});
    }
    return validate(next);
  }
  async function aiBlock(d){
    const orig=split(d.original);
    if(orig.media_type==='application/pdf')return {media_type:orig.media_type,data:orig.data};
    const image=await new Promise((resolve,reject)=>{const i=new Image();i.onload=()=>resolve(i);i.onerror=()=>reject(Error('Immagine non leggibile.'));i.src=d.original;});
    const k=Math.min(1,2200/Math.max(image.width,image.height));
    const c=document.createElement('canvas');c.width=Math.max(1,Math.round(image.width*k));c.height=Math.max(1,Math.round(image.height*k));
    const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(image,0,0,c.width,c.height);
    const jpeg=split(c.toDataURL('image/jpeg',.9));
    const chosen=jpeg.bytes<orig.bytes||orig.bytes>5*1024*1024||orig.media_type==='image/gif'?jpeg:orig;
    return {media_type:chosen.media_type,data:chosen.data};
  }
  function blob(d){const s=split(d.original);return new Blob([Uint8Array.from(atob(s.data),x=>x.charCodeAt(0))],{type:s.media_type});}
  return {MAX,COUNT,split,validate,load,aiBlock,blob};
})();
