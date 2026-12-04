const {createPlatform}=require('./src/platform');
const port=Number(process.env.PORT)||3000,host=process.env.HOST||'0.0.0.0';
const p=createPlatform();
const srv=p.app.listen(port,host,()=>console.log('MobiPOS platform on http://localhost:'+port+'  (vendor panel: /vendor, customers: /t/<code>/, health: /healthz)'));
const stop=()=>{srv.close(()=>{p.close();process.exit(0)});setTimeout(()=>process.exit(0),3000).unref()};process.on('SIGINT',stop);process.on('SIGTERM',stop);
