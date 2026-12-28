// The old profile, sources, attachments and facts remain authoritative originals.
// This projection is materialized only on the first explicit save.
const {createHash} = require('node:crypto');
const {isDeepStrictEqual} = require('node:util');

const columns = {
  basic: 'name englishName phone email chinese birthDate address zip nation gender military branch rank duty enlisted released discharge veteran disability location summary github blog linkedin role target skills techType level duration techRecord link version hobby employmentType desiredLocation salary availableDate',
  school: 'name org degree gpa scale start end schoolType admission status region campus classTime majorGpa credits leave course semester courseType courseCredits grade role short long proof evidence',
  work: 'name org role start end short long department contract place hours reason result proof evidence',
  training: 'name org start end short long track hours status role proof evidence',
  project: 'name org role start end short long tech team contribution result link proof evidence',
  activity: 'name org role start end short long track hours result tech proof evidence',
  award: 'name org grade role start event host organizer team short long proof evidence',
  certificate: 'name org credential start grade issued end role short long proof evidence',
  language: 'name org score start language grade credential announced end role short long proof evidence',
  essay: 'name situation action result question related team why lesson avoid summary role tech proof evidence',
};
const groups = ['basic','school','work','project','activity','award','certificate','essay'];
const group = kind => kind==='training'?'work':kind==='language'?'certificate':kind;
const access = {
  contact:['phone','email'], address:['address','zip','location'],
  military:['military','branch','rank','duty','enlisted','released','discharge'],
  self:['birthDate','nation','gender','veteran','disability','proof','evidence','credential','avoid','salary']
};
const dates = ['birthDate','enlisted','released','start','end','issued','announced','availableDate'];
const validDate = v => {
  if(!/^[1-9]\d{3}-(0[1-9]|1[0-2])(-\d{2})?$/.test(v))return false;
  const [y,m,d]=v.split('-').map(Number);
  return v.length===7 || (d>0 && d<=new Date(Date.UTC(y,m,0)).getUTCDate());
};
const sections = {
  educations:['school',{org:'school',name:'major',degree:'degree',status:'status',gpa:'gpa',scale:'gpaScale',majorGpa:'majorGpa'}],
  experiences:['work',{name:'position',org:'company',department:'department',contract:'employmentType',result:'achievements'}],
  projects:['project',{name:'name',org:'organization',role:'role',tech:'tech',result:'achievements',link:'url'}],
  activities:['activity',{name:'name',org:'organization',role:'role',result:'achievements',tech:'skills'}],
  awards:['award',{name:'name',org:'issuer',start:'date'}],
  certifications:['certificate',{name:'name',org:'issuer',credential:'credentialId',start:'acquiredDate'}],
  languages:['language',{name:'name',score:'score',grade:'level',start:'acquiredDate'}],
};
const isObject = x => x!==null && typeof x==='object' && !Array.isArray(x);
const list = x => Array.isArray(x)?x:[];
const hidden = x => !!(x?.sensitive||x?.hidden||x?.status==='excluded');
const sensitiveTitles = w => new Set(list(w.careerFacts).filter(f=>f?.sensitive&&f.title).map(f=>f.title));
const digest = x => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const populated = v => Array.isArray(v)?v.length>0:v!=null&&String(v).trim()!=='';
function oldDate(value,key){
  const text=value.trim();
  if(key==='end'&&/^(현재|재직\s*중|진행\s*중)$/.test(text))return '진행 중';
  const m=/^(\d{4})([./-])(\d{1,2})(?:\2(\d{1,2}))?$/.exec(text)||
    /^(\d{4})(년)\s*(\d{1,2})월(?:\s*(\d{1,2})일)?$/.exec(text);
  if(!m)return;
  const date=m[1]+'-'+m[3].padStart(2,'0')+(m[4]?'-'+m[4].padStart(2,'0'):'');
  if(validDate(date))return date;
}
function mapped(raw,map){
  const values={}, unmapped={...raw};
  for(const k of ['id','createdAt','updatedAt','verified','hidden','sensitive','attachmentIds'])delete unmapped[k];
  for(const [key,from] of Object.entries(map)){
    let value=raw[from];
    if(['tech','skills'].includes(key)&&Array.isArray(value)&&value.every(x=>typeof x==='string'))value=value.join(', ');
    if(typeof value!=='number' && (typeof value!=='string'||!value.trim()))continue;
    const text=dates.includes(key)?oldDate(String(value),key):String(value);
    if(!text)continue;
    values[key]=text;delete unmapped[from];
  }
  if(values.start&&values.end&&values.end!=='진행 중'){
    const n=Math.min(values.start.length,values.end.length);
    if(values.start.slice(0,n)>values.end.slice(0,n)){
      for(const k of ['start','end']){unmapped[map[k]]=raw[map[k]];delete values[k];}
    }
  }
  return {values,rest:Object.fromEntries(Object.entries(unmapped).filter(([,v])=>populated(v)))};
}

