const plannerClock=value=>new Intl.DateTimeFormat('nl-NL',{timeZone:'Europe/Amsterdam',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(value));
const plannerDay=value=>new Intl.DateTimeFormat('nl-NL',{timeZone:'Europe/Amsterdam',day:'numeric',month:'short',year:'numeric'}).format(new Date(value));
const plannerSlot=value=>plannerDay(value)+' · '+plannerClock(value);
const plannerLastRound=config=>{
  const minutes=value=>/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(value)?Number(value.slice(0,2))*60+Number(value.slice(3)):NaN;
  const first=minutes(config.first),last=minutes(config.last),duration=Number(config.duration),changeover=Number(config.changeover),step=duration+changeover;
  if(!Number.isFinite(first)||!Number.isFinite(last)||last<first||!Number.isInteger(duration)||duration<1||!Number.isInteger(changeover)||changeover<0)return '';
  let actual=first+Math.floor((last-first)/step)*step;
  while(actual>=first&&(config.breaks||[]).some(pause=>actual<minutes(pause.end)&&actual+duration>minutes(pause.start)))actual-=step;
  if(actual<first)return '';
  if(actual+duration>1440)return '';
  const clock=value=>String(Math.floor(value/60)).padStart(2,'0')+':'+String(value%60).padStart(2,'0');
  return clock(actual)+' – '+clock(actual+duration);
};
const plannerConfigErrors={laatste_ronde_sluit_niet_aan:'De laatste starttijd sluit niet aan op de rondeduur en wisseltijd.',ongeldige_capaciteit:'Kies een bestaande ronde en een capaciteit van 1 tot 100.',ongeldige_planning:'Controleer de starttijden, rondeduur, capaciteit en inschrijfperiode.'};
const plannerError=e=>({tijdslot_betaling_loopt:'Dit tijdslot wordt vastgehouden voor een lopende betaling. Wacht op de betaalstatus voordat je de planning wijzigt.',tijdslot_geblokkeerd:'Dit tijdslot is geblokkeerd. Kies een andere tijd.',tijdslot_conflict:'Dit tijdslot is elders gewijzigd. De nieuwste planning is opgehaald; probeer opnieuw.',tijdslot_vol:'Dit tijdslot is net volgeboekt. Kies een andere tijd.',overlappende_boeking:'Deze deelnames overlappen of hebben onvoldoende pauze ertussen.',planning_conflict:'De planning is elders gewijzigd. Haal de nieuwste versie op.',boeking_conflict:'Deze inschrijving is elders gewijzigd. Haal de nieuwste versie op.',bestaande_inschrijvingen_eerst_plannen:'Er zijn bestaande inschrijvingen zonder tijdslot. Deze moeten eerst gecontroleerd worden verwerkt; de app verplaatst ze niet automatisch.',geboekte_tijdsloten_behouden:'Deze wijziging zou bestaande boekingen veranderen of de capaciteit overschrijden.',geen_beheerrechten:'Je hebt geen beheerrechten voor deze vereniging.',inschrijving_gesloten:'De inschrijving is gesloten.',persoonlijk_schutterprofiel_verplicht:'Gebruik een persoonlijk account met schutter-ID.'}[e.message]||'Dit is niet gelukt. Probeer opnieuw. Blijft het probleem bestaan, neem dan contact op met de beheerder.');

const PlannerBooking=({view,target,onSaved,onReload,saveNotice='',onEdited})=>{
  const mine=target||view.mine;
  const slotStatusScope=React.useId();
  const shooterName=target?(target.name||'Geselecteerde schutter'):(view.profile?.display_name||eppSession()?.account?.displayName||'Jouw schutterprofiel');

  const order=mine.payment,paymentLock=order&&['creating','open','pending','review'].includes(order.status);
  const paidBooking=view.match.payment_required&&mine.choices.length>0;
  const [choices,setChoices]=React.useState(()=>Object.fromEntries((paymentLock?order.choices:mine.choices).map(c=>[c.discipline,c.slotId])));
  const [days,setDays]=React.useState({});
  const [disciplineChoice,setDisciplineChoice]=React.useState(()=>(paymentLock?order.choices:mine.choices)[0]?.discipline||view.match.offered_disciplines[0]);
  const activeDiscipline=view.match.offered_disciplines.includes(disciplineChoice)?disciplineChoice:view.match.offered_disciplines[0];
  const chooseSlot=(discipline,id)=>{setChoices(p=>({...p,[discipline]:id}));setStatus('');onEdited?.();};
  const [revision,setRevision]=React.useState(mine.revision),[reason,setReason]=React.useState(''),[busy,setBusy]=React.useState(false),[status,setStatus]=React.useState(''),[conflict,setConflict]=React.useState(false);
  const baseline=React.useRef(Object.fromEntries(mine.choices.map(c=>[c.discipline,c.slotId]))),feedbackRef=React.useRef(null);
  React.useEffect(()=>{
    if(busy||mine.revision===revision)return;
    const latest=Object.fromEntries(mine.choices.map(c=>[c.discipline,c.slotId]));
    const same=(a,b)=>view.match.offered_disciplines.every(d=>(a[d]||'')===(b[d]||''));
    if(same(latest,baseline.current)||same(choices,baseline.current)){
      if(!same(latest,baseline.current))setChoices(latest);
      baseline.current=latest;setRevision(mine.revision);setConflict(false);
    }else{setConflict(true);setStatus('Deze inschrijving is elders gewijzigd. Haal de nieuwste versie op.');}
  },[mine.revision,revision,busy]);
  React.useEffect(()=>{if(status)feedbackRef.current?.scrollIntoView({block:'center',behavior:'smooth'});},[status]);
  const open=view.managing||(view.planner.published&&Date.now()>=Date.parse(view.planner.opens_at)&&Date.now()<=Date.parse(view.planner.closes_at));
  const canBook=target||view.profile;
  const selected=Object.values(choices).some(Boolean);
  const changed=view.match.offered_disciplines.some(d=>(choices[d]||'')!==(mine.choices.find(c=>c.discipline===d)?.slotId||''));
  const save=async cancel=>{
    if(busy||paymentLock||conflict||!open||!canBook||(!cancel&&!selected))return;setBusy(true);setStatus('');onEdited?.();
    try{
      if(!cancel&&view.match.payment_required&&!mine.choices.length){
        if(target)throw Error('betaling_verplicht');
        const r=await eppCall('epp-payments',{clubId:CLUB_ID,action:'checkout',matchId:view.match.id,choices:Object.entries(choices).filter(([,id])=>id).map(([discipline,slotId])=>({discipline,slotId})),expectedRevision:revision});
        if(r.order?.status==='open'&&r.order.checkoutUrl){paymentNavigate(r.order.checkoutUrl);return;}
        await onSaved(false);return;
      }
      await eppCall('epp-planner',{clubId:CLUB_ID,action:'book',matchId:view.match.id,shooterId:target?.shooterId,choices:cancel?[]:Object.entries(choices).filter(([,id])=>id).map(([discipline,slotId])=>({discipline,slotId})),expectedRevision:revision,reason});
      const message=await onSaved(cancel);setStatus(message||(cancel?'Online afgemeld':'Boeking online bevestigd'));
    }catch(e){setStatus(view.match.payment_required?paymentError(e):plannerError(e));setConflict(e.message==='boeking_conflict');}finally{setBusy(false);}
  };
  return h('section',{className:'booking-form',style:{display:'grid',gap:12}},
    h('ol',{className:'booking-steps','aria-label':'Inschrijfstappen'},h('li',{'aria-current':!selected?'step':undefined},'1 · Kies je tijdslot'),h('li',{'aria-current':selected&&changed?'step':undefined},'2 · Controleer en bevestig'),h('li',{'aria-current':mine.choices.length&&!changed?'step':undefined},'3 · Ingeschreven')),
    h('h3',{style:{fontSize:18,margin:0}},target?(mine.choices.length?'Inschrijving wijzigen: ':'Schutter inschrijven: ')+target.name:'Jouw inschrijving'),
    view.match.payment_required&&h('p',{className:'hint'},'€12 per discipline. Kies Standaard, Optics of beide (€24). Je inschrijving is definitief na betaling aan de organiserende vereniging.'),
    order&&h(PaymentStatus,{order,matchId:view.match.id,onUpdated:onReload}),
    paidBooking&&h('p',{className:'hint'},'Je kunt de tijdsloten van je betaalde disciplines wijzigen. Neem voor een andere disciplinekeuze of terugbetaling contact op met de organisator.'),
    !canBook&&h('p',{className:'hint'},'Een persoonlijk schutterprofiel is nodig om te boeken.'),
    !open&&h('p',{className:'hint'},Date.now()<Date.parse(view.planner.opens_at)?'Inschrijving opent '+plannerSlot(view.planner.opens_at):'Inschrijving gesloten'),
    view.match.offered_disciplines.length>1&&h('nav',{className:'booking-disciplines','aria-label':'Kies je discipline'},view.match.offered_disciplines.map(d=>{
      const label=d==='pistool'?'Standaard':d==='optiek'?'Optics':EPP_DISCIPLINES.find(x=>x.id===d)?.label||d;
      const slot=view.slots.find(s=>s.id===choices[d]);
      return h('button',{key:d,type:'button',className:'btn btn-ghost','aria-label':label,'aria-pressed':activeDiscipline===d,disabled:busy,onClick:()=>setDisciplineChoice(d)},label,slot&&h('small',null,plannerClock(slot.starts_at)));
    })),
    [activeDiscipline].filter(Boolean).map(d=>{
      const dates=[...new Set(view.slots.map(s=>plannerDay(s.starts_at)))];
      const chosen=view.slots.find(s=>s.id===choices[d]);
      const day=days[d]||(chosen?plannerDay(chosen.starts_at):dates[0]);
      const choose=id=>chooseSlot(d,id);
      return h('fieldset',{key:d,disabled:busy||paymentLock||!open||!canBook,style:{border:0,padding:0,margin:'8px 0',minWidth:0}},
        h('legend',{style:{fontWeight:800,marginBottom:10}},EPP_DISCIPLINES.find(x=>x.id===d)?.label||d),
        h('div',{className:'booking-dates',role:'group','aria-label':'Wedstrijddag '+d,style:{display:'flex',flexWrap:'wrap',gap:8,marginBottom:12}},dates.length===1?h('span',{className:'hint'},dates[0]):dates.map(date=>h('button',{key:date,type:'button','aria-pressed':date===day,className:'btn '+(date===day?'btn-gold':'btn-ghost'),style:{padding:'10px 12px',fontSize:14},onClick:()=>setDays(p=>({...p,[d]:date}))},date))),
        h('div',{className:'booking-slots',role:'radiogroup','aria-label':'Tijdslot '+d,style:{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(105px,1fr))',gap:8}},view.slots.filter(s=>plannerDay(s.starts_at)===day).map(s=>{
          const own=mine.choices.some(c=>c.slotId===s.id),full=s.booked>=s.capacity&&!own,past=Date.parse(s.starts_at)<=Date.now(),selected=choices[d]===s.id;
          const reserved=mine.choices.some(c=>c.discipline===d&&c.slotId===s.id),blocked=s.blocked&&!reserved;
          const shortLabel=discipline=>discipline==='pistool'?'Standaard':discipline==='optiek'?'Optics':EPP_DISCIPLINES.find(x=>x.id===discipline)?.label||discipline;
          const confirmed=mine.choices.filter(c=>c.slotId===s.id);
          const pending=view.match.offered_disciplines.filter(discipline=>choices[discipline]===s.id&&!confirmed.some(c=>c.discipline===discipline));
          const labels=[...confirmed.map(c=>'Gereserveerd · '+shortLabel(c.discipline)),...pending.map(discipline=>'Nog bevestigen · '+shortLabel(discipline))];
          const statusId=slotStatusScope+'-'+s.id;
          return h('button',{key:s.id,type:'button',role:'radio','aria-checked':selected,'data-own-reservation':confirmed.length>0?'true':undefined,'data-pending-selection':pending.length>0?'true':undefined,'aria-describedby':labels.length?statusId:undefined,'aria-label':plannerSlot(s.starts_at)+(s.blocked?' · Geblokkeerd':full?' · Vol':past?' · Verstreken':''),disabled:blocked||full||past,className:'btn '+(selected?'btn-gold':'btn-ghost'),style:{display:'grid',gap:5,minHeight:88,padding:'12px 8px',borderRadius:8,opacity:blocked||full||past?0.4:1},onClick:()=>choose(s.id)},h('strong',{style:{fontSize:18}},plannerClock(s.starts_at)),h('small',{style:{fontSize:12,fontWeight:600}},s.blocked?'Geblokkeerd':full?'Vol':past?'Verstreken':Math.max(0,s.capacity-s.booked)+' vrij'),h('span',{id:statusId,className:'booking-slot-labels'},labels.map(label=>h('small',{key:label},label))));
        })),
        !dates.length&&h('p',{className:'hint'},'Nog geen tijdsloten beschikbaar.')

      );
    }),
    view.match.offered_disciplines.filter(d=>choices[d]).map(d=>{const chosen=view.slots.find(s=>s.id===choices[d]);return chosen?h('section',{key:d,className:'booking-selection','aria-label':'Inschrijving van '+shooterName+' · '+(EPP_DISCIPLINES.find(x=>x.id===d)?.label||d)},
          h('div',{className:'booking-selection-label'},'Inschrijving van'),
          h('strong',{className:'booking-selection-name'},shooterName),
          h('div',{className:'booking-selection-discipline'},EPP_DISCIPLINES.find(x=>x.id===d)?.label||d),
          h('div',{className:'booking-selection-time'},plannerSlot(chosen.starts_at)+' – '+plannerClock(chosen.ends_at)),
          h('div',{className:'booking-selection-footer'},
            h('span',{className:'booking-selection-status'},mine.choices.some(c=>c.discipline===d&&c.slotId===chosen.id)?'Bevestigde inschrijving':paymentLock?'In afwachting van betaling':'Keuze nog bevestigen'),
            h('button',{type:'button',className:'btn btn-ghost',disabled:busy||paymentLock||!open||!canBook,onClick:()=>chooseSlot(d,'')},'Niet deelnemen'))):null;}),
    target&&h('label',null,'Reden wijziging',h('input',{className:'txt-in',value:reason,disabled:busy,onChange:e=>setReason(e.target.value)})),
    !selected&&open&&canBook&&h('p',{className:'hint',role:'status',style:{margin:0}},'Nog geen tijdslot gekozen.'),
    changed&&mine.choices.length>0&&h('p',{className:'hint',role:'status',style:{margin:0}},'Bevestig je nieuwe tijdslot. Daarna komt je oude tijdslot automatisch vrij.'),
    (status||saveNotice)&&h('p',{ref:feedbackRef,className:'hint',role:status?'alert':'status',style:{margin:0,fontWeight:800}},status||saveNotice),
    conflict&&h('button',{className:'btn btn-ghost',disabled:busy,onClick:()=>{if(confirm('Niet opgeslagen wijzigingen vervallen. Nieuwste inschrijving ophalen?'))onReload();}},'Nieuwste inschrijving ophalen'),
    mine.choices.length>0&&!changed?h('p',{className:'hint',role:'status',style:{margin:0,fontWeight:800}},'Gereserveerd'):h('button',{className:'btn btn-gold',style:{opacity:!selected?0.45:1},disabled:busy||paymentLock||conflict||!open||!canBook||!selected||(target&&reason.trim().length<3)||(view.match.payment_required&&!mine.choices.length&&!!target)||(paidBooking&&view.match.offered_disciplines.some(d=>!!choices[d]!==mine.choices.some(c=>c.discipline===d))),onClick:()=>save(false)},busy?'Opslaan...':mine.choices.length>0?'Gewijzigd slot bevestigen':view.match.payment_required?'Betalen en inschrijven · '+paymentMoney(Object.values(choices).filter(Boolean).length*1200):'Tijdsloten bevestigen'),
    mine.choices.length>0&&h('button',{className:'btn btn-danger',disabled:busy||paymentLock||conflict||!open||(target&&reason.trim().length<3),onClick:()=>{if(confirm(view.match.payment_required?'Deze inschrijving afmelden? Terugbetaling gaat niet automatisch; neem hiervoor contact op met de organisator.':'Deze wedstrijdinschrijving afmelden?'))save(true);}},'Afmelden'),
    busy&&h('p',{className:'hint',role:'status'},'Reservering online opslaan...')
  );
};

