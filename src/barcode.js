const {amap,aeach,afilter}=require('./aiter');
/* Barcode, product catalogue, branch stock and scan lookup. Installed into the tenant app by app.js. */
const FORMATS=['ean_13','ean_8','upc_a','upc_e','code_128','code_39','qr_code','data_matrix'];
const DEF_SCAN={methods:{camera:true,keyboard:true,manual:true},formats:FORMATS.slice(),camera:'',autoAdd:true,dup:'increment',dupMs:1500,sound:true,notify:true,tax:0,taxName:'Tax',label:'50x30',labelShow:{name:true,sku:true,price:true},receipt:'80',printer:{mode:'browser',cut:true,drawer:false},otherPay:'Other',unknown:'offer',autoPrint:false,rcpt:{barcode:true,imei:true,warranty:true,logo:true,serial:true,customer:true,fsize:'normal',margin:'safe'}};
const LABELS=['50x30','40x25','58x40','a4-65'],PMODES=['browser','escpos-serial','escpos-usb','escpos-bluetooth'];
const ean13check=d=>{let s=0;for(let i=0;i<12;i++)s+=(+d[i])*(i%2?3:1);return(10-s%10)%10};
const ean8check=d=>{let s=0;for(let i=0;i<7;i++)s+=(+d[i])*(i%2?1:3);return(10-s%10)%10};
const upcAcheck=d=>{let s=0;for(let i=0;i<11;i++)s+=(+d[i])*(i%2?1:3);return(10-s%10)%10};
const luhn=s=>{let t=0;for(let i=0;i<s.length;i++){let n=+s[s.length-1-i];if(i%2){n*=2;if(n>9)n-=9}t+=n}return t%10===0};
/* all spellings under which one printed barcode may be stored or scanned (EAN-13 / UPC-A / GTIN-14 / GS1 strings) */
function candidates(raw){let s=String(raw||'').trim();s=s.replace(/^\][A-Za-z]\d/,'').replace(/[\x1d]/g,'');const out=new Set([s]);
 let m=s.match(/^\(?01\)?(\d{14})/);if(m)s=m[1],out.add(s);
 if(/^\d{12,14}$/.test(s)){const t=s.replace(/^0+/,'');for(const L of[12,13,14]){if(t.length<=L)out.add(t.padStart(L,'0'))}out.add(t)}
 return[...out].filter(x=>x.length>=3);}