// Only a boolean verification on an old profile row attests to its formerly visible fields.
// Basic info, review queue items and converted AI strings never confer permission.
function inherited(kind,raw,v){
  const title=v.name||(['school','work'].includes(kind)&&v.org);
  const rawTitle=kind==='school'?raw.major||raw.school:kind==='work'?raw.position||raw.company:raw.name;
  if(raw.verified!==true||typeof rawTitle!=='string'||rawTitle!==title||!title?.trim()||title.trim()==='확인 필요'||kind==='essay'||kind==='basic')return [];
  const allowed=['name','org','start','end','degree','status','department','contract','role','tech','result','grade','score'];
  if(!['language','certificate'].includes(kind))allowed.push('long');
  return allowed.filter(k=>{
    if(!v[k]?.trim()||v[k].trim()==='확인 필요')return false;
    if(k==='tech'&&kind==='activity'&&!Array.isArray(raw.skills))return false;
    if(k==='tech'&&kind==='project'&&typeof raw.tech!=='string')return false;
    if(k==='result'&&typeof raw.achievements!=='string')return false;
    if(k==='start'||k==='end'){
      const sourceDate=kind==='award'?raw.date:['certificate','language'].includes(kind)?raw.acquiredDate:raw[k+'Date'];
      if(typeof sourceDate!=='string'||(!['award','language','certificate'].includes(kind)&&(raw.date||raw.acquiredDate)))return false;
    }
    const source={name:kind==='school'?'major':kind==='work'?'position':'name',
      org:kind==='school'?'school':kind==='work'?'company':['certificate','award'].includes(kind)?'issuer':'organization',
      degree:'degree',status:'status',department:'department',contract:'employmentType',role:'role',grade:'level',score:'score',long:'description'};
    if(source[k]&&typeof raw[source[k]]!=='string')return false;
    return true;
  });
}

