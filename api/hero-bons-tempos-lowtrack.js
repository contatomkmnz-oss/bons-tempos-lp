// Relay único HeroGateway -> LowTrack (Bons Tempos).
// Deduplicação: chave transaction_id+evento em cache da instância (TTL 24h)
// + dedup nativo da LowTrack por transaction_id/status (409 = duplicado, tratado como ok).
// Token só via env LOWTRACK_API_TOKEN na Vercel — nunca no código/chat.
const seen = globalThis.__ltSeen || (globalThis.__ltSeen = new Map());
const TTL = 24 * 60 * 60 * 1000;
function prune(now){ for (const [k,t] of seen) if (now-t>TTL) seen.delete(k); }
function mapEvent(ev){
  ev=String(ev||"").toLowerCase();
  if(/refund|chargeback/.test(ev)) return "sale.refunded";
  if(/approved|paid|completed|confirmed/.test(ev)) return "sale.approved";
  if(/pending|pix|waiting|created/.test(ev)) return "sale.pending";
  return null; // carrinho/abandonado: LowTrack não tem evento; não encaminha
}
export default async function handler(req,res){
  if(req.method==="GET") return res.status(200).json({ok:true,service:"hero-bons-tempos-lowtrack",configured:!!process.env.LOWTRACK_API_TOKEN});
  if(req.method!=="POST") return res.status(405).json({ok:false});
  const p=req.body||{}, c=p.customer||p.buyer||{};
  const event=mapEvent(p.event||p.type||p.status);
  const tx=String(p.transaction_id||p.sale_id||p.order_id||p.id||"");
  const amount=p.amount_cents?p.amount_cents/100:(p.amount??p.total??null);
  if(!event) return res.status(200).json({ok:true,ignored:true,reason:"evento sem equivalente LowTrack"});
  if(!tx||amount==null) return res.status(200).json({ok:false,error:"sem transaction_id/amount",forwarded:false});
  const key=`${tx}:${event}`, now=Date.now(); prune(now);
  if(seen.has(key)) return res.status(200).json({ok:true,duplicate:true,forwarded:false,event,transaction_id:tx});
  seen.set(key,now);
  const utm=p.utm||p.tracking||{};
  const payload={event,transaction_id:tx,amount:Number(amount),currency:p.currency||"BRL",payment_method:p.payment_method||"pix",
    product:{name:(p.product&&p.product.name)||p.product_name||"Bons Tempos"},
    customer:{name:c.name||undefined,email:c.email||undefined,phone:c.phone||c.whatsapp||undefined,document:c.document||c.cpf||undefined,country:"br"},
    tracking:{utm_source:utm.utm_source,utm_medium:utm.utm_medium,utm_campaign:utm.utm_campaign,utm_content:utm.utm_content,utm_term:utm.utm_term,fbp:utm.fbp,fbc:utm.fbc},
    metadata:{platform:"herogateway",offer:"bons-tempos"}};
  if(Array.isArray(p.products)&&p.products.length) payload.products=p.products.map(x=>({name:x.name||String(x)}));
  else if(Array.isArray(p.bumps)&&p.bumps.length) payload.products=[payload.product,...p.bumps.map(x=>({name:x.name||String(x)}))];
  const token=process.env.LOWTRACK_API_TOKEN;
  if(!token){ console.log("LOWTRACK_SEM_TOKEN "+JSON.stringify({event,tx})); return res.status(200).json({ok:true,configured:false,forwarded:false,event,transaction_id:tx,note:"setar LOWTRACK_API_TOKEN na Vercel"}); }
  try{
    const r=await fetch("https://lowtrack.com.br/api/webhook",{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${token}`},body:JSON.stringify(payload)});
    const duplicate=r.status===409;
    if(!r.ok&&!duplicate) seen.delete(key); // permite retry da Hero se falhou de verdade
    console.log("LOWTRACK_RELAY "+JSON.stringify({event,tx,status:r.status,duplicate}));
    return res.status(200).json({ok:r.ok||duplicate,forwarded:r.ok,duplicate,lowtrack_status:r.status,event,transaction_id:tx});
  }catch(e){ seen.delete(key); return res.status(200).json({ok:false,forwarded:false,error:"falha ao chamar LowTrack"}); }
}
