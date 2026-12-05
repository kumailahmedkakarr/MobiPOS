/* Thermal receipt PDF: real 58 mm / 80 mm pages, height computed from the content (never A4 scaled down). */
const {PDFDocument,StandardFonts,rgb}=require('pdf-lib');
const C128=["212222","222122","222221","121223","121322","131222","122213","122312","132212","221213","221312","231212","112232","122132","122231","113222","123122","123221","223211","221132","221231","213212","223112","312131","311222","321122","321221","312212","322112","322211","212123","212321","232121","111323","131123","131321","112313","132113","132311","211313","231113","231311","112133","112331","132131","113123","113321","133121","313121","211331","231131","213113","213311","213131","311123","311321","331121","312113","312311","332111","314111","221411","431111","111224","111422","121124","121421","141122","141221","112214","112412","122114","122411","142112","142211","241211","221114","413111","241112","134111","111242","121142","121241","114212","124112","124211","411212","421112","421211","212141","214121","412121","111143","111341","131141","114113","114311","411113","411311","113141","114131","311141","411131","211412","211214","211232","2331112"];
const MM=72/25.4,PAPER={58:58,80:80},PRINTABLE={58:48,80:72};
const ENC=s=>{const a=[104];for(const ch of s){const c=ch.charCodeAt(0);a.push(c>=32&&c<127?c-32:0)}let sum=a[0];for(let i=1;i<a.length;i++)sum+=a[i]*i;a.push(sum%103,106);return a.map(v=>C128[v]).join('')};
const clean=s=>String(s==null?'':s).normalize('NFKD').replace(/[̀-ͯ]/g,'').replace(/[‘’]/g,"'").replace(/[“”]/g,'"').replace(/[–—]/g,'-').replace(/[^\x20-\x7E\xA0-\xFF]/g,'?').replace(/\s+/g,' ').trim();
const money=n=>Math.round(Number(n)||0).toLocaleString('en-US');
const wrap=(s,n)=>{s=clean(s);if(!s)return[];const out=[];let line='';for(const w of s.split(' ')){let word=w;while(word.length>n){if(line){out.push(line);line=''}out.push(word.slice(0,n));word=word.slice(n)}if(!line)line=word;else if((line+' '+word).length<=n)line+=' '+word;else{out.push(line);line=word}}if(line)out.push(line);return out};

/* data: {shop:{name,addr,phone,ntn,branch...},sale:{...},items:[{name,detail:[..],price}],lines:[{name,qty,price}],pays:[[label,amt,ref]],warranty:[..],foot:[..],copy:{n,by,at}|null,sample:bool,logo:Buffer|null,logoType}
   prefs: {fsize:'small'|'normal'|'large',margin:'safe'|'compact',barcode,logo,customer} */
