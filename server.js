/* Long-running server (Render, VPS, local). Same code and same Supabase database as the Vercel entry. */
const {createApp}=require('./src/app'),{ensureSeed}=require('./src/boot');
const port=Number(process.env.PORT)||3000,host=process.env.HOST||'0.0.0.0';
const inst=createApp();
ensureSeed(inst).then(r=>{if(r==='created')console.log('First-run accounts created.')}).catch(e=>console.error('Seed failed: '+e.message));
const srv=inst.app.listen(port,host,()=>console.log('MobiPOS on http://localhost:'+port+'  (health: /healthz)'));
const stop=()=>{srv.close(async()=>{try{await inst.db.close()}catch(e){}process.exit(0)});setTimeout(()=>process.exit(0),3000).unref()};process.on('SIGINT',stop);process.on('SIGTERM',stop);
