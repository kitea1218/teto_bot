function eventEditor(root,guild,profile){
    const M=TetoEvent, key='teto-event-draft-'+guild, presets='teto-presets-'+guild;
    function read(k,fallback){try{return JSON.parse(localStorage.getItem(k))||fallback}catch{return fallback}}
    const saved=read(presets,[]);
    let c=read(key,M.create()),test,notice='';
    c.guild=guild;
    const add=(p,t,v,cls)=>el(p,t,v,cls);
    function button(p,title,fn,cls){
        const b=add(p,'button',title,cls);b.onclick=fn;return b;
    }
    function field(p,o,k,title,type='text',list){
        const l=add(p,'label',title);
        const a=add(l,list?'select':type==='area'?'textarea':'input');
        if(list)for(const [value,name] of list)a.append(new Option(name,value));
        else if(type!=='area')a.type=type;
        if(type==='checkbox')a.checked=o[k];else a.value=o[k]??'';
        a.oninput=()=>{
            o[k]=type==='checkbox'?a.checked:type==='number'?Number(a.value):a.value;
            changed();
        };
        return a;
    }
    function date(p,k,title){
        const a=field(p,{value:c[k]?new Date(Date.parse(c[k])+32400000).toISOString().slice(0,16):''},'value',title,'datetime-local');
        a.oninput=()=>{c[k]=a.value?a.value+':00+09:00':'';changed()};
    }
    function colors(p,o,k){
        const a=field(p,o,k,'버튼 색상','text',[[1,'파랑'],[2,'회색'],[3,'초록'],[4,'빨강']]);
        a.oninput=()=>{o[k]=Number(a.value);changed()};
    }
    function block(p,title,open=false){
        const d=add(p,'details');d.open=open;add(d,'summary',title);return d;
    }
    function changed(){
        test=M.init(c);notice='';
        try{localStorage.setItem(key,JSON.stringify(c))}catch{notice='브라우저에 초안을 저장할 수 없어요.'}
        preview();
    }
    function rebuild(){draw();changed()}
    function repeat(p,array,isSquad){
        array.forEach((f,i)=>{
            const row=add(p,'div',null,'unit');
            if(isSquad){
                field(row,f,'name','보직명');field(row,f,'limit','정원','number');
                field(row,f,'role','필요 역할 ID · 비우면 누구나');
                field(row,f,'label','버튼 문구');colors(row,f,'style');
            }
            field(row,f,'title','필드 제목');field(row,f,'body','필드 내용','area');
            const actions=add(row,'div',null,'flex');
            function move(n){array.splice(i+n,0,array.splice(i,1)[0]);rebuild()}
            button(actions,'위로',()=>move(-1)).disabled=i===0;
            button(actions,'아래로',()=>move(1)).disabled=i===array.length-1;
            button(actions,'삭제',()=>{array.splice(i,1);rebuild()}).disabled=isSquad&&array.length===1;
        });
        button(p,isSquad?'＋ 보직 추가':'＋ 필드 추가',()=>{
            array.push(isSquad?M.squad('보직 '+(array.length+1)):{title:'안내',body:'내용'});rebuild();
        }).disabled=c.fields.length+c.squads.length>=25||(isSquad&&array.length>=23);
    }
    let side;
    function draw(){
        const opened=[...root.querySelectorAll('details[open] summary')].map(x=>x.textContent);
        root.replaceChildren();
        const form=add(root,'section',null,'eventForm');
        side=add(root,'aside',null,'eventSide');
        const bar=add(form,'div',null,'flex');
        const select=add(bar,'select');select.setAttribute('aria-label','저장된 프리셋');
        select.append(new Option('프리셋 선택',''));
        saved.forEach((s,i)=>select.append(new Option(s.name,i)));
        select.onchange=()=>{if(select.value!==''){c=structuredClone(saved[select.value].c);c.guild=guild;rebuild()}};
        button(bar,'프리셋 저장',()=>{
            const name=prompt('프리셋 이름',c.event)?.trim();if(!name)return;
            const idx=saved.findIndex(x=>x.name===name);
            if(idx>=0&&!confirm('같은 이름의 프리셋을 바꿀까요?'))return;
            saved[idx<0?saved.length:idx]={name,c:structuredClone(c)};
            localStorage.setItem(presets,JSON.stringify(saved));rebuild();
        });
        button(bar,'새 이벤트',()=>{if(confirm('현재 초안을 초기화할까요?')){c=M.create();c.guild=guild;rebuild()}});
        const group=t=>block(form,t,opened.length?opened.includes(t):t==='공지 및 일정');
        const main=group('공지 및 일정');
        const channels=Object.entries(profile?.channels||{}).filter(([,v])=>v.guild===guild);
        const input=field(main,c,'channel','공지 채널 ID');
        if(channels.length){
            const pick=field(main,c,'channel','채널 선택','text',[['','직접 입력'],...channels.map(([id,x])=>[id,'#'+x.name])]);
            pick.oninput=()=>{input.value=c.channel=pick.value;changed()};
            input.oninput=()=>{pick.value=c.channel=input.value.trim();changed()};
        }
        field(main,c,'event','이벤트 이름');field(main,c,'time','행사 일시 · 표시 문구');
        date(main,'start','모집 시작 · 한국 시간 (비우면 즉시)');date(main,'end','모집 종료 · 한국 시간 (비우면 수동)');
        field(main,c,'content','일반 메시지','area');field(main,c,'ping','알림을 보낼 역할 ID · 선택');
        field(main,c,'title','임베드 제목');field(main,c,'body','본문','area');
        field(main,c,'color','강조 색상','color');field(main,c,'thumb','썸네일 HTTPS 주소');field(main,c,'image','배너 HTTPS 주소');
        field(main,c,'footer','하단 문구');
        repeat(group('추가 필드'),c.fields,false);
        const squads=group('보직과 신청 버튼');field(squads,c,'wait','정원 초과 시 대기열 사용','checkbox');repeat(squads,c.squads,true);
        const other=group('안내 문구와 공통 버튼');
        for(const [k,t] of Object.entries({empty:'빈 명단',early:'모집 전',open:'모집 중',closed:'마감',cancel:'취소 버튼',mine:'조회 버튼'}))field(other,c,k,t);
        colors(other,c,'cancelStyle');colors(other,c,'mineStyle');
        const replies=group('신청 결과 메시지');
        for(const [k,[t]] of Object.entries(M.replies))field(replies,c.replies,k,t,'area');
        add(form,'small','초안과 프리셋은 이 브라우저에 저장돼요.');
    }
    function preview(){
        side.replaceChildren();
        const box=add(side,'section',null,'example');
        const top=add(box,'div',null,'flex');add(top,'h2','Discord 미리보기');
        button(top,'신청 초기화',changed);
        const user={id:'123456789012345678',username:'신청자'};
        function fmt(t,i){return M.fill(test,t,i,user).replaceAll('<@'+user.id+'>','@신청자')}
        const header=add(box,'div',null,'flex');
        if(profile?.avatar){const img=add(header,'img');img.src=profile.avatar;img.width=34;img.style.borderRadius='50%'}
        add(header,'strong','테토봇');add(header,'small','모의 신청');
        add(box,'div',(c.ping?'<@&'+c.ping+'> ':'')+fmt(c.content));
        const embed=add(box,'article');embed.style.borderColor=c.color;
        function picture(url,thumb){
            if(!/^https:\/\//i.test(url))return;
            const img=add(embed,'img');img.referrerPolicy='no-referrer';img.src=url;
            if(thumb)img.className='thumb';
        }
        picture(c.thumb,true);add(embed,'h2',fmt(c.title));add(embed,'div',fmt(c.body));
        function show(f,i){add(embed,'strong',fmt(f.title,i));add(embed,'div',fmt(f.body,i))}
        c.fields.forEach(f=>show(f,-1));c.squads.forEach(show);
        picture(c.image,false);add(embed,'small',fmt(c.footer));
        const buttons=add(box,'div',null,'eventButtons');
        function action(k,t,style){
            const b=button(buttons,t,()=>{
                const result=M.act(test,k,user,()=>true);
                notice=result.text.replaceAll('<@'+user.id+'>','@신청자');preview();
            },'style'+style);
            b.disabled=k!=='mine'&&(M.phase(test)==='closed'||(typeof k==='number'&&!c.wait&&test.groups[k].members.length>=c.squads[k].limit));
        }
        c.squads.forEach((s,i)=>action(i,fmt(s.label,i),s.style));
        action('cancel',c.cancel,c.cancelStyle);action('mine',c.mine,c.mineStyle);
        if(notice)add(box,'p',notice);
        const send=card(side,'공지 게시');
        const download=button(send,'이벤트 JSON 다운로드',()=>{
            const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(c)],{type:'application/json'}));
            a.download='teto-event.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
        },'primary');
        try{M.validate(c);if(new Blob([JSON.stringify(c)]).size>100000)throw Error('파일 크기 초과')}
        catch(err){download.disabled=true;add(send,'p',err.message)}
        add(send,'div','관리자 채널에서 JSON 파일을 첨부하고 같은 메시지에 !테토이벤트 를 입력하세요. 공지는 즉시 게시되며 신청은 설정한 시간에 열려요.');
        add(send,'code','!테토이벤트 마감 메시지ID\n!테토이벤트 재개 메시지ID\n!테토이벤트 명단 메시지ID');
        add(send,'small','재개하면 기존 종료 시각이 해제돼요. 명단은 관리자 DM으로 전달돼요.');
        const help=block(send,'자동 치환 변수');
        add(help,'div','공통 · {event} {time} {total} {max} {status}\n보직 · {squad} {count} {limit} {remaining} {members} {waiting}\n개인 응답 · {user} {username} {position}');
    }
    draw();changed();
}