async function build(data,prefs,width){
 const W=Number(width)===58?58:80,paperPt=PAPER[W]*MM;
 const fs={small:6.6,normal:7.6,large:8.8}[prefs.fsize]||7.6,lh=fs*1.32;
 const marginPt=prefs.margin==='compact'?2*MM:(PAPER[W]-PRINTABLE[W])/2*MM,cw=paperPt-2*marginPt,cols=Math.max(20,Math.floor(cw/(fs*0.6)));
 const doc=await PDFDocument.create();doc.setTitle('Receipt '+(data.sale.no||''));doc.setProducer('MobiPOS');doc.setCreator('MobiPOS');
 const F=await doc.embedFont(StandardFonts.Courier),FB=await doc.embedFont(StandardFonts.CourierBold),H=await doc.embedFont(StandardFonts.HelveticaBold);
 const ops=[];let y=Math.max(6,marginPt*0.6);const gap=h=>{y+=h};
 const text=(s,o={})=>{ops.push({k:'t',s:clean(s),y,f:o.bold?FB:F,size:o.size||fs,align:o.align||'l'});y+=(o.size||fs)*1.32+(o.after||0)};
 const row=(a,b,o={})=>{a=clean(a);b=clean(b);const room=cols-b.length-1;const parts=wrap(a,Math.max(8,room));if(!parts.length)parts.push('');parts.forEach((p,i)=>{const last=i===parts.length-1;ops.push({k:'t',s:p,r:last?b:undefined,y,f:o.bold?FB:F,size:o.size||fs,align:'l'});y+=(o.size||fs)*1.32+(o.after||0)})};
 const sep=(ch='-')=>text(ch.repeat(cols));
 /* logo */
 if(prefs.logo&&data.logo){try{const img=data.logoType==='png'?await doc.embedPng(data.logo):await doc.embedJpg(data.logo);const mw=Math.min(cw*0.6,W===58?70:100),sc=Math.min(mw/img.width,48/img.height),w=img.width*sc,h=img.height*sc;ops.push({k:'i',img,y,w,h});y+=h+4}catch(e){}}
 /* shop */
 for(const l of wrap(data.shop.name,Math.floor(cols*0.8)))ops.push({k:'t',s:l,y,f:H,size:fs+3,align:'c'}),y+=(fs+3)*1.3;
 for(const x of [data.shop.addr,data.shop.phone&&('Tel: '+data.shop.phone),data.shop.ntn&&('NTN: '+data.shop.ntn)])for(const l of wrap(x||'',cols))text(l,{align:'c'});
 gap(2);sep('=');
 if(data.sample)text('*** SAMPLE - NOT A SALE ***',{bold:true,align:'c'});
 text(data.copy?'DUPLICATE RECEIPT':'SALES RECEIPT',{bold:true,align:'c'});
 row('Invoice:',data.sale.no);row('Date:',data.sale.date);row('Time:',data.sale.time);if(data.sale.cashier)row('Cashier:',data.sale.cashier);
 if(prefs.customer!==false&&data.sale.customer)for(const [i,l] of wrap('Customer: '+data.sale.customer,cols).entries())text(l);
 if(prefs.customer!==false&&data.sale.phone)text('Phone: '+clean(data.sale.phone));
 if(data.copy){text('Copy #'+data.copy.n+' printed '+data.copy.at,{});if(data.copy.by)text('by '+data.copy.by)}
 sep();
 /* items */
 for(const it of data.items){const nm=wrap(it.name,cols-money(it.price).length-1);nm.forEach((l,i)=>text(i===nm.length-1?l.padEnd(cols-money(it.price).length)+money(it.price):l,{bold:true}));for(const d of it.detail)for(const l of wrap(d,cols-2))text('  '+l);gap(2)}
 for(const l of data.lines){const amt=money(l.price*l.qty);const nm=wrap(l.name,cols-amt.length-1);nm.forEach((x,i)=>text(i===nm.length-1?x.padEnd(cols-amt.length)+amt:x,{bold:true}));text('  '+l.qty+' x '+money(l.price)+(l.sku?'  ['+clean(l.sku)+']':''));gap(2)}
 sep();
 if(data.sale.disc>0)row('Discount',money(data.sale.disc));
 if(data.sale.tax>0){row('Subtotal',money(data.sale.total-data.sale.tax));row(data.sale.taxName+' '+data.sale.trate+'%',money(data.sale.tax))}
 ops.push({k:'t',s:'TOTAL (PKR)',r:money(data.sale.total),y,f:FB,size:fs+1.6,align:'l',w:true});y+=(fs+1.6)*1.4;
 sep();
 text('PAYMENT',{bold:true});for(const p of data.pays){row(p[0],money(p[1]));if(p[2])text('  Ref: '+clean(p[2]))}
 row('Paid',money(data.sale.paid),{bold:true});
 if(data.sale.due>0){ops.push({k:'t',s:'BALANCE DUE',r:money(data.sale.due),y,f:FB,size:fs+1,align:'l'});y+=(fs+1)*1.4}
 if(data.pays.some(p=>p[3]))for(const l of wrap('* entered by staff, not verified by the bank',cols))text(l);
 if(data.warranty.length){sep();text('WARRANTY',{bold:true});for(const w of data.warranty)for(const l of wrap(w,cols))text(l)}
 if(prefs.barcode&&data.sale.no){gap(4);const pat=ENC(clean(data.sale.no)),mods=pat.split('').reduce((a,c)=>a+Number(c),0),mw=Math.min(cw/mods,1.6);ops.push({k:'b',pat,y,mw,h:W===58?26:32});y+=(W===58?26:32)+3;text(data.sale.no,{align:'c'})}
 gap(2);sep();for(const f of data.foot)for(const l of wrap(f,cols))text(l,{align:'c'});
 gap(16); /* tear-off space */
 const H_=Math.ceil(y);const page=doc.addPage([paperPt,H_]);
 for(const o of ops){const py=H_-o.y;
  if(o.k==='t'){const w=o.f.widthOfTextAtSize(o.s,o.size);const x=o.align==='c'?(paperPt-w)/2:marginPt;page.drawText(o.s,{x,y:py-o.size,size:o.size,font:o.f,color:rgb(0,0,0)});if(o.r!==undefined){const rw=o.f.widthOfTextAtSize(o.r,o.size);page.drawText(o.r,{x:marginPt+cw-rw,y:py-o.size,size:o.size,font:o.f,color:rgb(0,0,0)})}}
  else if(o.k==='i'){page.drawImage(o.img,{x:(paperPt-o.w)/2,y:py-o.h,width:o.w,height:o.h})}
  else if(o.k==='b'){let x=(paperPt-o.pat.split('').reduce((a,c)=>a+Number(c),0)*o.mw)/2,bar=true;for(const c of o.pat){const w=Number(c)*o.mw;if(bar)page.drawRectangle({x,y:py-o.h,width:w,height:o.h,color:rgb(0,0,0)});x+=w;bar=!bar}}}
 const bytes=await doc.save();return{bytes,width:W,pageWidth:paperPt,pageHeight:H_,cols};
}