function project(w,user={}){
  const entries=[], p=w.profile||{}, privateTitles=sensitiveTitles(w);
  function add(origin,kind,raw,{values,rest}){
    const privateRow=hidden(raw)||privateTitles.has(values.name)||(['school','work'].includes(kind)&&privateTitles.has(values.org));
    const checked=privateRow?[]:inherited(kind,raw,values);
    entries.push({id:origin,origin,kind,values,checked,...(privateRow?{private:true}:{}),
      ...(Object.keys(rest).length?{unmapped:rest}:{})});
  }
  const base={...p};
  for(const key of Object.keys(sections))delete base[key];
  if(!list(p.educations).length&&typeof p.education==='string')delete base.education;
  const basic=mapped(base,{name:'name',englishName:'englishName',phone:'phone',email:'email',address:'address',location:'location',
    link:'portfolio',role:'role',target:'target',summary:'summary',github:'github',blog:'blog',linkedin:'linkedin',birthDate:'birthDate',
    skills:'skills',employmentType:'employmentType',desiredLocation:'desiredLocation',salary:'salary',availableDate:'availableDate'});
  const military=list(p.militaryServices);
  if(military.length===1&&isObject(military[0])){
    const service=mapped(military[0],{branch:'branch',rank:'rank',duty:'role',discharge:'dischargeType',enlisted:'startDate',released:'endDate'});
    Object.assign(basic.values,service.values);
    if(Object.keys(service.rest).length)basic.rest.militaryServices=[service.rest];
    else delete basic.rest.militaryServices;
  }
  // Login defaults alone are not a career record.
  if(Object.keys(basic.rest).length||Object.keys(basic.values).some(k=>!['name','email'].includes(k)||basic.values[k]!==user[k])){
    add('profile','basic',base,basic);
  }
  for(const [key,[kind,map]] of Object.entries(sections)){
    list(p[key]).forEach((raw,i)=>{
      if(!isObject(raw))return;
      const dateMap=map.start?{}:{start:'startDate',end:'endDate'};
      const row=mapped(raw,{...map,...dateMap,long:'description'});
      if(kind==='school'&&list(raw.courses).length===1&&isObject(raw.courses[0])){
        const course=mapped(raw.courses[0],{course:'name',courseType:'category',courseCredits:'credits',grade:'grade'});
        Object.assign(row.values,course.values);
        if(!Object.keys(course.rest).length)delete row.rest.courses;
      }
      add(key+':'+i,kind,raw,row);
    });
  }
  if(!list(p.educations).length&&typeof p.education==='string'&&p.education.trim()){
    add('education','school',p,{values:{org:p.education},rest:{}});
  }
  list(w.stories).forEach((row,i)=>{
    if(isObject(row))add('stories:'+i,'essay',row,mapped(row,{name:'title',summary:'summary',role:'role',tech:'skills'}));
  });
  return {version:2,entries,none:[],plans:[],format:0,limit:'',grants:[],until:0};
}

