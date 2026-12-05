/* Sequential async array helpers (database writes inside a transaction must keep their order). */
const amap=async(a,f)=>{const o=[];let i=0;for(const x of a)o.push(await f(x,i++,a));return o};
const aeach=async(a,f)=>{let i=0;for(const x of a)await f(x,i++,a)};
const afilter=async(a,f)=>{const o=[];let i=0;for(const x of a)if(await f(x,i++,a))o.push(x);return o};
module.exports={amap,aeach,afilter};
