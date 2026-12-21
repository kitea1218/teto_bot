// 입력 문자열은 HTML로 해석하지 않고, 허용한 서식만 요소로 만든다.
function renderDiscord(parent, source, raw=false) {
    parent.classList.add('discordText');
    const make=(p,tag,cls)=>{
        const node=document.createElement(tag);
        if(cls)node.className=cls;
        p.append(node);
        return node;
    };
    if(raw){parent.textContent=source;return}
    const tags={'***':'b','**':'b','*':'em','_':'em','__':'u','~~':'s','||':'span'};
    function inline(p,s,depth=0){
        if(depth>10){p.append(s);return}
        const tokens=/\\[\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]|`+|\[([^\]\n]{1,512})\]\((https?:\/\/[^\s)]+)\)|https?:\/\/[^\s<>]+|\*{1,3}|__?|~~|\|\|/gi;
        let at=0,m;
        while((m=tokens.exec(s))){
            const t=m[0],start=tokens.lastIndex;
            if(t==='_'&&/\w/.test(s[m.index-1]||''))continue;
            if(t[0]==='\\'){
                p.append(s.slice(at,m.index)+t[1]);at=start;continue;
            }
            if(m[2]||/^https?:/i.test(t)){
                let url;
                try{url=new URL(m[2]||t)}catch{continue}
                if(!['https:','http:'].includes(url.protocol))continue;
                p.append(s.slice(at,m.index));
                const a=make(p,'a');a.href=url.href;a.target='_blank';a.rel='noopener noreferrer';a.title=url.href;
                a.textContent=m[1]||t;at=start;continue;
            }
            let end=s.indexOf(t,start);
            while(end>=0&&s[end-1]==='\\'&&t[0]!=='`')end=s.indexOf(t,end+t.length);
            if(end<=start)continue;
            p.append(s.slice(at,m.index));
            const body=s.slice(start,end);
            if(t[0]==='`')make(p,'code').textContent=body;
            else{
                let child=make(p,tags[t]);
                if(t==='***')child=make(child,'em');
                if(t==='||'){
                    child.className='spoiler';child.tabIndex=0;child.setAttribute('role','button');
                    child.setAttribute('aria-label','스포일러 열기');
                    child.onclick=()=>{child.classList.toggle('shown');child.setAttribute('aria-label',child.classList.contains('shown')?'스포일러 닫기':'스포일러 열기')};
                    child.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();child.click()}};
                }
                inline(child,body,depth+1);
            }
            at=tokens.lastIndex=end+t.length;
        }
        p.append(s.slice(at));
    }
    let quote=false;
    function lines(text){
        for(let line of text.split('\n')){
            if(line.startsWith('>>> ')){quote=true;line=line.slice(4)}
            const row=make(parent,'div','mdLine');
            if(quote||line.startsWith('> ')){
                row.classList.add('mdQuote');
                if(!quote)line=line.slice(2);
            }
            const heading=/^(#{1,3}|-#) +/.exec(line);
            const list=/^( *)([-*]|\d{1,9}\.) +/.exec(line);
            if(heading){
                row.classList.add(heading[1]==='-#'?'mdSub':'mdH'+heading[1].length);
                line=line.slice(heading[0].length);
            }else if(list){
                row.style.marginLeft=Math.min(6,list[1].length/2)*1.2+'em';
                row.classList.add('mdList');
                make(row,'span').textContent=list[2].length===1?'• ':list[2]+' ';
                line=line.slice(list[0].length);
            }
            inline(row,line);
        }
    }
    const fence=/```(?:[\w+-]*\n)?([\s\S]*?)```/g;
    let offset=0,match;
    while((match=fence.exec(source))){
        const before=source.slice(offset,match.index).replace(/\n$/,'');
        if(before)lines(before);
        make(parent,'pre').textContent=match[1].replace(/\n$/,'');
        offset=fence.lastIndex+(source[fence.lastIndex]==='\n'?1:0);
    }
    if(offset<source.length)lines(source.slice(offset));
}
if(typeof module!=='undefined')module.exports=renderDiscord;