function install({app,auth,q,one,run,audit,has,scopeOf,inScope,bad,getBrand,cfg,scan}){
 const tzFmt=tz=>{const o={timeZone:tz||'Asia/Karachi'};try{new Intl.DateTimeFormat('en-GB',o)}catch(e){o.timeZone='Asia/Karachi'}return{d:t=>new Intl.DateTimeFormat('en-GB',{...o,day:'2-digit',month:'2-digit',year:'numeric'}).format(t),t:t=>new Intl.DateTimeFormat('en-GB',{...o,hour:'2-digit',minute:'2-digit',hour12:false}).format(t)}};
 const PAYL={cash:'Cash',bank:'Bank transfer',ep:'Easypaisa',jc:'JazzCash'};
 const logoOf=b=>{const m=/^data:image\/(png|jpeg);base64,(.+)$/.exec(b.logoImg||'');return m?{logo:Buffer.from(m[2],'base64'),logoType:m[1]==='png'?'png':'jpg'}:{}};
 const prefsOf=async ()=>{const s=await scan();return{...s.rcpt,width:s.receipt}};
 const shopOf=async (br)=>{const c=await cfg(),b=await getBrand();return{name:(b.biz||c.name||'Shop'),addr:(br&&br.address)||c.addr||'',phone:(br&&br.phone)||c.phone||'',ntn:c.ntn||''}};
 const footOf=async (br)=>{const c=await cfg(),b=await getBrand();return[c.foot,br&&br.note,b.invnote].filter(Boolean)};
 async function dataFor(sale,copy){
  const br=await one('SELECT * FROM branches WHERE id=?',sale.branch_id),b=await getBrand(),f=tzFmt(b.tz),s=await scan(),rc=s.rcpt;
  const its=await q('SELECT si.price,si.ret,d.* FROM sale_items si JOIN devices d ON d.id=si.device_id WHERE si.sale_id=? ORDER BY si.id',sale.id);
  const lns=await q('SELECT sl.qty,sl.price,sl.ret_qty,p.name,p.sku FROM sale_lines sl JOIN products p ON p.id=sl.product_id WHERE sl.sale_id=? ORDER BY sl.id',sale.id);
  const us=sale.user_id?await one('SELECT name FROM users WHERE id=?',sale.user_id):null;
  const items=its.map(d=>({name:[(d.model||'').toLowerCase().startsWith((d.brand||'').toLowerCase())?'':d.brand,d.model,d.variant].filter(Boolean).join(' ')+(d.ret?' (returned)':''),price:d.price,detail:[[d.ram,d.storage,d.color].filter(Boolean).join(' / '),rc.imei?'IMEI: '+d.imei:'',rc.imei&&d.imei2?'IMEI2: '+d.imei2:'',rc.serial!==false&&d.serial?'S/N: '+d.serial:''].filter(Boolean)}));
  const warranty=rc.warranty?its.map(d=>{let w=null;try{w=d.war?JSON.parse(d.war):null}catch(e){}return w&&w.m?[d.model+': '+w.m+' month'+(w.m>1?'s':'')+' '+w.type+' warranty, until '+f.d(w.exp)]:null}).filter(Boolean).map(x=>x[0]):[];
  const pm=JSON.parse(sale.pays||'{}'),rf=JSON.parse(sale.refs||'{}'),pays=Object.keys(pm).filter(k=>pm[k]>0).map(k=>[k==='oth'?(s.otherPay||'Other'):PAYL[k]||k,pm[k],rf[k]||'',k!=='cash']);
  return{shop:await shopOf(br),sale:{no:sale.no,date:f.d(sale.at),time:f.t(sale.at),cashier:us&&us.name,customer:sale.cust,disc:sale.disc||0,tax:sale.tax||0,trate:sale.trate||0,taxName:s.taxName||'Tax',total:sale.total,paid:sale.paid,due:sale.due},
   items,lines:lns.map(l=>({name:l.name,qty:l.qty,price:l.price,sku:l.sku})),pays:pays.length?pays:[[sale.pay==='credit'?'Credit':'Cash',sale.paid,'',false]],warranty,foot:await footOf(br),copy,...(rc.logo!==false?logoOf(b):{})};
 }
 const widthOf=async r=>{const w=String(r.query.w||(await prefsOf()).width||'80');if(!['58','80'].includes(w))bad('Receipt width must be 58 or 80');return Number(w)};
 const send=(res,out,name,dl)=>{res.set({'Content-Type':'application/pdf','Content-Disposition':(dl?'attachment':'inline')+'; filename="'+name+'"','X-Receipt-Width-Mm':String(out.width),'X-Receipt-Height-Pt':String(Math.round(out.pageHeight*100)/100),'Cache-Control':'no-store'});res.send(Buffer.from(out.bytes))};
 const can=u=>['sell','customers','payment','financials','return'].some(k=>has(u,k));

 app.get('/api/sales/:id/receipt.pdf',auth,async(req,res,next)=>{try{const u=req.user;if(!can(u))bad('Your role is not allowed to do this',403);
  const sale=await one('SELECT * FROM sales WHERE id=?',req.params.id);if(!sale)bad('Sale not found',404);if(!await inScope(u,sale.branch_id))bad('You do not have access to that branch',403);
  const w=await widthOf(req);let copy=null;if(req.query.copy==='1'){const n=(await one("SELECT COUNT(*) n FROM audit WHERE action='receipt_reprint' AND detail LIKE ?",'%"no":"'+sale.no+'"%')).n+1;
   copy={n,at:(tzFmt((await getBrand()).tz).d(Date.now())+' '+tzFmt((await getBrand()).tz).t(Date.now())),by:u.name};await audit(u,'receipt_reprint',{no:sale.no,width:w,copy:n})}
  const out=await build(await dataFor(sale,copy),await prefsOf(),w);send(res,out,sale.no+'-'+w+'mm.pdf',req.query.download==='1')}catch(e){next(e)}});
 app.get('/api/receipt/sample.pdf',auth,async(req,res,next)=>{try{const u=req.user;if(!(has(u,'*')||has(u,'sell')))bad('Your role is not allowed to do this',403);const w=await widthOf(req),b=await getBrand(),f=tzFmt(b.tz),now=Date.now(),s=await scan();
  /* a clearly labelled sample built from the real shop settings; the items are placeholders and no sale exists */
  const data={shop:await shopOf(null),sale:{no:'SAMPLE-0001',date:f.d(now),time:f.t(now),cashier:u.name,customer:'Sample Customer',disc:2000,tax:0,trate:0,taxName:s.taxName||'Tax',total:118000,paid:100000,due:18000},
   items:[{name:'Sample Brand Model X Pro',price:120000,detail:['8GB / 256GB / Black','IMEI: 350000000000000','S/N: SAMPLE12345']}],lines:[{name:'Sample tempered glass',qty:1,price:0,sku:'SAMPLE'}].filter(x=>false),pays:[['Cash',70000,'',false],['Easypaisa',30000,'TXN-SAMPLE',true]],warranty:s.rcpt.warranty?['Model X Pro: 12 months Shop warranty, until '+f.d(now+365*864e5)]:[],foot:await footOf(null),copy:null,sample:true,...(s.rcpt.logo!==false?logoOf(b):{})};
  const out=await build(data,await prefsOf(),w);send(res,out,'sample-'+w+'mm.pdf',req.query.download==='1')}catch(e){next(e)}});
 return{build};
}
module.exports={install,build,ENC};
