// 선택 영역의 본문은 유지하고 기호만 추가하거나 제거한다.
function formatRange(value,start,end,mark,link){
    const text=value.slice(start,end);
    if(mark==='link'){
        const prefix='[',suffix=']('+link+')';
        return {start,end,text:prefix+text+suffix,from:start+1,to:end+1};
    }
    if(mark.endsWith(' ')){
        const left=start===0?0:value.lastIndexOf('\n',start-1)+1;
        const lines=value.slice(left,end).split('\n');
        const remove=lines.every(line=>line.startsWith(mark));
        const out=lines.map(line=>remove?line.slice(mark.length):mark+line.replace(/^(?:#{1,3}|-#|>|-) /,'')).join('\n');
        return {start:left,end,text:out,from:left,to:left+out.length};
    }
    const n=mark.length;
    if(start>=n&&value.slice(start-n,start)===mark&&value.slice(end,end+n)===mark){
        const left=start-n;
        return {start:left,end:end+n,text,from:left,to:left+text.length};
    }
    if(text.length>2*n&&text.startsWith(mark)&&text.endsWith(mark))
        return {start,end,text:text.slice(n,-n),from:start,to:end-2*n};
    return {start,end,text:mark+text+mark,from:start+n,to:end+n};
}
if(typeof module!=='undefined')module.exports=formatRange;
if(typeof document!=='undefined')(()=>{
    const node=(p,tag,cls,text)=>{
        const e=document.createElement(tag);e.className=cls;
        if(text)e.textContent=text;p.append(e);return e;
    };
    const panel=node(document.body,'div','formatFloat');panel.hidden=true;
    const btn=(p,label,desc,fn)=>{
        const b=node(p,'button','',label);b.type='button';b.title=desc;b.setAttribute('aria-label',desc);
        b.onmousedown=e=>e.preventDefault();b.onclick=fn;return b;
    };
    let target,mode='',drag=false;
    function close(){panel.hidden=true;mode='';panel.replaceChildren()}
    function locate(){
        if(!target?.isConnected)return close();
        const r=target.getBoundingClientRect();
        if(r.bottom<0||r.top>innerHeight)return close();
        let x=r.right-22,y=r.top,bottom=r.bottom;
        if(mode==='format'){
            // 입력란과 같은 글꼴과 폭으로 줄바꿈 위치를 계산한다.
            const m=node(document.body,'div','');
            const css=getComputedStyle(target);
            Object.assign(m.style,{position:'fixed',visibility:'hidden',left:r.left+'px',top:r.top+'px',
                boxSizing:'border-box',width:target.clientWidth+'px',font:css.font,letterSpacing:css.letterSpacing,
                lineHeight:css.lineHeight,padding:css.padding,whiteSpace:target.tagName==='INPUT'?'pre':'pre-wrap',
                overflowWrap:'break-word',pointerEvents:'none'});
            m.append(target.value.slice(0,target.selectionStart));
            const span=node(m,'span','',target.value.slice(target.selectionStart,target.selectionEnd));
            m.append(target.value.slice(target.selectionEnd));
            const rect=span.getClientRects()[0]||r;
            x=Math.max(r.left,Math.min(r.right,rect.left+rect.width/2-target.scrollLeft));
            y=Math.max(r.top,rect.top-target.scrollTop);bottom=y+rect.height;
            m.remove();
        }
        const h=panel.offsetHeight;
        panel.style.left=Math.max(6,Math.min(innerWidth-panel.offsetWidth-6,x-panel.offsetWidth/2))+'px';
        panel.style.top=Math.max(6,Math.min(innerHeight-h-6,y>h+9?y-h-7:bottom+7))+'px';
    }
    function replace(change){
        const a=target;close();a.focus({preventScroll:true});
        a.setRangeText(change.text,change.start,change.end,'end');
        a.setSelectionRange(change.from,change.to);
        a.dispatchEvent(new Event('input',{bubbles:true}));
        if(change.from!==change.to)show(a);
    }
    function apply(mark){
        const a=target;
        let url;
        if(mark==='link'){
            url=prompt('링크 주소를 입력하세요.','https://');
            if(!url)return;
            try{if(!/^https?:\/\//i.test(url))throw Error();url=new URL(url).href.replaceAll(')','%29')}
            catch{alert('http 또는 https 주소를 입력하세요.');return}
        }
        replace(formatRange(a.value,a.selectionStart,a.selectionEnd,mark,url));
    }
    const groups={
        '자주 쓰는':'📢 📣 📌 📅 🕗 ⏰ ✅ ❌ ⚠️ 🚨 🔥 ⭐ 💯 🎯 🏆 🎉 💬 📋 🔒 🔓 🔔 📝 👥 🎮',
        '전투':'🪖 🛡️ ⚔️ 🎖️ 🏅 🗺️ 🧭 📡 🚁 ✈️ 🚀 🚙 🚚 🚑 🚢 ⛽ 🧰 🔧 💥 🔫 🪂 🏳️ 🏴 🏁',
        '표정':'😀 😄 😆 😂 🤣 😍 🥰 😎 🤔 🤨 😭 🥹 🫡 😡 😱 🤯 💀 👀 👍 👎 👏 🙏 ❤️ 💜',
        '기호':'🔴 🟠 🟡 🟢 🔵 🟣 ⚫ ⚪ 🟥 🟧 🟨 🟩 🟦 🟪 ⬛ ⬜ 1️⃣ 2️⃣ 3️⃣ 4️⃣ 5️⃣ 6️⃣ 7️⃣ 8️⃣',
        '국기':'🇰🇷 🇺🇸 🇬🇧 🇩🇪 🇫🇷 🇨🇦 🇷🇺 🇺🇦 🇵🇱 🇮🇹 🇯🇵 🇨🇳 🇦🇺 🇫🇮 🇸🇪 🇳🇴 🇳🇱 🇪🇸 🇹🇷 🇧🇷 🇨🇿 🇩🇰 🇧🇪 🇪🇺'
    };
    function emoji(a){
        close();target=a;mode='emoji';panel.hidden=false;panel.className='formatFloat emojiBox';
        const bar=node(panel,'div','emojiTabs'),grid=node(panel,'div','emojiGrid');
        function choose(key){
            grid.replaceChildren();
            for(const b of bar.children)b.setAttribute('aria-pressed',String(b.textContent===key));
            for(const icon of groups[key].split(' '))btn(grid,icon,icon,()=>{
                const at=a.selectionEnd;
                replace({start:at,end:at,text:icon,from:at+icon.length,to:at+icon.length});
            });
            locate();
        }
        for(const key of Object.keys(groups))btn(bar,key,key,()=>choose(key));
        choose(Object.keys(groups)[0]);
    }
    function show(a){
        if(drag||mode==='emoji')return;
        if(!a?.matches?.('[data-format]')||a.selectionStart===a.selectionEnd)return close();
        if(mode==='format'&&target===a)return locate();
        close();target=a;mode='format';panel.hidden=false;panel.className='formatFloat';
        for(const [label,title,mark] of [['B','굵게','**'],['I','기울임','*'],['U','밑줄','__'],['S','취소선','~~'],['<>','코드','`'],['◩','스포일러','||'],['🔗','링크','link'],['H1','제목','# '],['❞','인용','> '],['•','목록','- ']]){
            if(a.tagName==='INPUT'&&mark.endsWith(' '))continue;
            btn(panel,label,title,()=>apply(mark));
        }
        btn(panel,'😀','이모지 삽입',()=>emoji(a));locate();
    }
    window.enableFormatTools=(a,allow)=>{
        if(allow)a.dataset.format='1';
        const wrap=node(a.parentElement,'div','emojiField');
        wrap.append(a);
        const b=btn(wrap,'😀','이모지 선택',()=>emoji(a));
        b.className='emojiOpen';
        a.addEventListener('select',()=>{if(document.activeElement===a)show(a)});
        a.addEventListener('keydown',e=>{
            if(!allow||e.isComposing||!(e.ctrlKey||e.metaKey)||a.selectionStart===a.selectionEnd)return;
            const mark={b:'**',i:'*',u:'__',k:'link'}[e.key.toLowerCase()];
            if(mark){e.preventDefault();target=a;apply(mark)}
        });
    };
    document.addEventListener('pointerdown',e=>{
        if(panel.contains(e.target))return;
        close();drag=e.target.matches('[data-format]');
    });
    document.addEventListener('pointerup',()=>{if(drag){drag=false;show(document.activeElement)}});
    document.addEventListener('pointercancel',()=>{drag=false;close()});
    document.addEventListener('selectionchange',()=>{if(!panel.contains(document.activeElement))show(document.activeElement)});
    document.addEventListener('keydown',e=>{if(e.key==='Escape')close()});
    document.addEventListener('scroll',e=>{if(mode&&!panel.contains(e.target))locate()},true);
    window.addEventListener('resize',()=>{if(mode)locate()});
})();