// A version of the old server may have edited the originals. Compare content, not array
// positions. Moving a row or deleting a new copy must never re-import unchanged old rows.
function fingerprints(book,w){
  const linked=new Set(w.careerBook.entries.map(r=>r.factId).filter(Boolean));
  const facts=list(w.careerFacts).filter(f=>linked.has(f.id)).map(f=>{
    const {id,sourceIds,updatedAt,...content}=f;
    return [id,digest(content)];
  });
  const basic=book.entries.find(r=>r.kind==='basic');
  // The login name can change independently of the profile. Fingerprint the original
  // even when it contains only the login defaults and is omitted from the editor.
  const values=basic?.values||mapped(w.profile||{},{name:'name',email:'email'}).values;
  return {
    fields:Object.fromEntries(Object.entries(values).map(([k,v])=>[k,digest(v)])),
    rest:digest(basic?.unmapped||{}),
    facts:Object.fromEntries(facts),
    rows:Object.fromEntries(book.entries.filter(r=>r.kind!=='basic').map(r=>[r.origin,digest([r.kind,r.values,r.unmapped])]))
  };
}
function remember(w,user){
  w.careerOrigin=fingerprints(project(w,user),w);
}
function reconcile(w,user){
  if(!w.careerBook)return {book:project(w,user),legacyChanged:false};
  const old=w.careerOrigin;
  if(!old)return {book:w.careerBook,legacyChanged:false};
  const current=project(w,user), now=fingerprints(current,w);
  if(isDeepStrictEqual(old,now))return {book:w.careerBook,legacyChanged:false};
  const book=structuredClone(w.careerBook);
  const pointers=new Map();
  const originals=new Map(book.entries.filter(r=>r.origin).map(r=>[r.origin,r]));
  for(const [origin,key] of Object.entries(old.rows)){
    if(!pointers.has(key))pointers.set(key,[]);
    pointers.get(key).push(originals.get(origin));
    const row=originals.get(origin);
    if(row)delete row.origin;
  }
  for(const row of book.entries){
    if(!row.factId||old.facts?.[row.factId]===now.facts[row.factId])continue;
    const raw=list(w.careerFacts).find(f=>f.id===row.factId);
    delete row.unmappedDone;
    row.unmapped={...row.unmapped,'이전 검토함에서 바뀐 내용':raw||'기존 제안이 삭제됐어요.'};
  }
  const used=new Set(book.entries.map(r=>r.id));
  for(const row of current.entries){
    if(row.kind==='basic'){
      let dest=book.entries.find(r=>r.kind==='basic');
      if(!dest){
        dest={id:'profile',origin:'profile',kind:'basic',values:{},checked:[]};
        book.entries.unshift(dest);
      }
      for(const [k,value] of Object.entries(row.values)){
        if(now.fields[k]===old.fields[k]||dest.values[k]===value)continue;
        if(!dest.values[k]){
          dest.values[k]=value;
          dest.checked=dest.checked.filter(key=>key!==k);
        }else if(k==='skills'){
          dest.values.skills=[...new Set([...split(dest.values.skills),...split(value)])].join(', ');
          dest.checked=dest.checked.filter(key=>key!==k);
        }else{
          (book.pending??=[]).push({key:k,value});
        }
      }
      if(now.rest!==old.rest&&row.unmapped){
        delete dest.unmappedDone;
        dest.unmapped={...dest.unmapped,...row.unmapped};
      }
      continue;
    }
    const key=now.rows[row.origin];
    if(pointers.get(key)?.length){
      const prior=pointers.get(key).shift();
      if(prior)prior.origin=row.origin;
      continue;
    }
    const id=row.id;
    for(let n=1;used.has(row.id);n++)row.id=id+':'+n;
    used.add(row.id);
    row.checked=[];
    book.entries.push(row);
    book.none=book.none.filter(k=>k!==group(row.kind));
    for(const p of book.plans)if(p.id.startsWith('manual-')||list(w.applications).some(a=>a.id===p.id))p.order.push(row.id);
  }
  return {book,legacyChanged:true};
}
function migrate(w,user={}){
  return reconcile(w,user).book;
}
// Keep a conflicting imported basic value for review instead of replacing an edited field.
function importChanges(w,user,profile){
  const book=migrate(w,user);
  const candidate=project({profile}).entries.find(e=>e.kind==='basic');
  if(candidate){
    let dest=book.entries.find(r=>r.kind==='basic');
    if(!dest){
      dest={id:'profile',origin:'profile',kind:'basic',values:{},checked:[]};
      book.entries.unshift(dest);
    }
    for(const [key,value] of Object.entries(candidate.values)){
      if(key==='skills'||dest.values[key]===value)continue;
      if(!dest.values[key]){
        dest.values[key]=value;
        dest.checked=dest.checked.filter(k=>k!==key);
      }else if(!book.pending?.some(p=>p.key===key&&p.value===value)){
        (book.pending??=[]).push({key,value});
      }
    }
  }
  w.careerBook=book;
  remember(w,user);
}
function rollback(w,user) {
  if(!w.careerBook)return w;
  const {careerBook,careerRevision,careerOrigin,...original}=w;
  if(!isDeepStrictEqual(careerBook,migrate(original,user)))throw Error('변경한 자료가 있습니다. 원본과 새 자료를 먼저 따로 보존하세요.');
  return original;
}
// Keep the former import shape available to old clients and compare the entire proposal.
function profileFacts(profile){
  const derived=[];
  for(const item of list(profile.educations))if(item?.school)derived.push({category:'education',title:item.school,organization:item.school,period:[item.startDate,item.endDate].filter(Boolean).join(' ~ '),description:[item.major,item.degree,item.status,item.description].filter(Boolean).join(' · ')});
  for(const item of list(profile.experiences))if(item?.company||item?.position)derived.push({category:'experience',title:item.position||item.company,organization:item.company,period:[item.startDate,item.endDate].filter(Boolean).join(' ~ '),description:[item.department,item.employmentType,item.description].filter(Boolean).join(' · '),achievements:item.achievements});
  for(const item of list(profile.projects))if(item?.name)derived.push({category:'project',title:item.name,organization:item.organization,period:[item.startDate,item.endDate].filter(Boolean).join(' ~ '),description:[item.role,item.description,item.url].filter(Boolean).join(' · '),achievements:item.achievements,skills:String(item.tech??'').trim().slice(0,10000).split(',').map(x=>x.trim()).filter(Boolean)});
  for(const item of list(profile.certifications))if(item?.name)derived.push({category:'certification',title:item.name,organization:item.issuer,period:item.acquiredDate});
  for(const item of list(profile.languages))if(item?.name)derived.push({category:'language',title:item.name,period:item.acquiredDate,description:[item.level,item.score].filter(Boolean).join(' · ')});
  for(const item of list(profile.awards))if(item?.name)derived.push({category:'activity',title:item.name,organization:item.issuer,period:item.date,description:item.description});
  return derived;
}
function represented(w){
  const imports=new Set(list(w.careerSources).filter(s=>s.type==='career-note'&&typeof s.name==='string'&&s.name.startsWith('AI 채팅 가져오기 ')).map(s=>s.id));
  const candidates=list(w.careerFacts).filter(f=>f.status==='review'&&!f.sensitive&&
    (f.fromProfile===true||list(f.sourceIds).some(id=>imports.has(id))));
  if(!candidates.length)return new Set();
  function signature(f){
    const text=[f.category,f.title,f.organization,f.period,f.description,f.achievements].map(v=>String(v??'').trim());
    return JSON.stringify([...text,list(f.skills)]);
  }
  const originals=new Set(profileFacts(w.profile||{}).map(signature));
  return new Set(candidates.filter(f=>originals.has(signature(f))).map(f=>f.id));
}
const planRefs=['order','ids','omit','auto'];