const PlannerEditor=({view,onSaved,onReload,saveNotice='',onEdited})=>{
  const m=view.match;
  const defaults={first:'09:00',last:'16:00',duration:30,changeover:0,capacity:4,gap:0,opens:m.registration_opens_on?m.registration_opens_on+'T00:00':new Date().toISOString(),closes:new Date(m.match_date+'T08:00:00+01:00').toISOString(),breaks:[],overrides:[],published:false};
  const [config,setConfig]=React.useState(view.planner?.config||defaults),[busy,setBusy]=React.useState(false),[status,setStatus]=React.useState(''),[confirmed,setConfirmed]=React.useState(false);
  const [revision]=React.useState(view.planner?.revision||0),[conflict,setConflict]=React.useState(false);
  const inputValue=(value,type)=>type==='number'&&value!==''?Number(value):value;
  const field=(key,label,type)=>h('label',{key},label,h('input',{className:'txt-in',type,value:config[key],required:true,min:type==='number'?key==='capacity'||key==='duration'?1:0:undefined,max:type==='number'?key==='capacity'?100:180:undefined,onChange:e=>setConfig(p=>({...p,[key]:inputValue(e.target.value,type)}))}));
  const dateField=(key,label)=>{
    const local=new Date(config[key]);const text=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(config[key])?config[key]:Number.isNaN(local.valueOf())?'':new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Amsterdam',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(local).replace(' ','T');
    return h('label',{key},label,h('input',{className:'txt-in',type:'datetime-local',required:true,disabled:key==='opens'&&!!m.registration_opens_on,value:key==='opens'&&m.registration_opens_on?m.registration_opens_on+'T00:00':text,onChange:e=>{if(e.target.value)setConfig(p=>({...p,[key]:e.target.value}));}}));
  };
  const list=(key,labels)=>h('div',null,config[key].map((row,i)=>h('div',{key:i,style:{display:'flex',gap:8,flexWrap:'wrap',alignItems:'end'}},labels.map(([k,label,type])=>h('label',{key:k,style:{flex:'1 1 100px'}},label,h('input',{className:'txt-in',type,required:true,min:type==='number'?1:undefined,max:type==='number'?100:undefined,value:row[k],onChange:e=>setConfig(p=>({...p,[key]:p[key].map((r,j)=>j===i?{...r,[k]:inputValue(e.target.value,type)}:r)}))}))),h('button',{type:'button',className:'btn btn-ghost','aria-label':'Verwijder '+key+' '+(i+1),onClick:()=>setConfig(p=>({...p,[key]:p[key].filter((_,j)=>j!==i)}))},'×'))),h('button',{type:'button',className:'btn btn-ghost',onClick:()=>setConfig(p=>({...p,[key]:[...p[key],key==='breaks'?{start:'12:00',end:'13:00'}:{start:'09:00',capacity:p.capacity}]}))},key==='breaks'?'+ Pauze':'+ Afwijkende capaciteit'));
  return h('form',{className:'planner-form',style:{display:'grid',gap:12},onInvalid:e=>{const group=e.target.closest('details');if(group)group.open=true;},onChange:()=>{setStatus('');onEdited?.();},onSubmit:async e=>{
    e.preventDefault();if(busy||!confirmed)return;setBusy(true);setStatus('');onEdited?.();
    try{await eppCall('epp-planner',{clubId:CLUB_ID,action:'configure',matchId:m.id,config,expectedRevision:revision});const message=await onSaved();setStatus(message||'Planning online opgeslagen');}
    catch(error){setStatus(plannerConfigErrors[error.message]||plannerError(error));setConflict(error.message==='planning_conflict');}finally{setBusy(false);}
  }},h('h3',{style:{fontSize:18}},'Planning instellen'),h('p',{className:'hint'},eppFmtMatchDates(m)),h('fieldset',{disabled:busy,style:{border:0,padding:0,minWidth:0,display:'grid',gap:12}},
    h('fieldset',{className:'planner-group'},h('legend',null,'Tijden en capaciteit'),h('div',{className:'planner-fields'},
    field('first','Eerste ronde start','time'),field('last','Laatste ronde start uiterlijk','time'),field('duration','Rondeduur (minuten)','number'),field('changeover','Wisseltijd (minuten)','number'),
    plannerLastRound(config)&&h('p',{className:'hint',role:'status',style:{margin:0}},'Laatste ronde: '+plannerLastRound(config)),
    field('capacity','Schietplaatsen per ronde','number'),field('gap','Minimale pauze tussen deelnames (minuten)','number'))),
    h('details',{className:'form-disclosure'},h('summary',null,'Pauzes en uitzonderingen'),
    list('breaks',[['start','Pauze vanaf','time'],['end','Pauze tot','time']]),list('overrides',[['start','Start ronde','time'],['capacity','Schietplaatsen','number']])),
    h('fieldset',{className:'planner-group'},h('legend',null,'Inschrijving en publiceren'),h('div',{className:'planner-fields'},dateField('opens','Inschrijving opent'),dateField('closes','Inschrijving sluit'))),
    m.registration_opens_on&&h('p',{className:'hint'},'De openingsdatum is ingesteld bij de wedstrijd. Pas deze aan via Wedstrijd bewerken.'),
    h('label',{className:'chk-row'},h('input',{type:'checkbox',checked:config.published,onChange:e=>setConfig(p=>({...p,published:e.target.checked}))}),'Planner publiceren'),
    h('label',{className:'chk-row'},h('input',{type:'checkbox',checked:confirmed,onChange:e=>setConfirmed(e.target.checked)}),'Onze vereniging organiseert deze wedstrijd'),
    h('button',{type:'submit',className:'btn btn-gold',disabled:!confirmed},busy?'Opslaan...':'Planning opslaan')),
    (status||saveNotice)&&h('p',{className:'hint',role:conflict?'alert':'status',style:{margin:0,padding:'10px 0',fontWeight:700}},status||saveNotice),conflict&&h('button',{type:'button',className:'btn btn-ghost',disabled:busy,onClick:()=>{if(confirm('Niet opgeslagen wijzigingen vervallen. Nieuwste planning ophalen?'))onReload();}},'Nieuwste planning ophalen'));
};

