// 관리자 메시지에 실제 첨부된 Discord 파일만 읽는다.
const limit = 8 * 1024 * 1024;
const slots = {image:'banner',thumb:'thumbnail'};
class FileError extends Error {}
async function read(a,max,get){
    const url=new URL(a.url);
    if(url.origin!=='https://cdn.discordapp.com'||!/^\/(?:ephemeral-)?attachments\//.test(url.pathname)||
        !Number.isInteger(a.size)||a.size<1||a.size>max)throw new FileError('첨부 크기를 확인하세요. JSON은 100KB, 이미지는 각각 8MiB까지 가능해요.');
    const res=await get(url,{redirect:'error',signal:AbortSignal.timeout(15000)});
    if(!res.ok)throw new FileError('첨부파일을 다시 올려 주세요.');
    const chunks=[];
    let size=0;
    for await(const chunk of res.body){
        size+=chunk.length;
        if(size>max)throw new FileError('첨부파일 용량 초과');
        chunks.push(chunk);
    }
    return Buffer.concat(chunks);
}
function imageType(b){
    if(b.subarray(0,8).toString('hex')==='89504e470d0a1a0a')return 'png';
    if(b.subarray(0,3).toString('hex')==='ffd8ff')return 'jpg';
    if(/^GIF8[79]a/.test(b.toString('ascii',0,6)))return 'gif';
    if(b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP')return 'webp';
}
async function parse(attachments,get=fetch){
    const all=Array.from(attachments.values());
    const json=all.filter(a=>/\.json$/i.test(a.name));
    if(json.length!==1)throw new FileError('게시 명령어의 json 항목에 이벤트 JSON 파일 한 개를 첨부하세요.');
    const c=JSON.parse((await read(json[0],100000,get)).toString('utf8'));
    const images=all.filter(a=>a!==json[0]);
    const files=[],names={};
    for(const [key,base] of Object.entries(slots)){
        const wanted=c[key+'File'];
        if(wanted&&typeof wanted!=='string')throw new FileError('이미지 파일명 오류');
        const match=images.filter(a=>a.name===wanted||new RegExp('^'+base+'[.](png|jpe?g|webp|gif)$','i').test(a.name));
        if(match.length>1||(!match.length&&wanted))throw new FileError(base+' 이미지를 한 개씩 첨부하세요. 파일명을 확인해 주세요.');
        if(!match.length)continue;
        const a=match[0];
        images.splice(images.indexOf(a),1);
        const bytes=await read(a,limit,get);
        const type=imageType(bytes);
        if(!type||a.name.split('.').pop().toLowerCase().replace(/^jpeg$/,'jpg')!==type)
            throw new FileError('이미지 형식과 확장자를 확인하세요. PNG, JPEG, GIF, WebP를 지원해요.');
        names[key]=base+'.'+type;
        files.push({attachment:bytes,name:names[key]});
        c[key]='';
    }
    if(images.length)throw new FileError('배너는 banner.png, 썸네일은 thumbnail.gif처럼 이름을 지정하거나 편집기에서 선택한 원본을 첨부하세요.');
    return {c,files,names};
}
function retain(e,message){
    if(!Object.keys(e.media).length)return;
    e.retained=[];
    for(const [key,name] of Object.entries(e.media)){
        const a=message.attachments.find(x=>x.name===name);
        if(!a)continue;
        const url=new URL(a.url);
        e.retained.push({id:a.id,filename:name});
        e.media[key]=url.origin+url.pathname;
    }
}
module.exports={parse,retain,FileError};