// Early drafts used another identifier for a manually added profile. Move its
// references together, without mutating a stored book on read.
function canonicalProfile(book){
  const row=book.entries.find(r=>r?.kind==='basic');
  if(!row||row.id==='profile'||!validId(row.id))return book;
  const next=structuredClone(book);
  next.entries.find(r=>r.kind==='basic').id='profile';
  for(const p of next.plans)for(const k of planRefs){
    if(Array.isArray(p?.[k]))p[k]=p[k].map(id=>id===row.id?'profile':id);
  }
  return next;
}
function snapshot(w,user){
  const current=reconcile(w,user);
  const book=canonicalProfile(current.book), legacyChanged=current.legacyChanged;
  const keys=list(user.aiKeys).map(({id,name})=>({id,name:name||'연결 키'}));
  const revision=createHash('sha256').update(JSON.stringify([user.id,w.careerRevision,book,w.profile,w.stories,w.careerFacts,keys.map(k=>k.id)])).digest('hex');
  return {owner:user.id,revision,book,keys,legacyChanged,represented:[...represented(w)],stored:!!w.careerBook,profile:w.profile||{},facts:w.careerFacts||[],stories:w.stories||[]};
}
const unique = (v,ok) => Array.isArray(v)&&new Set(v).size===v.length&&v.every(ok);
const hasOnly = (v,keys) => isObject(v)&&Object.keys(v).every(k=>keys.includes(k));
const validId = id => typeof id==='string'&&/^[\w:-]{1,160}$/.test(id);
const digits = n => typeof n==='string'&&/^\d{0,6}$/.test(n);
const settings = x => [0,1,2].includes(x.format)&&digits(x.limit);
const validChecks = row => unique(row.checked,key=>typeof key==='string'&&isObject(row.values)&&
  Object.hasOwn(row.values,key)&&typeof row.values[key]==='string'&&row.values[key].trim()&&
  row.values[key].trim()!=='확인 필요'&&!access.self.includes(key));