const PlannerSlotBlocks=({view,onSaved})=>{
  const [day,setDay]=React.useState(''),[busy,setBusy]=React.useState(false),[status,setStatus]=React.useState('');
  const dates=[...new Set(view.slots.map(s=>plannerDay(s.starts_at)))];
  const selectedDay=dates.includes(day)?day:dates[0];
  const toggle=async slot=>{
    if(busy)return;setBusy(true);setStatus('');
    try{
      await eppCall('epp-planner',{clubId:CLUB_ID,action:'set_slot_block',matchId:view.match.id,slotId:slot.id,blocked:!slot.blocked,expectedRevision:slot.block_revision||0});
      const latest=await onSaved();
      setStatus(plannerSlot(slot.starts_at)+(slot.blocked?' vrijgegeven.':' geblokkeerd voor nieuwe inschrijvingen.')+(latest?'':' Vernieuw de planning om de actuele status te zien.'));
    }catch(error){
      if(error.message==='tijdslot_conflict')await onSaved();
      setStatus(plannerError(error));
    }finally{setBusy(false);}
  };
  return view.planner&&h('details',{className:'card',style:{padding:14}},
    h('summary',{style:{fontWeight:700}},'Tijdblokken blokkeren en vrijgeven'),
    h('p',{className:'hint'},'Blokkeer een tijdslot voor nieuwe inschrijvingen. Bestaande reserveringen blijven behouden. Geef het tijdslot weer vrij om inschrijven mogelijk te maken.'),
    dates.length>1&&h('label',null,'Wedstrijddag',h('select',{'aria-label':'Wedstrijddag',className:'txt-in',value:selectedDay,onChange:e=>setDay(e.target.value)},dates.map(date=>h('option',{key:date,value:date},date)))),
    h('div',{style:{display:'grid',gap:8,marginTop:12}},view.slots.filter(s=>plannerDay(s.starts_at)===selectedDay).map(slot=>h('div',{key:slot.id,style:{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center',justifyContent:'space-between',padding:'8px 0',borderBottom:'1px solid '+C.border}},
      h('div',null,h('strong',null,plannerClock(slot.starts_at)+' – '+plannerClock(slot.ends_at)),h('div',{className:'hint'},(slot.blocked?'Geblokkeerd':'Beschikbaar')+' · '+slot.booked+'/'+slot.capacity+' gereserveerd')),
      h('button',{type:'button',className:'btn btn-ghost',disabled:busy,'aria-label':(slot.blocked?'Vrijgeven ':'Blokkeren ')+plannerSlot(slot.starts_at),onClick:()=>toggle(slot)},slot.blocked?'Vrijgeven':'Blokkeren')))),
    status&&h('p',{className:'hint',role:'status',style:{fontWeight:700}},status));
};

const PlannerDayCapacity=({slots})=>{
  const days=EppPlannerCapacity.summarize(slots);
  return h('section',{'aria-label':'Capaciteit per wedstrijddag',style:{display:'grid',gap:6}},days.map(day=>h('p',{key:day.day,className:'hint',style:{margin:0}},eppFmtDate(day.day)+' · '+day.slots+' tijdsloten · maximaal '+day.maxShooters+' schutters · '+day.free+' vrije plaatsen')),h('details',{className:'capacity-summary'},h('summary',null,'Hoe telt de capaciteit?'),h('p',{className:'hint'},'Maximum bij één discipline per schutter. Wie standaard én optics schiet gebruikt twee plaatsen. Geblokkeerde, niet-gereserveerde plaatsen tellen niet mee.')));
};

const PlannerPdfExport=({matchId})=>{
  const [busy,setBusy]=React.useState(false),[error,setError]=React.useState(''),[file,setFile]=React.useState(null);
  const lock=React.useRef(false),request=React.useRef(0);
  React.useEffect(()=>()=>{request.current++;},[matchId]);
  React.useEffect(()=>()=>{if(file?.url)URL.revokeObjectURL(file.url);},[file]);
  const download=async()=>{
    if(lock.current)return;lock.current=true;setBusy(true);setError('');setFile(null);const sequence=++request.current;
    try{
      const latest=await eppCall('epp-planner',{clubId:CLUB_ID,action:'view',matchId});
      if(sequence!==request.current)return;
      if(latest.managing!==true)throw Error('Je hebt geen beheerrechten voor deze wedstrijd.');
      const result=await EppPlannerPdf.create(latest);
      if(sequence!==request.current)return;
      const url=URL.createObjectURL(new Blob([result.bytes],{type:'application/pdf'}));
      setFile({...result,bytes:undefined,url});
      const link=document.createElement('a');link.href=url;link.download=result.filename;document.body.append(link);link.click();link.remove();
    }catch(e){if(sequence===request.current)setError(e.message==='sessie_verlopen'?'Log opnieuw in om de planning te downloaden.':e.message==='geen_toegang'||e.message==='geen_beheerrechten'?'Je hebt geen beheerrechten voor deze wedstrijd.':'PDF maken is niet gelukt. '+(['Alleen de organiserende','De volledige planning','De planning bevat','PDF-bibliotheek','PDF-lettertype'].some(prefix=>String(e.message).startsWith(prefix))?e.message:'Controleer je verbinding en probeer opnieuw.'));}
    finally{lock.current=false;if(sequence===request.current)setBusy(false);}
  };
  return h('section',{className:'planner-pdf-export','aria-label':'Planning afdrukken'},
    h('div',null,h('h3',null,'Planning op papier'),h('p',{className:'hint'},'Alle tijdblokken met schutters, disciplines en verenigingen.')),
    h('button',{type:'button',className:'btn btn-ghost',disabled:busy,onClick:download},busy?'PDF maken…':'Planning downloaden (PDF)'),
    error&&h('p',{role:'alert',className:'hint'},error),
    file&&h('div',null,h('p',{role:'status',className:'hint'},'PDF gereed: '+file.slotCount+' tijdblokken. Open de PDF om deze af te drukken.'),h('a',{className:'btn btn-link',href:file.url,target:'_blank',rel:'noopener'},'PDF openen')));
};

const MatchPlanner=({matchId,manage=false})=>{
  const [view,setView]=React.useState(null),[status,setStatus]=React.useState(''),[version,setVersion]=React.useState(0),[target,setTarget]=React.useState(null);
  const [planningNotice,setPlanningNotice]=React.useState('');
  const [bookingNotice,setBookingNotice]=React.useState('');
  const bookingRef=React.useRef(null);
  const loadRequest=React.useRef(0);
  React.useEffect(()=>{if(target)bookingRef.current?.scrollIntoView({block:'start',behavior:'smooth'});},[target]);
  const load=React.useCallback(async()=>{
    const request=++loadRequest.current;
    try{const r=await eppCall('epp-planner',{clubId:CLUB_ID,action:'view',matchId});if(request===loadRequest.current){setView(r);setStatus('');}return r;}catch(e){if(request===loadRequest.current)setStatus(plannerError(e));}
  },[matchId]);
  React.useEffect(()=>{let active=true;load();const timer=eppPoll(()=>{if(active)return load();},10000,{live:true});return()=>{active=false;clearInterval(timer);};},[load]);
  const saved=async(planning=false,cancel=false)=>{
    const latest=await load();
    if(latest){setVersion(v=>v+1);setTarget(null);setStatus('Online opgeslagen');}
    if(planning){
      const message=latest?'Planning online opgeslagen.':'Planning online opgeslagen. De tijdsloten konden niet worden vernieuwd; probeer de planning opnieuw te laden.';
      setPlanningNotice(message);return message;
    }
    const message=(cancel?'Online afgemeld':'Boeking online bevestigd')+(latest?'':'. De tijdsloten konden niet worden vernieuwd; laad de planning opnieuw.');
    setBookingNotice(message);return message;
  };
  const reload=async()=>{const latest=await load();if(!latest)return;setVersion(v=>v+1);if(target)setTarget([...(latest.clubShooters||[]),...latest.roster].find(r=>r.shooterId===target.shooterId)||null);};
  return h('section',{style:{display:'grid',gap:14}},
    status&&h('p',{className:'hint',role:'status'},status),
    !view?h('p',{className:'hint'},'Planner laden...'):h(React.Fragment,null,
      manage&&view.managing&&h(PaymentSettings,{view,onSaved:load}),
      manage&&view.managing&&h(PlannerSlotBlocks,{view,onSaved:load}),
      manage&&view.managing&&h(PlannerEditor,{key:'editor-'+version,view,onSaved:()=>saved(true),onReload:reload,saveNotice:planningNotice,onEdited:()=>setPlanningNotice('')}),
      view.planner&&h(React.Fragment,null,
        manage&&view.managing&&h(PlannerPdfExport,{key:matchId,matchId}),
        h(PlannerDayCapacity,{slots:view.slots}),
        !!view.clubShooters?.length&&h('label',null,'Schutter van je vereniging',h('select',{className:'txt-in','aria-label':'Schutter van je vereniging',value:target?.shooterId||'',onChange:e=>{setTarget(view.clubShooters.find(s=>s.shooterId===e.target.value)||null);setBookingNotice('');}},h('option',{value:''},view.profile?'Mijn eigen inschrijving':'Kies een schutter'),view.clubShooters.map(s=>h('option',{key:s.shooterId,value:s.shooterId},s.name+' · '+s.publicId)))),
        target&&view.match.payment_required&&!target.choices.length&&h('p',{className:'hint',role:'status'},'Voor deze wedstrijd moet de schutter zelf inschrijven en betalen met het persoonlijke account.'),
        (!manage||view.profile||target)&&h('div',{ref:bookingRef},h(PlannerBooking,{key:'booking-'+version+(target?.shooterId||''),view,target,onSaved:cancel=>saved(false,cancel),onReload:reload,saveNotice:bookingNotice,onEdited:()=>setBookingNotice('')})),
        manage&&!view.profile&&!target&&bookingNotice&&h('p',{className:'hint',role:'status'},bookingNotice),
        h('details',null,h('summary',{style:{fontWeight:700}},'Alle tijdsloten ('+view.slots.length+') · '+EppPlannerCapacity.summarize(view.slots).map(day=>eppFmtDate(day.day)+': max. '+day.maxShooters+' schutters').join(' · ')),
        h('h3',{style:{fontSize:18,margin:0}},'Tijdsloten'),
        h('div',{style:{display:'grid',gap:6}},view.slots.map(s=>h('div',{key:s.id,style:{display:'flex',gap:8,justifyContent:'space-between',borderBottom:'1px solid '+C.border,padding:'8px 0'}},h('span',{style:{minWidth:0,overflowWrap:'anywhere'}},plannerSlot(s.starts_at)+' – '+plannerClock(s.ends_at)),h('span',null,(s.blocked?'Geblokkeerd · ':'')+s.booked+'/'+s.capacity))))),
        manage&&view.managing&&h('details',{className:'form-disclosure'},h('summary',null,'Deelnemers per ronde'),
          view.roster.some(r=>r.choices.some(c=>!c.slotId))&&h('section',null,h('h4',null,'Nog in te plannen'),view.roster.filter(r=>r.choices.some(c=>!c.slotId)).map(r=>h('div',{key:r.shooterId||r.name,style:{display:'grid',gap:6,padding:'10px 0',borderBottom:'1px solid '+C.border}},h('strong',null,r.name),h('small',null,(r.preferences||[]).map(p=>(EPP_DISCIPLINES.find(d=>d.id===p.discipline)?.label||p.discipline)+' · '+(p.specific_time||p.time_block)).join(', ')),h('button',{className:'btn btn-ghost',disabled:!r.shooterId,onClick:()=>setTarget(r)},r.shooterId?'Tijdslot toewijzen':'Eerst schutter-ID koppelen in groepslijst')))),
          view.slots.map(s=>h('section',{key:s.id},h('h4',{style:{margin:'12px 0 6px'}},plannerSlot(s.starts_at)+(s.blocked?' · Geblokkeerd':'')+' · '+s.booked+'/'+s.capacity),view.roster.filter(r=>r.choices.some(c=>c.slotId===s.id)).map(r=>h('div',{key:r.shooterId,style:{padding:'8px 0',borderBottom:'1px solid '+C.border,display:'grid',gap:6}},h('strong',null,r.name),h('small',null,r.clubs.join(', ')+' · '+r.publicId+' · '+r.choices.filter(c=>c.slotId===s.id).map(c=>EPP_DISCIPLINES.find(d=>d.id===c.discipline)?.label||c.discipline).join(', ')),h('button',{className:'btn btn-ghost',onClick:()=>setTarget(r)},'Verplaatsen / afmelden'))))),
          h('details',null,h('summary',null,'Recente wijzigingen'),view.audit.map(a=>h('p',{key:a.id,className:'hint'},new Date(a.created_at).toLocaleString('nl-NL')+' · '+a.action+' · '+a.actor_id+(a.reason?' · '+a.reason:'')))))
      )));
};

const EmailMatchCard=({match})=>{
  const [preference,setPreference]=React.useState('');
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Amsterdam'}).format(new Date());
  const notOpen=match.registration_opens_on&&today<match.registration_opens_on;
  const closed=!!match.deadline&&today>match.deadline;
  const body='Ik wil mij aanmelden voor '+match.organizer+' ('+eppFmtMatchDates(match)+').\n\nNaam: '+(eppSession()?.account?.displayName||'')+'\nVereniging: \nDisciplines: \nVoorkeursdag en -tijd: '+preference+'\n';
  return h('section',{className:'match-card'},
    h('div',{className:'match-hd'},h('div',null,h('div',{className:'match-org'},match.organizer),h('div',{className:'match-sub'},eppFmtMatchDates(match)),match.location&&h('div',{className:'match-sub'},match.location))),
    h('p',{className:'hint'},'De vereniging plant deze wedstrijd zelf. Meld je per e-mail aan met je naam, vereniging, disciplines en voorkeurstijd. De organisator bevestigt je definitieve starttijd.'),
    match.notes&&h('p',{className:'hint'},match.notes),
    notOpen?h('p',{role:'status'},'Inschrijving opent op '+eppFmtDate(match.registration_opens_on)):closed?h('p',{role:'status'},'Inschrijving gesloten'):h(React.Fragment,null,
      match.deadline&&h('p',{className:'hint'},'Inschrijven tot en met '+eppFmtDate(match.deadline)),
      h('label',null,'Voorkeursdag en -tijd',h('input',{className:'txt-in',value:preference,placeholder:'Bijvoorbeeld zaterdag rond 11:00',onChange:e=>setPreference(e.target.value)})),
      match.organizer_email&&h('a',{className:'btn btn-gold btn-full',href:'mailto:'+match.organizer_email+'?subject='+encodeURIComponent('Aanmelding '+match.organizer)+'&body='+encodeURIComponent(body)},'Aanmelden via e-mail'),
      h('p',{className:'hint'},match.organizer_email||'Vraag de organisator om het inschrijfadres.',' · Verstuur de mail vanuit je eigen mailprogramma.')));
};

const PlannerMatchCard=({match})=>{
  const [expanded,setExpanded]=React.useState(false);
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Amsterdam'}).format(new Date());
  const notOpen=match.registration_opens_on&&today<match.registration_opens_on;
  const closed=!notOpen&&!!match.deadline&&today>match.deadline;
  return h('section',{className:'match-card'},
    h('div',{className:'match-hd'},h('div',null,h('div',{className:'match-org'},match.organizer),h('div',{className:'match-sub'},eppFmtMatchDates(match)),match.location&&h('div',{className:'match-sub'},match.location),match.deadline&&!notOpen&&h('div',{className:'match-sub'},closed?'Inschrijving gesloten':'Inschrijven tot en met '+eppFmtDate(match.deadline)))),
    h('button',{className:expanded?'btn btn-link match-collapse':'btn '+(notOpen||closed?'btn-ghost':'btn-gold')+' btn-full','aria-expanded':expanded,onClick:()=>setExpanded(v=>!v)},expanded?'Sluiten':notOpen||closed?'Wedstrijd bekijken':'Doe mee'),
    notOpen&&h('p',{className:'hint',role:'status'},'Inschrijving opent op '+eppFmtDate(match.registration_opens_on)+' om 00:00 uur.'),
    expanded&&h('div',{style:{marginTop:16}},h(MatchPlanner,{matchId:match.id}))
  );
};

const MatchPlannerCatalog=({excludeIds=[]})=>{
  const [matches,setMatches]=React.useState([]),[status,setStatus]=React.useState('');
  React.useEffect(()=>{let active=true;const load=()=>eppCall('epp-planner',{clubId:CLUB_ID,action:'catalog'}).then(r=>{if(active){setMatches(r.matches);setStatus('');}}).catch(e=>{if(active)setStatus(plannerError(e));});load();const timer=eppPoll(load,10000);return()=>{active=false;clearInterval(timer);};},[]);
  return h('section',{style:{display:'grid',gap:16}},status&&h('p',{className:'hint',role:'status'},status),matches.filter(m=>!excludeIds.includes(m.id)).map(m=>h(m.registration_mode==='email'?EmailMatchCard:PlannerMatchCard,{key:m.id,match:m})));
};

const PendingMembershipNotice=({onReview})=>{
  const [count,setCount]=React.useState(0);
  React.useEffect(()=>{
    const account=eppSession()?.account;if(!account?.isAdmin)return;
    let active=true;
    const load=async()=>{try{const r=await eppCall('epp-auth',{clubId:account.clubId,action:account.isPlatformAdmin?'list_club_access':'list_accounts'});if(active)setCount((r.accounts||[]).filter(a=>a.membership_approved===false&&a.active!==false).length);}catch{ /* Account management retains its own loading errors. */ }};
    load();const timer=eppPoll(load,60000);
    window.addEventListener('focus',load);window.addEventListener('epp-membership-approved',load);
    return()=>{active=false;clearInterval(timer);window.removeEventListener('focus',load);window.removeEventListener('epp-membership-approved',load);};
  },[]);
  if(!count)return null;
  return h('section',{role:'status','aria-label':'Accounts wachten op goedkeuring',style:{borderLeft:'4px solid '+C.gold,padding:'12px 16px',marginBottom:16}},h('strong',null,count===1?'Een nieuw account wacht op jouw goedkeuring.':count+' nieuwe accounts wachten op jouw goedkeuring.'),h('button',{className:'btn btn-gold',style:{display:'block',marginTop:12},onClick:onReview},'Aanvragen bekijken'));
};
const MembershipRequests=()=>{
  const account=eppSession()?.account,head=account?.isPlatformAdmin===true;
  const [accounts,setAccounts]=React.useState([]),[clubs,setClubs]=React.useState([]),[loading,setLoading]=React.useState(true),[error,setError]=React.useState('');
  const request=React.useRef(0);
  const load=async()=>{
    const version=++request.current;setLoading(true);setError('');
    try{const r=await eppCall('epp-auth',{clubId:account.clubId,action:head?'list_club_access':'list_accounts'});if(version===request.current){setAccounts((r.accounts||[]).filter(a=>a.membership_approved===false&&a.active!==false));setClubs(r.clubs||[]);}}
    catch{if(version===request.current)setError('Aanvragen konden niet worden opgehaald. Probeer opnieuw.');}
    finally{if(version===request.current)setLoading(false);}
  };
  React.useEffect(()=>{load();window.addEventListener('focus',load);window.addEventListener('epp-membership-approved',load);return()=>{request.current++;window.removeEventListener('focus',load);window.removeEventListener('epp-membership-approved',load);};},[]);
  return h('section',{'aria-label':'Openstaande accountaanvragen',style:{display:'grid',gap:12}},
    h('p',{className:'hint'},head?'Alle openstaande aanvragen van alle verenigingen.':'Openstaande aanvragen van jouw vereniging.'),
    h('button',{className:'btn btn-ghost',disabled:loading,onClick:load},'Aanvragen verversen'),
    loading&&h('p',{role:'status',className:'hint'},'Aanvragen laden...'),
    error&&h('p',{role:'alert',className:'hint'},error),
    !loading&&!error&&!accounts.length&&h('p',{role:'status',className:'hint'},'Er zijn geen openstaande aanvragen.'),
    !error&&accounts.map(a=>h('div',{key:a.id,role:'group','aria-label':'Aanvraag '+a.display_name,style:{borderBottom:'1px solid '+C.border,padding:'10px 0'}},
      h('strong',null,a.display_name),h('p',{className:'hint'},clubs.find(c=>c.code===a.club_code)?.naam||a.club_code||CLUB.label),
      h(MembershipApproval,{account:a,onApproved:load}))));
};
const MembershipApproval=({account,onApproved})=>{
  const [busy,setBusy]=React.useState(false),[status,setStatus]=React.useState('');
  if(account.membership_approved!==false)return null;
  return h('div',{style:{flexBasis:'100%'}},h('p',{className:'hint'},'Lidmaatschap nog niet goedgekeurd',account.email?' · '+account.email:''),h('button',{className:'btn btn-gold',disabled:busy||account.active===false,onClick:async()=>{
    if(busy||!confirm('Bevestig dat '+account.display_name+' lid is van deze vereniging. Daarna krijgt dit account toegang.'))return;
    setBusy(true);setStatus('');try{await eppCall('epp-auth',{clubId:CLUB_ID,action:'approve_member',accountId:account.id});window.dispatchEvent(new Event('epp-membership-approved'));await onApproved();}catch(e){setStatus('Goedkeuring niet opgeslagen. Controleer je verbinding en rechten.');}finally{setBusy(false);}
  }},busy?'Goedkeuren...':'Lidmaatschap goedkeuren'),status&&h('p',{role:'alert',className:'hint'},status));
};
const PlatformAccessManagement=()=>{
  const head=eppSession()?.account?.isPlatformAdmin===true,ownClub=eppSession()?.account?.clubId||CLUB_ID;
  const [clubs,setClubs]=React.useState([]),[accounts,setAccounts]=React.useState([]),[club,setClub]=React.useState('svbb'),[busy,setBusy]=React.useState(false),[status,setStatus]=React.useState('');
  const [matches,setMatches]=React.useState([]),[match,setMatch]=React.useState(''),[access,setAccess]=React.useState(null);
  const request=React.useRef(0);
  const load=async()=>{try{const r=await eppCall('epp-auth',{clubId:CLUB_ID,action:head?'list_club_access':'list_accounts'});setClubs(r.clubs||[]);setAccounts((r.accounts||[]).map(a=>({...a,club_code:a.club_code||ownClub})));if(!head)setClub(ownClub);}catch(e){setStatus(scoringError(e));}};
  React.useEffect(()=>{load();},[]);
  const catalogRequest=React.useRef(0);
  const refreshMatches=async()=>{const version=++catalogRequest.current;try{const r=await eppCall('epp-scoring',{clubId:CLUB_ID,action:'catalog'});if(version!==catalogRequest.current)return;const available=r.matches||[];setMatches(available);setMatch(current=>current|| (available.length===1?available[0].id:''));}catch(e){if(version===catalogRequest.current)setStatus(scoringError(e));}};
  React.useEffect(()=>{refreshMatches();const timer=eppPoll(refreshMatches,10000);return()=>{clearInterval(timer);catalogRequest.current++;};},[]);
  React.useEffect(()=>{
    const version=++request.current;setAccess(null);
    if(match)eppCall('epp-scoring',{clubId:CLUB_ID,action:'view',matchId:match}).then(r=>{if(request.current===version)setAccess(r);}).catch(e=>{if(request.current===version)setStatus(scoringError(e));});
    return()=>{request.current++;};
  },[match]);
  const toggleScorer=async(a,enabled)=>{
    if(!access||!confirm((enabled?'Scoorderrechten geven aan ':'Scoorderrechten intrekken voor ')+a.display_name+' voor deze wedstrijd?'))return;
    const version=request.current,selected=match;setBusy(true);setStatus('');
    try{
      await eppCall('epp-scoring',{clubId:CLUB_ID,action:'control',matchId:access.matchId,control:'scorer',accountId:a.id,enabled,expectedRevision:access.revision});
      setStatus('Scoorderrechten opgeslagen.');
    }catch(e){setStatus(e.message==='wedstrijd_conflict'?'Rechten zijn intussen gewijzigd. Controleer de bijgewerkte lijst en probeer opnieuw.':scoringError(e));}
    finally{
      try{const r=await eppCall('epp-scoring',{clubId:CLUB_ID,action:'view',matchId:selected});if(request.current===version)setAccess(r);}catch(e){if(request.current===version){setAccess(null);setStatus(e.message);}}
      setBusy(false);
    }
  };
  const remove=async a=>{
    if(busy)return;setBusy(true);setStatus('');
    try{if(await removeAccountWithConfirmation(a)){
      setAccounts(p=>p.filter(item=>item.id!==a.id));
      setStatus('Account verwijderd. Scores en inschrijvingen zijn behouden.');await load();
    }}catch(e){setStatus(e.message);}finally{setBusy(false);}
  };
  return h('section',{id:'membership-management',style:{scrollMarginTop:160}},h('div',{className:'card-head'},h('div',{className:'eyebrow'},head?'Hoofdbeheer · verenigingsrechten':'Scoorderrechten')),h('div',{className:'card-body',style:{display:'grid',gap:12}},
    head&&h('label',null,'Vereniging',h('select',{className:'txt-in','aria-label':'Vereniging voor beheerrechten',value:club,disabled:busy,onChange:e=>setClub(e.target.value)},clubs.map(c=>h('option',{key:c.code,value:c.code},c.naam)))),
    h('label',null,'Wedstrijd voor scoorderrechten',h('select',{className:'txt-in','aria-label':'Wedstrijd voor scoorderrechten',value:match,disabled:busy,onChange:e=>{setStatus('');setMatch(e.target.value);}},h('option',{value:''},'Kies wedstrijd'),matches.map(m=>h('option',{key:m.id,value:m.id},eppFmtDate(m.match_date)+' · '+m.organizer+(m.closed?' · Definitief':''))))),
    h('button',{className:'btn btn-ghost',disabled:busy,onClick:refreshMatches},'Wedstrijden verversen'),
    !matches.length&&h('p',{className:'hint',role:'status'},'Er zijn nog geen gepubliceerde wedstrijden beschikbaar. Sla de wedstrijdplanner op met Planner publiceren aangevinkt.'),
    matches.length>0&&!match&&h('p',{className:'hint'},'Kies eerst de wedstrijd waarvoor je scoorderrechten wilt geven.'),
    access?.closed&&h('p',{className:'hint'},'Deze uitslag is definitief. Nieuwe scoorders toevoegen is niet meer mogelijk.'),
    access&&!access.managing&&h('p',{className:'hint'},'Alleen de organiserende vereniging of hoofdbeheer kan scoorderrechten voor deze wedstrijd wijzigen.'),
    head&&accounts.filter(a=>a.club_code===club&&a.membership_approved===false).map(a=>h('div',{key:'approval-'+a.id},h('strong',null,a.display_name),h(MembershipApproval,{account:a,onApproved:load}))),
    accounts.filter(a=>a.club_code===club&&!a.is_platform_admin).map(a=>{const scorer=access?.scorers?.some(s=>s.account_id===a.id),eligible=access?.accounts?.some(s=>s.id===a.id);return h('div',{key:a.id,role:'group','aria-label':a.display_name,style:{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap',borderBottom:'1px solid '+C.border,padding:'10px 0'}},h('div',{style:{flex:'1 1 100%',minWidth:0,overflowWrap:'anywhere'}},a.display_name,h('small',{style:{display:'block'}},(a.is_admin?'Verenigingsbeheerder':a.role==='trainer'?'Trainer':'Schutter')+(a.active===false?' · Geblokkeerd':'')+(scorer?' · Scoorder voor deze wedstrijd':''))),head&&h('button',{className:'btn '+(a.is_admin?'btn-danger':'btn-gold'),disabled:busy||a.active===false||a.membership_approved===false,onClick:async()=>{
      if(!confirm((a.is_admin?'Beheerrechten intrekken voor ':'Beheerrechten geven aan ')+a.display_name+'?'))return;setBusy(true);setStatus('');
      try{await eppCall('epp-auth',{clubId:CLUB_ID,action:'set_club_admin',accountId:a.id,enabled:!a.is_admin});await load();setStatus('Rechten opgeslagen. De gebruiker moet opnieuw inloggen.');}catch(e){setStatus(e.message);}finally{setBusy(false);}
    }},a.is_admin?'Beheerrechten intrekken':'Beheerrechten geven'),h('button',{className:'btn '+(scorer?'btn-danger':'btn-gold'),disabled:busy||a.active===false||a.membership_approved===false||!access||!access.managing||(!scorer&&(!eligible||access.closed)),style:{opacity:busy||a.active===false||a.membership_approved===false||!access||!access.managing||(!scorer&&(!eligible||access.closed))?0.45:1},onClick:()=>toggleScorer(a,!scorer)},scorer?'Scoorderrechten intrekken':'Scoorderrechten geven'),head&&a.id!==eppSession()?.account?.id&&h('button',{className:'btn btn-danger',disabled:busy,onClick:()=>remove(a)},'Account verwijderen'));}),
    status&&h('p',{className:'hint',role:'status'},status)));
};