function install(c){const {app,txn,auth,can,m,q,one,run,bad,int,has,needScope,post,audit,getSet,setSet,cfg,top,scopeOf}=c;
 const scan=async ()=>{let s={};try{s=JSON.parse(await getSet('scan')||'{}')}catch(e){}return{...DEF_SCAN,...s,methods:{...DEF_SCAN.methods,...(s.methods||{})},printer:{...DEF_SCAN.printer,...(s.printer||{})},labelShow:{...DEF_SCAN.labelShow,...(s.labelShow||{})},rcpt:{...DEF_SCAN.rcpt,...(s.rcpt||{})}}};
 c.scanCfg=scan;
 const any=(u,...k)=>k.some(x=>has(u,x)),vc=u=>has(u,'view_costs');
 const chk=s=>{s=String(s==null?'':s).trim();if(s.length<3||s.length>64||!/^[\x21-\x7E]+$/.test(s))bad('Barcode must be 3 to 64 visible characters without spaces');return s};
 /* a code may belong to exactly one thing in the whole business */
 const owner=async code=>{for(const k of candidates(code)){const p=await one('SELECT name,sku FROM products WHERE barcode=? OR sku=?',k,k);if(p)return'product '+p.name+' ('+p.sku+')';const d=await one('SELECT model,imei FROM devices WHERE imei=? OR imei2=? OR barcode=?',k,k,k);if(d)return'device '+d.model+' (IMEI '+d.imei+')'}return null};
 const seq=async k=>{const n=(Number(await getSet(k))||0)+1;await setSet(k,n);return n};
 const newBarcode=async ()=>{for(;;){const b='200'+String(await seq('bc_seq')).padStart(9,'0');if(b.length>12)bad('Internal barcode range is full');const full=b+ean13check(b);if(!await owner(full))return full}};
 const newSku=async ()=>{for(;;){const s='SKU-'+String(await seq('sku_seq')).padStart(6,'0');if(!await one('SELECT 1 FROM products WHERE sku=?',s))return s}};
 const img=v=>{v=v||'';if(v&&(!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+\/=]+$/.test(v)||v.length>90000))bad('Product image must be PNG, JPEG or WebP under 60 KB');return v};
 const view=async (p,u,sc)=>{const st=(await q('SELECT branch_id b,qty FROM stock WHERE product_id=?',p.id)).filter(s=>!sc||sc.includes(s.b));return{id:p.id,sku:p.sku,barcode:p.barcode,internal:!!p.internal,name:p.name,brand:p.brand||'',model:p.model||'',...(vc(u)?{cost:p.cost}:{}),price:p.price,wprice:p.wprice,cond:p.cond,wm:p.wm,image:p.image||'',active:!!p.active,stock:Object.fromEntries(st.map(s=>[s.b,s.qty]))}};
 const body=(b,cur)=>{const o={};const t=(k,l,n)=>{const v=String(b[k]===undefined?(cur?cur[k]:''):b[k]||'').trim();if(v.length>n)bad(l+' is too long');return v};
  o.name=t('name','Name',80);if(!o.name)bad('Product name is required');o.brand=t('brand','Brand',40);o.model=t('model','Model',60);
  o.cost=int(b.cost===undefined?(cur?cur.cost:0):b.cost,'Cost');o.price=int(b.price===undefined?(cur?cur.price:0):b.price,'Retail price',1);o.wprice=int(b.wprice===undefined?(cur?cur.wprice:0):b.wprice,'Wholesale price');
  o.cond=['New','Used','Refurbished'].includes(b.cond)?b.cond:(cur?cur.cond:'New');o.wm=int(b.wm===undefined?(cur?cur.wm:0):b.wm,'Warranty months');if(o.wm>120)bad('Warranty is too long');o.image=img(b.image===undefined?(cur?cur.image:''):b.image);return o};
 /* settings */
 app.get('/api/scan-settings',auth,async (req,res,next)=>{try{res.json(await scan())}catch(e){next(e)}});
 app.put('/api/scan-settings',auth,async (req,res,next)=>{try{const u=req.user;if(u.role!=='superadmin')bad('Only the Super Admin can change barcode and hardware settings',403);const b=req.body||{},s=await scan();
  if(b.methods){for(const k of['camera','keyboard','manual'])if(b.methods[k]!==undefined)s.methods[k]=!!b.methods[k]}
  if(b.formats!==undefined){if(!Array.isArray(b.formats)||b.formats.some(f=>!FORMATS.includes(f)))bad('Unknown barcode format');if(!b.formats.length)bad('Enable at least one barcode format');s.formats=[...new Set(b.formats)]}
  if(b.camera!==undefined)s.camera=String(b.camera).slice(0,200);for(const k of['autoAdd','sound','notify'])if(b[k]!==undefined)s[k]=!!b[k];
  if(b.dup!==undefined){if(!['increment','ignore','ask'].includes(b.dup))bad('Unknown duplicate scan mode');s.dup=b.dup}
  if(b.dupMs!==undefined){const n=Number(b.dupMs);if(!Number.isInteger(n)||n<200||n>10000)bad('Duplicate window must be 200 to 10000 ms');s.dupMs=n}
  if(b.tax!==undefined){const n=Number(b.tax);if(!(n>=0&&n<=100))bad('Tax must be between 0 and 100 percent');s.tax=Math.round(n*100)/100}
  if(b.taxName!==undefined)s.taxName=String(b.taxName).trim().slice(0,20)||'Tax';if(b.otherPay!==undefined)s.otherPay=String(b.otherPay).trim().slice(0,20)||'Other';
  if(b.label!==undefined){if(!LABELS.includes(b.label))bad('Unknown label size');s.label=b.label}
  if(b.unknown!==undefined){if(!['offer','message'].includes(b.unknown))bad('Unknown barcode handling must be offer or message');s.unknown=b.unknown}
  if(b.autoPrint!==undefined)s.autoPrint=!!b.autoPrint;
  if(b.labelShow){for(const k of['name','sku','price'])if(b.labelShow[k]!==undefined)s.labelShow[k]=!!b.labelShow[k]}
  if(b.rcpt){for(const k of['barcode','imei','warranty','logo','serial','customer'])if(b.rcpt[k]!==undefined)s.rcpt[k]=!!b.rcpt[k];if(b.rcpt.fsize!==undefined){if(!['small','normal','large'].includes(b.rcpt.fsize))bad('Receipt text size must be small, normal or large');s.rcpt.fsize=b.rcpt.fsize}if(b.rcpt.margin!==undefined){if(!['safe','compact'].includes(b.rcpt.margin))bad('Receipt margin must be safe or compact');s.rcpt.margin=b.rcpt.margin}}
  if(b.receipt!==undefined){if(!['58','80'].includes(String(b.receipt)))bad('Receipt size must be 58 or 80');s.receipt=String(b.receipt)}
  if(b.printer){if(b.printer.mode!==undefined){if(!PMODES.includes(b.printer.mode))bad('Unknown printer mode');s.printer.mode=b.printer.mode}for(const k of['cut','drawer'])if(b.printer[k]!==undefined)s.printer[k]=!!b.printer[k]}
  await txn(async ()=>{await setSet('scan',JSON.stringify(s));await setSet('cfg',JSON.stringify({...await cfg(),w:s.receipt}));await audit(u,'scan_settings',{})})();res.json(s)}catch(e){next(e)}});
 /* product list (scoped) */
 app.get('/api/products',auth,async (req,res,next)=>{try{const u=req.user;if(!any(u,'inventory','sell','purchase','edit_product'))bad('Your role is not allowed to do this',403);const sc=await scopeOf(u);res.json(await amap(await q('SELECT * FROM products ORDER BY name'),async p=>await view(p,u,sc)))}catch(e){next(e)}});
 app.post('/api/products',...m('purchase',async req=>{const b=req.body||{},u=req.user,o=body(b,null);let bc=String(b.barcode||'').trim(),internal=0;
  if(bc){bc=chk(bc);const x=await owner(bc);if(x)bad('That barcode already belongs to '+x,409)}else{bc=await newBarcode();internal=1}
  let sku=String(b.sku||'').trim();if(sku){sku=chk(sku);if(await owner(sku))bad('That SKU is already used by '+await owner(sku),409)}else sku=await newSku();
  const id=require('crypto').randomUUID().replace(/-/g,'').slice(0,12);await run('INSERT INTO products(id,sku,barcode,internal,name,brand,model,cost,price,wprice,cond,wm,image,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',id,sku,bc,internal,o.name,o.brand,o.model,o.cost,o.price,o.wprice,o.cond,o.wm,o.image,Date.now());
  await audit(u,'product_add',{sku,name:o.name,internal});const qty=int(b.qty||0,'Opening quantity');if(qty>0)await receive(u,id,b.branch||u.branch_id,qty,o.cost,b.paid==='payable'?2000:1000,'opening');return{id,sku,barcode:bc,internal:!!internal}}));
 const receive=async (u,pid,br,qty,cost,acct,kind)=>{await needScope(u,br);if(!await one('SELECT 1 FROM branches WHERE id=? AND active=1',br))bad('Unknown or inactive branch');const p=await one('SELECT * FROM products WHERE id=?',pid);if(!p)bad('Product not found',404);if(qty>100000)bad('Quantity is too large');
  const have=(await one('SELECT COALESCE(SUM(qty),0) n FROM stock WHERE product_id=?',pid)).n,nc=have+qty?Math.round((have*p.cost+qty*cost)/(have+qty)):cost;
  await run('INSERT INTO stock(product_id,branch_id,qty) VALUES(?,?,?) ON CONFLICT(product_id,branch_id) DO UPDATE SET qty=stock.qty+excluded.qty',pid,br,qty);await run('UPDATE products SET cost=? WHERE id=?',nc,pid);
  await run('INSERT INTO stock_moves(at,product_id,branch_id,qty,kind,ref,user_id) VALUES(?,?,?,?,?,?,?)',Date.now(),pid,br,qty,kind,null,u.id);
  if(qty*cost>0)await post('Stock in '+p.name+' x'+qty,[[1100,qty*cost,0],[acct,0,qty*cost]],br,u.id);await audit(u,'stock_in',{sku:p.sku,qty,br})};
 app.post('/api/products/:id/stock',...m('purchase',async req=>{const b=req.body||{},u=req.user,p=await one('SELECT * FROM products WHERE id=?',req.params.id);if(!p)bad('Product not found',404);
  await receive(u,p.id,b.branch||u.branch_id,int(b.qty,'Quantity',1),b.cost===undefined||b.cost===''?p.cost:int(b.cost,'Cost'),b.paid==='payable'?2000:1000,'purchase');return{ok:true}}));
 app.post('/api/products/:id/adjust',...m('edit_product',async req=>{const b=req.body||{},u=req.user,p=await one('SELECT * FROM products WHERE id=?',req.params.id);if(!p)bad('Product not found',404);const br=b.branch||u.branch_id;await needScope(u,br);
  const d=Number(b.delta);if(!Number.isInteger(d)||!d)bad('Enter a whole-number change, for example -2 or 5');const reason=String(b.reason||'').trim();if(reason.length<3)bad('A reason is required for a stock adjustment');
  const cur=await one('SELECT qty FROM stock WHERE product_id=? AND branch_id=?',p.id,br),n=(cur?cur.qty:0)+d;if(n<0)bad('Stock cannot go below zero',409);
  await run('INSERT INTO stock(product_id,branch_id,qty) VALUES(?,?,?) ON CONFLICT(product_id,branch_id) DO UPDATE SET qty=excluded.qty',p.id,br,n);await run('INSERT INTO stock_moves(at,product_id,branch_id,qty,kind,ref,user_id) VALUES(?,?,?,?,?,?,?)',Date.now(),p.id,br,d,'adjust',reason.slice(0,100),u.id);
  const v=Math.abs(d)*p.cost;if(v>0)await post('Stock adjustment '+p.name,d>0?[[1100,v,0],[3000,0,v]]:[[3000,v,0],[1100,0,v]],br,u.id);await audit(u,'stock_adjust',{sku:p.sku,d,reason});return{qty:n}}));
 app.put('/api/products/:id',...m('edit_product',async req=>{const b=req.body||{},u=req.user,p=await one('SELECT * FROM products WHERE id=?',req.params.id);if(!p)bad('Product not found',404);const o=body(b,p);
  let bc=p.barcode;if(b.barcode!==undefined&&String(b.barcode).trim()!==p.barcode){if(p.internal)bad('An internal barcode cannot be changed because printed labels depend on it');bc=chk(b.barcode);const x=await owner(bc);if(x)bad('That barcode already belongs to '+x,409)}
  await run('UPDATE products SET barcode=?,name=?,brand=?,model=?,cost=?,price=?,wprice=?,cond=?,wm=?,image=?,active=? WHERE id=?',bc,o.name,o.brand,o.model,vc(u)?o.cost:p.cost,o.price,o.wprice,o.cond,o.wm,o.image,b.active===false?0:1,p.id);await audit(u,'product_edit',{sku:p.sku});return{ok:true}}));
 app.get('/api/products/:id/moves',auth,async (req,res,next)=>{try{const u=req.user;if(!any(u,'inventory','purchase'))bad('Your role is not allowed to do this',403);const sc=await scopeOf(u);res.json((await q('SELECT * FROM stock_moves WHERE product_id=? ORDER BY id DESC LIMIT 100',req.params.id)).filter(x=>!sc||sc.includes(x.branch_id)))}catch(e){next(e)}});
 app.put('/api/devices/:id/barcode',...m('edit_product',async req=>{const u=req.user,d=await one('SELECT * FROM devices WHERE id=?',req.params.id);if(!d)bad('Device not found',404);await needScope(u,d.branch_id);const bc=chk((req.body||{}).barcode);const x=await owner(bc);if(x&&!(d.barcode===bc))bad('That barcode already belongs to '+x,409);await run('UPDATE devices SET barcode=? WHERE id=?',bc,d.id);await audit(u,'device_barcode',{imei:d.imei});return{ok:true}}));
 app.post('/api/labels/print',...m('purchase',async req=>{const b=req.body||{},ids=(Array.isArray(b.ids)?b.ids:[]).slice(0,500);if(!ids.length)bad('Select at least one product');const n=int(b.copies||1,'Copies',1);if(n>100)bad('Too many copies');await audit(req.user,'labels_printed',{n:ids.length,copies:n,reprint:!!b.reprint});return{ok:true}}));
 /* the scan lookup: one barcode, one answer, scoped to the signed-in user's branches */
 app.get('/api/scan/:code',auth,async (req,res,next)=>{try{const u=req.user;if(!any(u,'sell','inventory','purchase','edit_product'))bad('Your role is not allowed to do this',403);
  const raw=String(req.params.code||'').trim();if(raw.length<3||raw.length>80||!/^[\x20-\x7E]+$/.test(raw))bad('That is not a readable barcode');const sc=await scopeOf(u),inS=b=>!sc||sc.includes(b);const here=String(req.query.branch||u.branch_id||'');if(here&&!inS(here))bad('You do not have access to that branch',403);
  const bn=async id=>(await one('SELECT name FROM branches WHERE id=?',id)||{}).name||'';
  for(const k of candidates(raw)){
   const d=await one('SELECT * FROM devices WHERE imei=? OR imei2=? OR barcode=?',k,k,k);
   if(d){if(!inS(d.branch_id))bad('This device belongs to a branch you cannot access',403);
    return res.json({type:'device',code:k,device:{id:d.id,brand:d.brand,model:d.model,storage:d.storage,imei:d.imei,imei2:d.imei2||'',barcode:d.barcode||'',...(vc(u)?{cost:d.cost}:{}),price:d.price,wprice:d.wprice,cond:d.cond,wm:d.wm,status:d.status,branch:d.branch_id,branchName:await bn(d.branch_id)},available:d.status==='in_stock'&&d.sstate==='ok'&&!d.hold,state:d.sstate==='ok'?(d.hold?'hold':d.status):d.sstate,inThisBranch:d.branch_id===here,luhn:/^\d{15}$/.test(k)?luhn(k):null})}
   const p=await one('SELECT * FROM products WHERE (barcode=? OR sku=?) AND active=1',k,k);
   if(p){const v=await view(p,u,sc),at=((await q('SELECT qty FROM stock WHERE product_id=? AND branch_id=?',p.id,here))[0]||{}).qty||0;return res.json({type:'product',code:k,product:v,branch:here,branchName:await bn(here),qty:at,inStock:at>0})}}
  let why='Product not found. Check the barcode, or register the product.';if(/^\d{13}$/.test(raw)&&ean13check(raw)!==+raw[12])why='The barcode check digit is wrong, so it was probably misread. Scan again.';else if(/^\d{12}$/.test(raw)&&upcAcheck(raw)!==+raw[11])why='The barcode check digit is wrong, so it was probably misread. Scan again.';else if(/^\d{15}$/.test(raw)&&!luhn(raw))why='IMEI not found (and its check digit is not valid, so it may be a misread).';
  res.status(404).json({error:why,notFound:true,code:raw,canRegister:has(u,'purchase')&&(await scan()).unknown!=='message'})}catch(e){next(e)}});
 /* returns of product lines */
 app.post('/api/returns/line',...m('return',async req=>{const u=req.user,b=req.body||{},l=await one('SELECT sl.*,s.no,s.branch_id br,s.due,s.trate,s.id sid FROM sale_lines sl JOIN sales s ON s.id=sl.sale_id WHERE sl.id=?',Number(b.line));if(!l)bad('Sale line not found',404);await needScope(u,l.br);
  const n=int(b.qty||1,'Quantity',1);if(n>l.qty-l.ret_qty)bad('Only '+(l.qty-l.ret_qty)+' left to return on this line',409);const net=l.price*n,tx=Math.round(net*(l.trate||0)/100),gross=net+tx,rd=Math.min(gross,l.due),cg=l.cost*n;
  await run('UPDATE sale_lines SET ret_qty=ret_qty+? WHERE id=?',n,l.id);await run('UPDATE sales SET total=total-?,tax=tax-?,due=due-? WHERE id=?',gross,tx,rd,l.sid);
  await run('INSERT INTO stock(product_id,branch_id,qty) VALUES(?,?,?) ON CONFLICT(product_id,branch_id) DO UPDATE SET qty=stock.qty+excluded.qty',l.product_id,l.br,n);await run('INSERT INTO stock_moves(at,product_id,branch_id,qty,kind,ref,user_id) VALUES(?,?,?,?,?,?,?)',Date.now(),l.product_id,l.br,n,'return',l.no,u.id);
  await post('Return '+l.no,[[4000,net,0],[2100,tx,0],[1200,0,rd],[1000,0,gross-rd],[1100,cg,0],[5000,0,cg]],l.br,u.id);await audit(u,'return_line',{no:l.no,qty:n,refund:gross});return{ok:true}}));
 return{scan,candidates,FORMATS}}
module.exports={install,DEF_SCAN,FORMATS,ean13check,luhn,candidates};