// An archived plan is a frozen snapshot. A stale open tab can still save other edits.
function prepare(book,previous,w,deleted=[],blocked=[]){
  if(!Array.isArray(book?.plans)||!Array.isArray(book.entries)||!unique(deleted,validId))return false;
  if(book.pending!==undefined){
    if(!Array.isArray(book.pending)||!book.pending.every(p=>hasOnly(p,['key','value'])&&
       columns.basic.split(' ').includes(p.key)&&typeof p.value==='string'))return false;
    book.pending=book.pending.filter(p=>previous.pending?.some(old=>isDeepStrictEqual(old,p)));
  }
  if(!book.entries.every(isObject)||!unique(book.entries.map(r=>r.id),validId))return false;
  Object.assign(book,canonicalProfile(book));
  const present=new Set(book.entries.map(r=>r?.id));
  const removed=previous.entries.filter(r=>!present.has(r.id)).map(r=>r.id);
  if(removed.length!==deleted.length||removed.some(id=>!deleted.includes(id)))return false;
  const existing=new Map(previous.entries.map(r=>[r.id,r]));
  const sources=new Set(list(w.careerSources).map(x=>x.id));
  let originals;
  for(const row of book.entries){
    const old=existing.get(row.id);
    if(row.unmappedDone!==undefined&&row.unmappedDone!==true)return false;
    if(row.private!==undefined&&typeof row.private!=='boolean')return false;
    if(row.origin!==undefined&&typeof row.origin!=='string')return false;
    if(row.unmapped!==undefined&&!isObject(row.unmapped))return false;
    // Only the server supplies the original, warning and visibility. If another
    // tab removed the row, recover the warning from the retained source only.
    let source=old;
    if(!old&&(row.origin||row.unmapped)){
      originals??=new Map(project(w).entries.map(r=>[r.origin,r]));
      const candidate=originals.get(row.origin||row.id);
      if(candidate?.kind===row.kind&&isDeepStrictEqual(candidate.unmapped,row.unmapped))source=candidate;
    }
    if(!old||!isDeepStrictEqual(old.unmapped,row.unmapped))delete row.unmappedDone;
    if(!validChecks(row))return false;
    // A save already queued before the restore may still carry the former checks.
    if((row.private&&!old?.private)||(!old&&source?.private)||(old?.private&&!old.origin&&row.origin))row.checked=[];
    if(old?.origin)row.origin=old.origin;else delete row.origin;
    if(source?.unmapped)row.unmapped=source.unmapped;else delete row.unmapped;
    if(source?.private)row.private=true;else delete row.private;
    if(Array.isArray(row.sourceIds)){
      if(row.sourceIds.some(id=>typeof id!=='string'))return false;
      row.sourceIds=row.sourceIds.filter(id=>sources.has(id));
    }
  }
  const active=new Set(list(w.applications).map(a=>a.id));
  const prior=new Map(previous.plans.map(p=>[p.id,p]));
  const plans=[];
  for(const p of book.plans){
    if(!validId(p?.id))return false;
    const retired=!active.has(p.id)&&!p.id.startsWith('manual-');
    const previousPlan=prior.get(p.id);
    if(retired&&!previousPlan){blocked.push(p.id);continue;}
    const clean={...(retired?previousPlan:p)};
    for(const k of planRefs)if(Array.isArray(clean[k]))clean[k]=clean[k].filter(id=>!deleted.includes(id));
    if(retired&&!isDeepStrictEqual(p,clean))blocked.push(p.id);
    plans.push(clean);
  }
  book.plans=plans;
  return valid(book,previous,w,deleted);
}
function valid(book,previous,w,deleted=[]){
  if(!hasOnly(book,['version','entries','plans','none','limit','format','grants','until','grantFor','ignored','pending'])||
    book.version!==2||!settings(book)||!Array.isArray(book.entries)||!Array.isArray(book.plans)||
    !unique(book.none,k=>groups.includes(k)&&k!=='basic')||
    !unique(book.grants,k=>['contact','military','address'].includes(k)))return false;
  const original=new Map(previous.entries.map(r=>[r.id,r]));
  const sources=new Set(list(w.careerSources).map(x=>x.id));
  const facts=new Map(list(w.careerFacts).map(f=>[f.id,f]));
  if(book.ignored!==undefined&&!unique(book.ignored,id=>facts.has(id)||previous.ignored?.includes(id)))return false;
  if(book.pending!==undefined&&(!Array.isArray(book.pending)||!book.pending.every(value=>previous.pending?.some(p=>isDeepStrictEqual(p,value)))))return false;
  const ids=new Set(), linked=new Set();
  let basic=0;
  for(const row of book.entries){
    if(!hasOnly(row,['id','kind','origin','private','values','checked','sourceIds','factId','unmapped','unmappedDone'])||
      !validId(row.id)||ids.has(row.id)||typeof row.kind!=='string'||!Object.hasOwn(columns,row.kind)||
      (row.kind==='basic'&&++basic>1))return false;
    const old=original.get(row.id);
    if(row.unmappedDone!==undefined&&(row.unmappedDone!==true||!row.unmapped))return false;
    if(old&&old.factId!==row.factId)return false;
    // Two editors may have picked different categories for the same suggestion.
    if(old&&old.kind!==row.kind&&(!row.factId||row.id!=='fact-'+row.factId||row.kind==='basic'||old.kind==='basic'))return false;
    if(row.sourceIds!==undefined&&!unique(row.sourceIds,id=>sources.has(id)))return false;
    if(row.factId!==undefined){
      const fact=facts.get(row.factId);
      if(linked.has(row.factId)||(!old&&(!fact||fact.sensitive||fact.status==='excluded')))return false;
      linked.add(row.factId);
    }
    const v=row.values;
    if(!hasOnly(v,columns[row.kind].split(' '))||!Object.values(v).every(s=>typeof s==='string')||
      !validChecks(row))return false;
    for(const key of dates){
      if(!v[key]||validDate(v[key]))continue;
      if(key!=='end'||v.end!=='진행 중'||!['school','work','training','activity','project'].includes(row.kind))return false;
    }
    if(v.start&&v.end&&v.end!=='진행 중'&&(v.start!==old?.values.start||v.end!==old?.values.end)){
      const n=Math.min(v.start.length,v.end.length);
      if(v.start.slice(0,n)>v.end.slice(0,n))return false;
    }
    ids.add(row.id);
  }
  if(previous.entries.some(row=>!ids.has(row.id)&&!deleted.includes(row.id)))return false;
  const active=new Set([...list(w.applications),...previous.plans].map(a=>a.id));
  const plans=new Set();
  for(const p of book.plans){
    if(!hasOnly(p,['id','name','order','ids','omit','auto','caps','limit','format'])||!settings(p)||
       !validId(p.id)||plans.has(p.id)||typeof p.name!=='string'||!p.name.trim()||
       !hasOnly(p.caps,groups)||!Object.values(p.caps).every(digits)||
       ![p.ids,p.order,p.omit,p.auto===undefined?[]:p.auto].every(a=>unique(a,id=>ids.has(id))))return false;
    if(!active.has(p.id)&&!p.id.startsWith('manual-'))return false;
    plans.add(p.id);
  }
  return previous.plans.every(p=>plans.has(p.id));
}

