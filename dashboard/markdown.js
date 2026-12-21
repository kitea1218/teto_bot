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
    // 줄마다 별도로 닫지 않고 문단 전체에서 여는 기호와 닫는 기호를 짝짓는다.
    function tokenize(s,stack){
        const parts=[];
        const tokens=/\\[\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]|(`+)(.+?)\1|\[([^\]\n]{1,512})\]\((https?:\/\/[^\s)]+)\)|https?:\/\/[^\s<>*|]+|\*+|_+|~~|\|\|/gi;
        let pos=0;
        for(const match of s.matchAll(tokens)){
            const [t,ticks,code,label,href]=match;
            if(match.index>pos)parts.push(s.slice(pos,match.index));
            pos=match.index+t.length;
            if(t.startsWith('\\')){parts.push(t.slice(1));continue}
            if(ticks){parts.push({code});continue}
            if(href||/^https?:/i.test(t)){
                try{
                    const url=new URL(href||t);
                    if(['https:','http:'].includes(url.protocol)){
                        parts.push({href:url.href,label:label||t});continue;
                    }
                }catch{}
                parts.push(t);continue;
            }
            if(t==='_'&&/\w/.test(s[match.index-1]||'')&&/\w/.test(s[pos]||'')){parts.push(t);continue}
            let rest=t;
            while(rest){
                const top=stack.at(-1);
                if(top&&rest.startsWith(top.mark)){
                    top.paired=true;stack.pop();parts.push({close:true});
                    rest=rest.slice(top.mark.length);continue;
                }
                if(stack.length>=16){parts.push(rest);break}
                const mark=rest.slice(0,2),open={mark};
                stack.push(open);parts.push(open);rest=rest.slice(mark.length);
            }
        }
        if(pos<s.length)parts.push(s.slice(pos));
        return parts;
    }
    function wrap(p,mark){
        const child=make(p,mark==='**'?'b':mark==='__'?'u':mark==='~~'?'s':mark==='||'?'span':'em');
        if(mark==='||'){
            child.className='spoiler';child.tabIndex=0;child.setAttribute('role','button');
            child.setAttribute('aria-label','스포일러 열기');
            child.onclick=()=>{child.classList.toggle('shown');child.setAttribute('aria-label',child.classList.contains('shown')?'스포일러 닫기':'스포일러 열기')};
            child.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();child.click()}};
        }
        return child;
    }
    function inline(row,parts,active){
        const parents=[row];
        for(const mark of active)parents.push(wrap(parents.at(-1),mark));
        for(const part of parts){
            const p=parents.at(-1);
            if(typeof part==='string')p.append(part);
            else if(part.code)make(p,'code').textContent=part.code;
            else if(part.href){
                const a=make(p,'a');a.href=part.href;a.target='_blank';a.rel='noopener noreferrer';
                a.title=part.href;a.textContent=part.label;
            }else if(part.close){active.pop();parents.pop()}
            else if(part.paired){active.push(part.mark);parents.push(wrap(p,part.mark))}
            else p.append(part.mark);
        }
    }
    let quote=false;
    function lines(text){
        const stack=[],rows=[],active=[];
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
            rows.push([row,tokenize(line,stack)]);
        }
        for(const [row,parts] of rows)inline(row,parts,active);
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
