// Fictional payments only. Build the aggregate contract from synthetic visits,
// never by sampling or transforming account exports.
const stamp=i=>new Date(Date.UTC(2025,0,1+i)).toISOString().slice(0,10);
const fullDays=65;
const days=[],visits=new Map();
for(let i=0;i<=fullDays;i++){
  // Two consecutive days with no activity exercise the empty comparison.
  if(i===11||i===12)continue;
  const d=stamp(i),n=i===fullDays?4:6+(i*3)%7;
  const daily={d,currency:'ron',n,gross:0,refunds:0,ref_n:0,fees:0,missing:0,
    identified_n:n,disputed_n:0,failed:i%4===0?1:0,other_n:0,s1:0,s2:0,s3:0,s4:0};
  const slots=new Map();
  for(let j=0;j<n;j++){
    const hour=[8,10,12,12,12,12,15,16,18,19,19,20][j];
    // Include repeated amounts within the same hour.
    const value=1800+(i*719+(j===3?2:j)*2939)%16400;
    daily.gross+=value;
    daily.fees+=60+Math.round(value/60);
    if(i%5===0&&j===0){daily.refunds=500;daily.ref_n=1}
    daily['s'+Math.min(4,1+Math.floor(value/5000))]++;
    const slot=slots.get(hour)||[0,0,new Map()];
    slot[2].set(value,(slot[2].get(value)||0)+1);
    slot[0]++;slot[1]+=value;slots.set(hour,slot);
    // Daily, fortnightly and one-time customers plus same-day second visits.
    const customer=j===0||j===2&&i%4===0?'daily':j===1?'cycle-'+(i%14):
      j===3?'weekly-'+(i%7):j===4?'occasional-'+(i%3):'once-'+i+'-'+j;
    if(!visits.has(customer))visits.set(customer,[]);
    visits.get(customer).push({d,value});
  }
  daily.hours=[...slots].map(([h,[count,gross]])=>[h,count,gross].join(':')).join(',');
  daily.amounts=[...slots].flatMap(([h,[,,prices]])=>[...prices]
    .sort(([x],[y])=>x-y).map(([price,count])=>[h,price,count].join(':'))).join(',');
  days.push(daily);
}

// Keep only grouped dates and amounts, matching Stripe's nulls-last ordering.
const groups=new Map();
for(const events of visits.values()){
  for(let i=0;i<events.length;){
    const d=events[i].d;
    let j=i,gross=0;
    while(j<events.length&&events[j].d===d)gross+=events[j++].value;
    const dates={d,prev_d:events[i-1]?.d??null,second_d:events[i+1]?.d??null,
      next_d:events[j]?.d??null,third_d:events[i+2]?.d??null,
      fourth_d:events[i+3]?.d??null,fifth_d:events[i+4]?.d??null};
    const key=Object.values(dates).map(x=>x??'~').join('|');
    const group=groups.get(key)||{...dates,currency:'ron',contacts:0,payments:0,known_gross:0};
    group.contacts++;group.payments+=j-i;group.known_gross+=gross;
    groups.set(key,group);i=j;
  }
}
module.exports={
  end:stamp(fullDays-1),partialDay:stamp(fullDays),
  refreshed:stamp(fullDays)+'T12:00:00.000Z',syncedAt:stamp(fullDays)+'T12:15:00.000Z',
  days,contacts:[...groups.keys()].sort().map(key=>groups.get(key))
};