// Keep the user's order for a restored application, without restoring a private grant.
function retire(w,ids){
  const book=w.careerBook;
  if(book?.grantFor?.applicationId&&ids.has(book.grantFor.applicationId)){
    delete book.grantFor;
    book.grants=[];
    book.until=0;
  }
}

// Limit first, then filter for disclosure. Never substitute a different record.
function fieldsResponse(w,plan,options={},keyId){
  const stored=w.careerBook||project(w);
  const book=canonicalProfile(stored);
  if(plan&&book!==stored)plan=book.plans.find(p=>p.id===plan.id)||plan;
  const result={version:2,records:[]};
  const hidden=sensitiveTitles(w);
  const sameScope=keyId&&book.grantFor?.keyId===keyId&&book.grantFor.applicationId===(plan?.id||'');
  const allowed=new Set(sameScope&&book.until>Date.now()?book.grants:[]);
  const deny=new Set(access.self);
  for(const tag of ['contact','address','military']){
    if(!allowed.has(tag)||(tag==='military'?options.includeMilitary:options.includeContact)!==true){
      access[tag].forEach(k=>deny.add(k));
    }
  }
  const rank=new Map((plan?.order||[]).map((id,i)=>[id,i]));
  const selected=new Set(plan?.ids), omit=new Set(plan?.omit), auto=new Set(plan?.auto);
  const byFact=new Map(list(w.careerFacts).map(f=>[f.id,f]));
  for(const key of groups){
    if(book.none.includes(key))continue;
    let rows=book.entries.filter(r=>group(r.kind)===key);
    if(plan){
      rows.sort((a,b)=>(rank.get(a.id)??rank.size)-(rank.get(b.id)??rank.size));
      const cap=plan.caps[key];
      if(cap===undefined||cap==='')rows=rows.filter(r=>selected.has(r.id)||auto.has(r.id)&&!omit.has(r.id));
      else{
        const available=rows.filter(row=>!omit.has(row.id));
        const include=new Set([...available.filter(r=>selected.has(r.id)),...available.filter(r=>!selected.has(r.id))].slice(0,Number(cap)));
        rows=available.filter(r=>include.has(r));
      }
    }
    rows.forEach((r,index)=>{
      const f=byFact.get(r.factId);
      if(r.private||hidden.has(r.values.name)||(['school','work'].includes(r.kind)&&hidden.has(r.values.org))||
        (r.factId&&(!f||f.sensitive||f.status==='excluded')))return;
      const fields={};
      for(const k of columns[r.kind].split(' ')){
        const v=r.values[k];
        if(!deny.has(k)&&r.checked.includes(k)&&v?.trim()&&v.trim()!=='확인 필요')fields[k]=v;
      }
      if(Object.keys(fields).length)result.records.push({id:r.id,kind:r.kind,group:key,priority:index+1,fields});
    });
  }
  return result;
}

