// 편집기와 봇에서 같은 입력 규칙과 치환 방식을 사용한다.
const TetoEvent = (() => {
    const replies = {
        success:['신청 성공','{user}님, {squad} 신청 완료! ({count}/{limit})'],
        duplicate:['중복 신청','이미 {squad}에 신청했어요.'],
        full:['정원 마감','{squad} 모집이 마감됐어요.'],
        denied:['역할 부족','{squad} 신청에 필요한 역할이 없어요.'],
        early:['모집 시작 전','아직 모집 전이에요.'],
        closed:['모집 종료','모집이 종료됐어요.'],
        cancel:['신청 취소','{squad} 신청을 취소했어요.'],
        none:['신청 내역 없음','신청한 보직이 없어요.'],
        mine:['내 신청 확인','{squad} · {position}번째'],
        waiting:['대기 등록','{squad} 대기 {position}번이에요.'],
        checkWait:['대기 확인','{squad} 대기 {position}번이에요.'],
        promoted:['대기 승급','{event} · {squad}에 자리가 생겨 배정됐어요.'],
        error:['처리 오류','처리 중 문제가 생겼어요. 내 신청을 확인해 주세요.']
    };
    const squad = (name='새 소대',limit=4)=>({name,limit,role:'',style:1,label:'{squad} · {count}/{limit}',title:'{squad}  ({count}/{limit})',body:'{members}'});
    function create(){
        return {version:1,guild:'',channel:'',event:'MTC 24v24 정규전',time:'일시 미정',start:'',end:'',
            content:'',ping:'',title:'📣 {event}',body:'📅 {time}\n원하는 보직을 선택해 주세요. 중복 신청은 불가능합니다.',
            color:'#fa617c',image:'',thumb:'',footer:'전체 신청 {total}/{max}명 · {status}',
            open:'모집 중',closed:'모집 종료',early:'모집 예정',empty:'신청자 없음',
            cancel:'신청 취소',mine:'내 신청 확인',cancelStyle:4,mineStyle:2,wait:false,
            fields:[],squads:[squad('MBT 1소대'),squad('MBT 2소대'),squad('보병 1분대',8),squad('보병 2분대',8)],
            replies:Object.fromEntries(Object.entries(replies).map(([k,v])=>[k,v[1]]))};
    }
    const id=x=>typeof x==='string'&&/^\d{17,20}$/.test(x);
    function validate(c){
        const check=(ok,msg)=>{if(!ok)throw Error(msg)};
        const str=(s,n,optional=false)=>check(typeof s==='string'&&s.length<=n&&(optional||s.trim()),'빈 문구 또는 길이 초과 ('+n+'자)');
        check(c.version===1&&id(c.guild)&&id(c.channel),'서버와 공지 채널 ID를 확인하세요.');
        check(!c.ping||id(c.ping),'멘션 역할 ID를 확인하세요.');
        check(typeof c.wait==='boolean'&&/^#[0-9a-f]{6}$/i.test(c.color),'색상 또는 대기 설정 오류');
        for(const url of [c.image,c.thumb])if(url){str(url,1000);check(/^https:\/\//.test(url)&&new URL(url).protocol==='https:','HTTPS 이미지 주소를 입력하세요.')}
        for(const date of [c.start,c.end])if(date)check(typeof date==='string'&&Number.isFinite(Date.parse(date)),'모집 일시 오류');
        check(!c.start||!c.end||Date.parse(c.start)<Date.parse(c.end),'모집 종료는 시작 이후여야 해요.');
        for(const k of ['event','time','title','open','early','closed','empty'])str(c[k],160);
        str(c.content,1800,true);str(c.body,3500,true);str(c.footer,1000,true);
        str(c.mine,80);str(c.cancel,80);
        const style=x=>check([1,2,3,4].includes(x),'버튼 색상 오류');
        style(c.mineStyle);style(c.cancelStyle);
        check(Array.isArray(c.squads)&&c.squads.length>0&&c.squads.length<=23,'보직은 1~23개까지 가능해요.');
        check(Array.isArray(c.fields)&&c.fields.length+c.squads.length<=25,'필드와 보직 합계는 25개까지 가능해요.');
        const names=new Set();
        for(const s of c.squads){
            str(s.name,60);str(s.label,80);style(s.style);
            check(!names.has(s.name.trim()),'보직 이름이 중복돼요.');names.add(s.name.trim());
            check(Number.isInteger(s.limit)&&s.limit>=1&&s.limit<=100,'보직 정원은 1~100명입니다.');
            check(!s.role||id(s.role),'필요 역할 ID를 확인하세요.');
        }
        for(const f of [...c.fields,...c.squads]){str(f.title,256);str(f.body,1024)}
        for(const k of Object.keys(replies))str(c.replies[k],1500);
        return c;
    }
    const init=c=>({c,groups:c.squads.map(()=>({members:[],queue:[]})),closed:false});
    function phase(e,now=Date.now()){
        if(e.closed||now>=Date.parse(e.c.end))return 'closed';
        return now<Date.parse(e.c.start)?'early':'open';
    }
    function fill(e,text,i=-1,user={},position=0){
        const {c,groups}=e,s=c.squads[i],g=groups[i];
        const vars={event:c.event,time:c.time,total:groups.reduce((a,b)=>a+b.members.length,0),
            max:c.squads.reduce((a,b)=>a+b.limit,0),status:c[phase(e)],user:user.id?'<@'+user.id+'>':'',
            username:user.username||'',position,squad:s?.name,count:g?.members.length,limit:s?.limit,
            remaining:s?s.limit-g.members.length:undefined,waiting:g?.queue.length,
            // 기존 프리셋의 {members}도 개인 식별 정보 대신 인원수만 표시한다.
            members:g?.members.length ? '신청 '+g.members.length+'명' : c.empty};
        return text.replace(/\{(\w+)\}/g,(m,k)=>Object.hasOwn(vars,k)?vars[k]??'':m);
    }
    function act(e,action,user,hasRole){
        const {c,groups}=e;
        const reply=(key,i,pos=0)=>({key,text:fill(e,c.replies[key],i,user,pos).slice(0,2000)});
        const idx=groups.findIndex(g=>g.members.includes(user.id)||g.queue.includes(user.id));
        const g=groups[idx],waiting=g?.queue.includes(user.id);
        if(action==='mine')return g?reply(waiting?'checkWait':'mine',idx,(waiting?g.queue:g.members).indexOf(user.id)+1):reply('none');
        if(phase(e)!=='open')return reply(phase(e));
        if(action==='cancel'){
            if(!g)return reply('none');
            const list=waiting?g.queue:g.members;
            list.splice(list.indexOf(user.id),1);
            return {...reply('cancel',idx),changed:true,promote:waiting?null:idx};
        }
        if(g)return reply('duplicate',idx);
        const i=Number(action),s=c.squads[i],group=groups[i];
        if(!s)return reply('error');
        if(s.role&&!hasRole(s.role))return reply('denied',i);
        const full=group.members.length>=s.limit;
        if(full&&!c.wait)return reply('full',i);
        const list=full?group.queue:group.members;
        list.push(user.id);
        return {...reply(full?'waiting':'success',i,list.length),changed:true};
    }
    return {create,squad,validate,init,phase,fill,act,replies,id};
})();
if(typeof module!=='undefined')module.exports=TetoEvent;
