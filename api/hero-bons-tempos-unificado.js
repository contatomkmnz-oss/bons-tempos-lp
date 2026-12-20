// Webhook único HeroGateway — Bons Tempos (todos os eventos em 1 URL).
// Roteia internamente: aprovada, pendente, carrinho, cancelada, reembolso.
// Mesmo padrão: aviso Telegram da dona com botão wa.me pronto (1 toque).
// Não envia mensagem a cliente sozinho.
// Deduplicação/idempotência: mesma venda+evento não avisa 2x (retry da Hero).
// Janela 24h em memória da instância quente; marca ANTES de notificar.
const SEEN=new Map();const DEDUP_TTL_MS=24*60*60*1000;
function dedupKey(tipo,refId,c,amount){
 if(refId)return tipo+":"+refId;
 const base=[c.email||c.phone||c.name||"",amount??""].join("|");
 return base.trim()!=="|"?tipo+":sem-id:"+base:null;
}
function isDuplicate(key){
 if(!key)return false;const now=Date.now();
 for(const[k,t]of SEEN)if(now-t>DEDUP_TTL_MS)SEEN.delete(k);
 if(SEEN.has(key))return true;
 SEEN.set(key,now);return false;
}
function normalizePhone(phone){let d=String(phone||"").replace(/\D/g,"");if(d.length===10||d.length===11)d="55"+d;return d.length>=12?d:null;}
const TYPES={
 "sale.approved":"compra_aprovada","approved":"compra_aprovada","purchase.approved":"compra_aprovada",
 "sale.pending":"venda_pendente","pending":"venda_pendente","pix.pending":"venda_pendente","checkout.pending":"venda_pendente",
 "checkout.abandoned":"carrinho_abandonado","cart.abandoned":"carrinho_abandonado","abandoned":"carrinho_abandonado",
 "sale.canceled":"venda_cancelada","sale.cancelled":"venda_cancelada","canceled":"venda_cancelada","cancelled":"venda_cancelada","sale.expired":"venda_cancelada",
 "sale.refunded":"reembolso","refunded":"reembolso","refund":"reembolso","chargeback":"reembolso"
};
const TITLES={
 compra_aprovada:"✅ VENDA APROVADA — Bons Tempos, mandar entrega",
 venda_pendente:"⏳ PIX PENDENTE — Bons Tempos, recuperar em ~20 min",
 carrinho_abandonado:"🛒 CARRINHO ABANDONADO — Bons Tempos, recuperar em ~20 min",
 venda_cancelada:"❌ VENDA CANCELADA/EXPIRADA — Bons Tempos",
 reembolso:"↩️ REEMBOLSO/CHARGEBACK — Bons Tempos, conferir"
};
async function notifyTelegram(s){
 const token=process.env.TELEGRAM_BOT_TOKEN,chatId=process.env.TELEGRAM_CHAT_ID;
 if(!token||!chatId)return false;
 const lines=[TITLES[s.tipo]||s.tipo,`Cliente: ${s.customer.name||"-"}`,s.amount!=null?`Valor: BRL ${s.amount}`:null,s.refId?`Pedido: ${s.refId}`:null,"","Mensagem pronta (tocar no botão e enviar):",s.mensagem_sugerida].filter(l=>l!=null);
 const body={chat_id:chatId,text:lines.join("\n")};
 if(s.wa_link)body.reply_markup={inline_keyboard:[[{text:"📲 Enviar WhatsApp ao cliente",url:s.wa_link}]]};
 const r=await fetch(`https://api.telegram.org/bot${token}/sendMessage`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
 return r.ok;
}
export default async function handler(req,res){
 if(req.method==="GET")return res.status(200).json({ok:true,service:"hero-webhook-bons-tempos-unificado",eventos:Object.keys(TYPES)});
 if(req.method!=="POST")return res.status(405).json({ok:false});
 let p=req.body||{};
 if(typeof p==="string"){try{p=JSON.parse(p);}catch{p={};}}
 const event=String(p.event||p.type||p.status||"").toLowerCase();
 const tipo=TYPES[event]||"evento_desconhecido";
 const c=p.customer||p.buyer||{};
 const first=String(c.name||"").trim().split(/\s+/)[0]||"";
 const msgs={
  compra_aprovada:`Olá, ${first}! 🎉 Seu acesso ao Bons Tempos foi liberado! Confira o e-mail da compra (${c.email||""}). Bons passatempos! 📖`,
  venda_pendente:`Oi ${first}! Vi que seu pagamento do Bons Tempos ficou pendente. Aconteceu algum problema? Te ajudo a finalizar 📖`,
  carrinho_abandonado:`Oi ${first}! Vi que você quase garantiu o Bons Tempos. Ficou alguma dúvida? Te ajudo 📖`,
  venda_cancelada:`Oi ${first}! Vi que sua compra do Bons Tempos não foi concluída. Quer que eu te ajude a finalizar? 📖`,
  reembolso:null
 };
 const msg=msgs[tipo]??null;
 const digits=normalizePhone(c.phone||c.whatsapp);
 const amount=p.amount_cents!=null?p.amount_cents/100:(p.amount!=null?Number(p.amount):null);
 const summary={tipo,produto:"Bons Tempos",event:p.event||p.type||p.status||null,refId:p.sale_id||p.id||p.order_id||null,product:p.product||null,amount,currency:"BRL",utm:p.utm||null,bumps:p.bumps||[],customer:{name:c.name||null,email:c.email||null,phone:c.phone||c.whatsapp||null},mensagem_sugerida:msg,wa_link:digits&&msg?`https://wa.me/${digits}?text=${encodeURIComponent(msg)}`:null};
 const key=dedupKey(tipo,summary.refId,c,amount);
 if(isDuplicate(key)){
  console.log("AVISO_BONS_TEMPOS_DUPLICADO "+JSON.stringify({tipo,refId:summary.refId,event:summary.event}));
  return res.status(200).json({ok:true,tipo,event:summary.event,duplicado:true,telegram:false});
 }
 console.log("AVISO_BONS_TEMPOS "+JSON.stringify(summary));
 let telegram=false;
 try{telegram=await notifyTelegram(summary);}catch(e){console.error("telegram",e.message);}
 return res.status(200).json({ok:true,tipo,event:summary.event,telegram});
}