function legacy(records){
  const profile={}, verifiedFacts=[];
  const category={school:'education',work:'experience',training:'experience',project:'project',activity:'activity',
    award:'activity',certificate:'certification',language:'language',essay:'other'};
  for(const {id,kind,fields:v} of records){
    if(kind==='basic'){
      for(const k of ['name','englishName','role','target','summary','github','linkedin','blog','email','phone','address','location']){
        if(v[k])profile[k]=v[k];
      }
      if(v.skills)profile.skills=split(v.skills);
      if(v.link)profile.portfolio=v.link;
    }else if(v.name||v.org){
      verifiedFacts.push({id,category:category[kind],title:v.name||v.org,organization:v.org||'',
        period:[v.start,v.end].filter(Boolean).join(' ~ '),description:[v.degree,v.status,v.department,v.contract,v.role,kind==='language'&&v.grade,v.score,v.long||v.short||v.action||v.summary].filter(Boolean).join(' · '),
        achievements:v.result||'',skills:split(v.tech)});
    }
  }
  return {profile,verifiedFacts};
}
function split(text){return (text||'').split(',').map(v=>v.trim()).filter(Boolean);}
module.exports={columns,access,migrate,rollback,snapshot,remember,importChanges,profileFacts,represented,prepare,valid,retire,fieldsResponse,legacy};
