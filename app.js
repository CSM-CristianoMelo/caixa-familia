(function(){
"use strict";
/* ============ Configuração ============ */
const APP_VERSION = 11; // ao publicar: aumente aqui, em version.json e VERSAO no sw.js
const CFG = window.CAIXA_CONFIG || {};
const API = (CFG.supabaseUrl || "").replace(/\/+$/, "");
const KEY = CFG.supabaseKey || "";
const HAS_SYNC = !!(API && KEY);
const DEFAULT_CATS = ["Mercado","Restaurante/Lanche","Transporte","Combustível","Casa","Contas","Saúde/Farmácia","Educação","Lazer","Vestuário","Pets","Outros"];
const DEFAULT_METS = ["Dinheiro (caixa)","Pix","Débito","Crédito"];
const COLORS = ["--c1","--c2","--c3","--c4","--c5","--c6","--c7","--c8","--c9"];
// Cores das formas de pagamento (chave -> rótulo e token CSS)
const PAG_CORES = [["","Sem cor"],["rosa","Rosa"],["azul","Azul"],["vermelho","Vermelho"],["roxo","Roxo"],["verde","Verde"],["laranja","Laranja"],["amarelo","Amarelo"],["cinza","Cinza"]];
const PAG_PADRAO = [["flash","rosa"],["banricard","azul"],["bradesco","vermelho"],["nubank","roxo"]];
function corPag(nome){
  if(!nome) return "";
  const c = S.lists.cores || {};
  if(Object.prototype.hasOwnProperty.call(c,nome)) return c[nome] || "";
  const n = nome.toLowerCase(); const p = PAG_PADRAO.find(([k]) => n.includes(k)); return p ? p[1] : "";
}
function pintaPag(el,nome){ const c=corPag(nome); if(c) el.dataset.cor=c; else delete el.dataset.cor; }
const BRL = new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"});

const $ = id => document.getElementById(id);
const store = {
  get(k,d){ try{ const v = localStorage.getItem("caixa:"+k); return v ? JSON.parse(v) : d; }catch(e){ return d; } },
  set(k,v){ try{ localStorage.setItem("caixa:"+k, JSON.stringify(v)); }catch(e){ toast("Memória do aparelho cheia"); } },
  del(k){ try{ localStorage.removeItem("caixa:"+k); }catch(e){} }
};
const pad = n => String(n).padStart(2,"0");
const ymd = d => d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate());
const today = () => ymd(new Date());

/* ============ Estado ============ */
const S = {
  month: today().slice(0,7),
  items: new Map((store.get("items",[])).map(d => [d.id,d])),
  dirty: new Set(store.get("dirty",[])),
  lists: store.get("lists",{cats:DEFAULT_CATS,mets:DEFAULT_METS,cores:{}}),
  listsDirty: store.get("listsDirty",false),
  lastPull: store.get("lastPull",null),
  session: store.get("session",null),
  nome: store.get("nome",""),
  familia: store.get("familia",null), membro: true,
  vistoAntes: store.get("vistoEm",null),
  idsAntes: new Set((store.get("items",[])).map(d=>d.id)),
  online: null, syncing: false, tab: "lancar", filter: "todos", wide: false, lancando: false, busca: "", fCat: "", fMet: "", gview: "mes", year: null, sort: {k:"data", dir:-1}
};
function saveLocal(){ store.set("items",[...S.items.values()]); store.set("dirty",[...S.dirty]); store.set("lastPull",S.lastPull); }

/* ============ Utilidades ============ */
function centsFrom(str){
  if(str==null) return null; let s = String(str).trim().replace(/[R$\s]/g,""); if(!s) return null;
  if(s.includes(",")) s = s.replace(/\./g,"").replace(",",".");
  else if((s.match(/\./g)||[]).length>1) s = s.replace(/\./g,"");
  const n = Number(s); if(!isFinite(n) || n<0) return null; return Math.round(n*100);
}
const centsToInput = c => c==null ? "" : (c/100).toFixed(2).replace(".",",");
const money = c => BRL.format((c||0)/100);
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2,8);
const isIncomplete = d => d.valor==null || !d.categoria || !d.metodo;
const monthRange = m => { const [y,mo] = m.split("-").map(Number); const last = new Date(y,mo,0).getDate(); return {start:m+"-01", end:m+"-"+pad(last), days:last}; };
const monthName = m => { const [y,mo] = m.split("-").map(Number); const s = new Date(y,mo-1,1).toLocaleDateString("pt-BR",{month:"long",year:"numeric"}); return s.charAt(0).toUpperCase()+s.slice(1); };
const shiftMonth = (m,k) => { const [y,mo] = m.split("-").map(Number); const d = new Date(y,mo-1+k,1); return d.getFullYear()+"-"+pad(d.getMonth()+1); };
function dayLabel(s){
  if(s===today()) return "Hoje";
  const o = new Date(); o.setDate(o.getDate()-1); if(s===ymd(o)) return "Ontem";
  const [y,m,d] = s.split("-").map(Number);
  const t = new Date(y,m-1,d).toLocaleDateString("pt-BR",{weekday:"short",day:"2-digit",month:"short"});
  return t.charAt(0).toUpperCase()+t.slice(1);
}
function items(){
  const {start,end} = monthRange(S.month);
  return [...S.items.values()].filter(d => !d.excluido && d.data>=start && d.data<=end)
    .sort((a,b) => b.data.localeCompare(a.data) || (b.criadoEm||0)-(a.criadoEm||0));
}
let toastT; function toast(msg){ const t=$("toast"); t.textContent=msg; t.hidden=false; clearTimeout(toastT); toastT=setTimeout(()=>t.hidden=true,2200); }
function showBanner(msg){ const b=$("banner"); b.textContent=msg||""; b.hidden=!msg; }
function autorPadrao(){ return S.nome || (S.session && S.session.user && S.session.user.email ? S.session.user.email.split("@")[0] : ""); }

/* ============ Gravação local ============ */
function meuEmail(){ return (S.session && S.session.user && S.session.user.email || "").toLowerCase(); }
// Novidade = criada/alterada por outra pessoa depois da minha última visita.
function novidade(d){
  if(!S.vistoAntes || !d.alteradoPor || d.alteradoPor===meuEmail() || !(d.atualizadoServ>S.vistoAntes)) return null;
  return S.idsAntes.has(d.id) ? "Alterado" : "Novo";
}
function putLocal(doc){
  if(doc.alteradoPor) doc.alteradoPor = meuEmail();
  doc.atualizadoLocal = Date.now();
  S.items.set(doc.id, doc); S.dirty.add(doc.id); saveLocal(); render(); sync();
}

/* ============ Formulário ============ */
function buildForm(host,opts){
  host.innerHTML = "";
  const f = document.createElement("form"); f.className="form"; f.noValidate=true; f.autocomplete="off";
  const p = opts.prefix;
  f.innerHTML = `
   <div class="valor"><span>R$</span><input id="${p}valor" inputmode="decimal" placeholder="0,00" aria-label="Valor"></div>
   <div class="field"><label for="${p}desc">Descrição</label><input id="${p}desc" placeholder="O que foi?" enterkeyhint="next"></div>
   <div class="row2">
     <div class="field"><label for="${p}local">Onde</label><input id="${p}local" placeholder="Loja, lugar" list="${p}locais" enterkeyhint="done"><datalist id="${p}locais"></datalist></div>
     <div class="field"><label for="${p}data">Data</label><input id="${p}data" type="date"></div>
   </div>
   <div><span class="lbl">Categoria</span><div class="chips" id="${p}cats"></div></div>
   <div><span class="lbl">Pagamento</span><div class="chips" id="${p}mets"></div></div>
   <div class="err" id="${p}err" hidden></div>
   <div class="actions" id="${p}acts"></div>`;
  host.appendChild(f);
  const el = k => f.querySelector("#"+p+k);
  const sel = {cat:null, met:null};
  function chips(box,list,key){
    box.innerHTML = "";
    const all = [...list]; if(sel[key] && !all.includes(sel[key])) all.push(sel[key]);
    for(const name of all){
      const b = document.createElement("button"); b.type="button"; b.className="chip"; b.textContent=name;
      if(key==="met") pintaPag(b,name);
      b.setAttribute("aria-pressed", String(sel[key]===name));
      b.onclick = () => { sel[key] = sel[key]===name ? null : name; [...box.children].forEach(c => c.setAttribute("aria-pressed", String(c.textContent===sel[key]))); };
      box.appendChild(b);
    }
  }
  function fill(d){
    d = d || {};
    el("valor").value = centsToInput(d.valor); el("desc").value = d.descricao||""; el("local").value = d.local||""; el("data").value = d.data||today();
    sel.cat = d.categoria||null; sel.met = d.metodo||null;
    chips(el("cats"),S.lists.cats,"cat"); chips(el("mets"),S.lists.mets,"met");
    const dl = el("locais"); dl.innerHTML = "";
    const locais = new Map(); [...S.items.values()].forEach(i => { if(i.local && !i.excluido) locais.set(i.local,(locais.get(i.local)||0)+1); });
    [...locais.entries()].sort((a,b)=>b[1]-a[1]).slice(0,50).forEach(([l]) => { const o=document.createElement("option"); o.value=l; dl.appendChild(o); });
    el("err").hidden = true;
  }
  function refreshChips(){ chips(el("cats"),S.lists.cats,"cat"); chips(el("mets"),S.lists.mets,"met"); }
  function read(){
    const raw = el("valor").value.trim(); const valor = centsFrom(raw);
    if(raw && valor==null) return {error:"Valor inválido. Use números, por exemplo 25,90."};
    const d = {valor, descricao:el("desc").value.trim(), local:el("local").value.trim(), categoria:sel.cat||"", metodo:sel.met||"", data:el("data").value||today()};
    if(d.valor==null && !d.descricao && !d.local && !d.categoria && !d.metodo) return {error:"Preencha pelo menos um campo para salvar."};
    return {doc:d};
  }
  const acts = el("acts");
  const save = document.createElement("button"); save.type="submit"; save.className="btn primary"; save.textContent=opts.saveLabel; acts.appendChild(save);
  if(opts.onDelete){
    const del = document.createElement("button"); del.type="button"; del.className="btn danger"; del.textContent="Excluir"; let armed=false, t;
    del.onclick = () => {
      if(!armed){ armed=true; del.classList.add("armed"); del.textContent="Confirmar exclusão"; t=setTimeout(()=>{armed=false;del.classList.remove("armed");del.textContent="Excluir";},3500); return; }
      clearTimeout(t); armed=false; del.classList.remove("armed"); del.textContent="Excluir"; opts.onDelete();
    };
    acts.appendChild(del);
  }
  f.addEventListener("submit", e => { e.preventDefault(); const r = read(); if(r.error){ el("err").textContent=r.error; el("err").hidden=false; return; } opts.onSave(r.doc); });
  return {fill, refreshChips, focus:()=>el("valor").focus(), dateValue:()=>el("data").value};
}

const quick = buildForm($("quickForm"),{prefix:"q", saveLabel:"Salvar despesa", onSave(d){
  const id = newId(); const now = Date.now();
  putLocal(Object.assign({id, criadoEm:now, autor:autorPadrao(), excluido:false}, d));
  const keep = quick.dateValue(); quick.fill({data:keep});
  toast(d.valor!=null ? "Salvo: "+money(d.valor) : "Salvo");
  if(d.data.slice(0,7)!==S.month){ S.month=d.data.slice(0,7); render(); }
  if(S.wide) closeLancar(); else quick.focus();
}});
quick.fill();

let editing = null;
const editF = buildForm($("editForm"),{prefix:"e", saveLabel:"Salvar alterações", onSave(d){
  const old = S.items.get(editing) || {};
  putLocal(Object.assign({}, old, d, {id:editing})); closeSheet(); toast("Alterações salvas");
}, onDelete(){
  const old = S.items.get(editing); if(old) putLocal(Object.assign({}, old, {excluido:true}));
  closeSheet(); toast("Despesa excluída");
}});
function openSheet(id){ const d=S.items.get(id); if(!d) return; editing=id; editF.fill(d); $("sheet").hidden=false; }
function closeSheet(){ $("sheet").hidden=true; editing=null; }
$("sheetClose").onclick = closeSheet;
$("sheet").addEventListener("click", e => { if(e.target.id==="sheet") closeSheet(); });
document.addEventListener("keydown", e => { if(e.key==="Escape" && !$("sheet").hidden) closeSheet(); });

/* ============ Supabase (REST direto, sem biblioteca) ============ */
function setSession(j){
  S.session = {access_token:j.access_token, refresh_token:j.refresh_token, expires_at: j.expires_at || Math.floor(Date.now()/1000)+(j.expires_in||3600), user:{id:j.user&&j.user.id, email:j.user&&j.user.email}};
  store.set("session",S.session);
}
function endSession(msg){
  S.session=null; store.del("session"); showLogin(msg);
}
// Login salvo neste aparelho: se a sessão cair, entra de novo sozinho.
async function passwordLogin(email,senha){
  const r = await fetch(API+"/auth/v1/token?grant_type=password",{method:"POST",headers:{apikey:KEY,"Content-Type":"application/json"},body:JSON.stringify({email,password:senha})});
  if(r.ok){ setSession(await r.json()); return {ok:true}; }
  return {ok:false, status:r.status};
}
async function silentLogin(){
  const c = store.get("cred",null); if(!c) return false;
  try{ const r = await passwordLogin(c.e,c.s); if(r.ok){ $("login").hidden=true; return true; } if(r.status===400) store.del("cred"); }catch(e){}
  return false;
}
let refreshing=null;
function refreshToken(){
  if(!refreshing) refreshing = doRefresh().finally(()=>{ refreshing=null; });
  return refreshing;
}
async function doRefresh(){
  const r = await fetch(API+"/auth/v1/token?grant_type=refresh_token",{method:"POST",headers:{apikey:KEY,"Content-Type":"application/json"},body:JSON.stringify({refresh_token:S.session.refresh_token})});
  if(r.ok){ setSession(await r.json()); return true; }
  if(r.status===400 || r.status===401 || r.status===403){
    if(await silentLogin()) return true;
    endSession("Sua sessão expirou. Entre de novo; seus lançamentos continuam guardados neste aparelho.");
    throw {code:"auth"};
  }
  throw {code:"http", status:r.status};
}
async function api(path,opts,retry){
  opts = opts || {}; if(retry===undefined) retry = true;
  if(!S.session) throw {code:"auth"};
  if(Date.now()/1000 > S.session.expires_at-60) await refreshToken();
  const r = await fetch(API+path, Object.assign({}, opts, {headers:Object.assign({apikey:KEY, Authorization:"Bearer "+S.session.access_token, "Content-Type":"application/json"}, opts.headers||{})}));
  if(r.status===401 && retry){ await refreshToken(); return api(path,opts,false); }
  if(!r.ok){ let msg=""; try{ msg=await r.text(); }catch(e){} throw {code:"http", status:r.status, msg}; }
  return r;
}
const toRow = d => ({
  id:d.id, data:d.data||null, valor_centavos:d.valor==null?null:d.valor, descricao:d.descricao||"", local:d.local||"",
  categoria:d.categoria||"", metodo:d.metodo||"", autor:d.autor||"", criado_em:new Date(d.criadoEm||Date.now()).toISOString(), excluido:!!d.excluido
});
const fromRow = r => ({
  id:r.id, data:r.data||today(), valor:r.valor_centavos==null?null:Number(r.valor_centavos), descricao:r.descricao||"", local:r.local||"",
  categoria:r.categoria||"", metodo:r.metodo||"", autor:r.autor||"", criadoEm:Date.parse(r.criado_em)||0, excluido:!!r.excluido,
  alteradoPor:(r.alterado_por||"").toLowerCase(), atualizadoServ:Date.parse(r.atualizado_em)||0
});

async function sync(){
  if(!HAS_SYNC || !S.session || S.syncing) { renderSync(); return; }
  S.syncing = true; renderSync();
  try{
    // 0) confere se este e-mail está liberado na família
    try{
      const rf = await api("/rest/v1/familia?select=email,admin&order=email");
      S.familia = await rf.json(); store.set("familia",S.familia);
      const eu = (S.session && S.session.user.email || "").toLowerCase();
      S.membro = S.familia.some(f => f.email===eu);
    }catch(e){ if(e && e.code==="http" && e.status===404){ S.familia=null; S.membro=true; } else throw e; }
    if(!S.membro){
      S.online = true;
      showBanner("Seu e-mail ("+(S.session.user.email||"")+") ainda não foi liberado. Peça para alguém da família adicionar você em Ajustes → Família. Seus lançamentos ficam guardados aqui até lá.");
      return;
    }
    // 1) envia o que foi feito neste aparelho
    const ids = [...S.dirty];
    for(let i=0;i<ids.length;i+=200){
      const chunk = ids.slice(i,i+200).map(id => S.items.get(id)).filter(Boolean);
      const marks = chunk.map(d => d.atualizadoLocal);
      if(chunk.length) await api("/rest/v1/despesas?on_conflict=id",{method:"POST",headers:{Prefer:"resolution=merge-duplicates,return=minimal"},body:JSON.stringify(chunk.map(toRow))});
      chunk.forEach((d,k) => { const cur=S.items.get(d.id); if(!cur || cur.atualizadoLocal===marks[k]) S.dirty.delete(d.id); });
      saveLocal();
    }
    if(S.listsDirty){
      const enviado = JSON.stringify(S.lists);
      await api("/rest/v1/config?on_conflict=id",{method:"POST",headers:{Prefer:"resolution=merge-duplicates,return=minimal"},body:JSON.stringify([{id:"listas", valor:JSON.parse(enviado)}])});
      // só marca como enviado se ninguém mexeu nas listas enquanto enviava
      if(JSON.stringify(S.lists)===enviado){ S.listsDirty=false; store.set("listsDirty",false); }
    }
    // 2) recebe o que a família lançou (com 5 min de folga para não perder nada)
    let desde = S.lastPull ? new Date(Date.parse(S.lastPull)-5*60*1000).toISOString() : "1970-01-01T00:00:00Z";
    for(let guard=0; guard<50; guard++){
      const r = await api("/rest/v1/despesas?select=*&atualizado_em=gt."+encodeURIComponent(desde)+"&order=atualizado_em.asc&limit=1000");
      const rows = await r.json();
      for(const row of rows){ if(!S.dirty.has(row.id)) S.items.set(row.id, fromRow(row)); }
      if(rows.length){ desde = rows[rows.length-1].atualizado_em; if(!S.lastPull || Date.parse(desde)>Date.parse(S.lastPull)) S.lastPull = desde; }
      if(rows.length<1000) break;
    }
    saveLocal();
    if(!S.listsDirty){
      const rc = await api("/rest/v1/config?select=valor&id=eq.listas");
      const cfg = (await rc.json())[0];
      if(S.listsDirty){ /* mudou durante o envio: manda de novo na próxima sincronização */ setTimeout(sync,500); }
      else if(cfg && cfg.valor && Array.isArray(cfg.valor.cats) && Array.isArray(cfg.valor.mets)){
        const novo = JSON.stringify(cfg.valor)!==JSON.stringify(S.lists);
        S.lists = {cats:cfg.valor.cats, mets:cfg.valor.mets, cores:(cfg.valor.cores && typeof cfg.valor.cores==="object") ? cfg.valor.cores : {}, coresV1:!!cfg.valor.coresV1}; store.set("lists",S.lists);
        if(!S.lists.coresV1){ migraPagamentos(); } else if(novo){ renderLists(); quick.refreshChips(); }
      } else if(!cfg && !S.lists.coresV1){ migraPagamentos(); }
    }
    S.online = true; showBanner(""); if(S.tab==="ajustes") renderAccount();
    // guarda até onde este aparelho já viu; as marcas usam o valor de quando o app foi aberto (S.vistoAntes)
    if(S.lastPull){ store.set("vistoEm", Date.parse(S.lastPull)); }
  }catch(e){
    S.online = false;
    if(e && e.code==="http"){
      if(e.status===401 || e.status===403) showBanner("O banco recusou o acesso. Confira se as regras do banco foram criadas (arquivo supabase.sql).");
      else if(e.status===404) showBanner("Tabela não encontrada no banco. Rode o arquivo supabase.sql no Supabase.");
      else showBanner("Erro ao sincronizar ("+e.status+"). Os lançamentos continuam guardados neste aparelho.");
    }
  }finally{
    S.syncing = false; renderSync(); render();
  }
}
setInterval(() => { if(!document.hidden) sync(); }, 30000);
window.addEventListener("online", sync);
document.addEventListener("visibilitychange", () => { if(!document.hidden) sync(); });
$("sync").onclick = () => sync();

/* ============ Login ============ */
let signupMode=false;
function setMode(m){
  signupMode=m;
  $("lTitle").textContent = m ? "Primeiro acesso" : "Caixa da Família";
  $("lSub").textContent = m ? "Use o e-mail que a família cadastrou no app e crie sua senha (mínimo 6 caracteres)." : "Entre com seu e-mail e senha.";
  $("lSenha2Box").hidden = !m; $("lBtn").textContent = m ? "Criar senha e entrar" : "Entrar";
  $("lMode").textContent = m ? "Já tenho senha. Entrar" : "Primeiro acesso? Criar minha senha";
  $("lSenha").autocomplete = m ? "new-password" : "current-password"; $("lErr").hidden=true;
}
$("lMode").onclick = () => setMode(!signupMode);
function showLogin(msg){ const le=store.get("lastEmail",""); if(le && !$("lEmail").value) $("lEmail").value=le; $("login").hidden=false; const e=$("lErr"); e.textContent=msg||""; e.hidden=!msg; }
$("loginForm").addEventListener("submit", async e => {
  e.preventDefault();
  const email=$("lEmail").value.trim(), senha=$("lSenha").value, err=$("lErr"), btn=$("lBtn");
  err.hidden=true;
  if(!email || !senha){ err.textContent="Preencha e-mail e senha."; err.hidden=false; return; }
  if(signupMode && senha!==$("lSenha2").value){ err.textContent="As duas senhas não são iguais."; err.hidden=false; return; }
  if(signupMode && senha.length<6){ err.textContent="A senha precisa ter pelo menos 6 caracteres."; err.hidden=false; return; }
  const label = btn.textContent; btn.disabled=true; btn.textContent = signupMode ? "Criando…" : "Entrando…";
  try{
    if(signupMode){
      const rs = await fetch(API+"/auth/v1/signup",{method:"POST",headers:{apikey:KEY,"Content-Type":"application/json"},body:JSON.stringify({email,password:senha})});
      let j={}; try{ j=await rs.json(); }catch(x){}
      const m = String(j.msg||j.message||j.error_description||j.error_code||"").toLowerCase();
      if(!rs.ok){
        err.textContent = m.includes("already") ? "Esse e-mail já tem senha. Toque em “Já tenho senha. Entrar”."
          : m.includes("signup") && m.includes("disabled") || m.includes("not allowed") ? "O cadastro está desligado no Supabase. Peça para o Cristiano ligar “Allow new users to sign up”."
          : m.includes("password") ? "Senha fraca. Use pelo menos 6 caracteres."
          : "Não foi possível criar a senha ("+rs.status+").";
        err.hidden=false; return;
      }
      if(!j.access_token){ err.textContent="Conta criada, mas o Supabase pediu confirmação por e-mail. Abra o e-mail de confirmação e depois entre aqui, ou peça para o Cristiano desligar “Confirm email”."; err.hidden=false; setMode(false); return; }
    }
    const r = await passwordLogin(email,senha);
    if(!r.ok){ err.textContent = r.status===400 ? "E-mail ou senha incorretos." : "Não foi possível entrar ("+r.status+")."; err.hidden=false; return; }
    if($("lKeep").checked) store.set("cred",{e:email,s:senha}); else store.del("cred");
    store.set("lastEmail",email);
    $("login").hidden=true; $("lSenha").value="";
    // lançamentos feitos antes do login ficam com o nome de quem entrou
    for(const d of S.items.values()) if(!d.autor){ d.autor=autorPadrao(); S.dirty.add(d.id); }
    saveLocal(); renderAccount(); sync();
  }catch(ex){ err.textContent="Sem internet. Conecte-se para entrar pela primeira vez."; err.hidden=false; }
  finally{ btn.disabled=false; btn.textContent=label; if($("login").hidden){ setMode(false); $("lSenha2").value=""; } }
});
(function(){
  const b=$("logout"); let armed=false, t;
  b.onclick = () => {
    if(!armed){ armed=true; b.classList.add("armed"); b.textContent = S.dirty.size ? "Há "+S.dirty.size+" não enviados. Sair mesmo assim?" : "Confirmar saída"; t=setTimeout(()=>{armed=false;b.classList.remove("armed");b.textContent="Sair desta conta";},4000); return; }
    clearTimeout(t);
    ["items","dirty","lastPull","listsDirty","cred","familia"].forEach(store.del);
    S.items=new Map(); S.dirty=new Set(); S.lastPull=null; S.familia=null; S.membro=true;
    endSession(""); render(); armed=false; b.classList.remove("armed"); b.textContent="Sair desta conta";
  };
})();

/* ============ Telas ============ */
function renderSync(){
  const p=$("sync"), t=$("syncTxt"); p.className="pill";
  const n = S.dirty.size;
  if(!HAS_SYNC){ p.classList.add("wait"); t.textContent="Só neste aparelho"; return; }
  if(S.syncing){ t.textContent = "Sincronizando…"; return; }
  if(n){ p.classList.add("wait"); t.textContent = n+" aguardando envio"; return; }
  if(S.online){ p.classList.add("ok"); t.textContent="Sincronizado"; return; }
  t.textContent = S.online===false ? "Sem internet" : "Iniciando…";
}
function render(){
  const list = items(); const total = list.reduce((s,d)=>s+(d.valor||0),0);
  $("mLabel").textContent = monthName(S.month); $("mTotal").textContent = money(total);
  const inc = list.filter(isIncomplete).length;
  const nov = list.filter(novidade).length;
  $("tabExt").textContent = inc ? "Extrato ("+inc+")" : "Extrato";
  const dot=$("novDot"); if(dot){ dot.hidden=!nov; dot.textContent=String(nov); dot.title=nov+(nov===1?" novidade":" novidades")+" de outras pessoas"; }
  if(S.tab==="extrato") renderList(list,inc);
  if(S.tab==="graficos"){ if(S.gview==="ano") renderYear(); else renderCharts(list,total); }
  renderSync();
}
function renderList(list,inc){
  const fb=$("filters"); fb.innerHTML="";
  const nov=list.filter(novidade).length; if(!nov && S.filter==="nov") S.filter="todos";
  [["todos","Todos ("+list.length+")"],["inc","A completar ("+inc+")"]].concat(nov?[["nov","Novidades ("+nov+")"]]:[]).forEach(([k,l]) => {
    const b=document.createElement("button"); b.className="chip"; b.textContent=l; b.setAttribute("aria-pressed",String(S.filter===k)); b.onclick=()=>{S.filter=k;render();}; fb.appendChild(b);
  });
  let rows = S.filter==="inc" ? list.filter(isIncomplete) : S.filter==="nov" ? list.filter(novidade) : list;
  // filtros por categoria e forma de pagamento
  const opc=(sel,lista,vazio,atual)=>{ const vals=[...new Set([...lista,...list.map(d=>d[sel.dataset.k]).filter(Boolean)])];
    sel.innerHTML=""; const o0=document.createElement("option"); o0.value=""; o0.textContent=sel.dataset.k==="categoria"?"Todas as categorias":"Todas as formas de pagamento"; sel.appendChild(o0);
    vals.forEach(v=>{ const o=document.createElement("option"); o.value=v; o.textContent=v; sel.appendChild(o); });
    const ov=document.createElement("option"); ov.value="__vazio"; ov.textContent=vazio; sel.appendChild(ov);
    sel.value=atual||""; if(sel.value!==(atual||"")) sel.value=""; };
  opc($("fCat"),S.lists.cats,"Sem categoria",S.fCat); opc($("fMet"),S.lists.mets,"Sem forma de pagamento",S.fMet);
  S.fCat=$("fCat").value; S.fMet=$("fMet").value;
  $("fCat").classList.toggle("on",!!S.fCat); $("fMet").classList.toggle("on",!!S.fMet); $("fLimpar").hidden=!(S.fCat||S.fMet);
  const casa=(v,f)=> !f || (f==="__vazio" ? !v : v===f);
  if(S.fCat||S.fMet){ rows=rows.filter(d=>casa(d.categoria,S.fCat)&&casa(d.metodo,S.fMet)); }
  const fs=$("fSum"); fs.hidden=!(S.fCat||S.fMet); if(!fs.hidden) fs.textContent=rows.length+(rows.length===1?" despesa":" despesas")+" · "+money(rows.reduce((a,d)=>a+(d.valor||0),0));
  if(S.wide && S.busca){ const q=S.busca.toLowerCase(); rows=rows.filter(d => [d.descricao,d.local,d.categoria,d.metodo,d.autor].some(x => (x||"").toLowerCase().includes(q))); }
  const box=$("list"); box.innerHTML="";
  if(!rows.length){ const e=document.createElement("div"); e.className="empty"; e.textContent = S.filter==="inc" ? "Tudo completo neste mês." : (S.wide && S.busca) ? "Nada encontrado para “"+S.busca+"”." : "Nenhuma despesa em "+monthName(S.month)+". "+(S.wide?"Clique em “Lançar despesa”, no menu à esquerda,":"Use a aba Lançar")+" para registrar a primeira."; box.appendChild(e); return; }
  if(S.wide){ renderTable(box,rows); return; }
  const byDay=new Map(); rows.forEach(d => { if(!byDay.has(d.data)) byDay.set(d.data,[]); byDay.get(d.data).push(d); });
  for(const [day,arr] of byDay){
    const sec=document.createElement("div"); sec.className="day";
    const h=document.createElement("h3"); const a=document.createElement("span"); a.textContent=dayLabel(day);
    const b=document.createElement("span"); b.className="num"; b.textContent=money(arr.reduce((s,d)=>s+(d.valor||0),0)); h.append(a,b); sec.appendChild(h);
    for(const d of arr){
      const it=document.createElement("button"); it.className="item"; it.type="button"; it.onclick=()=>openSheet(d.id);
      const t=document.createElement("span"); t.className="d"; t.textContent=d.descricao||d.local||d.categoria||d.metodo||"Sem descrição";
      const v=document.createElement("span"); v.className="v num"; v.textContent = d.valor!=null ? money(d.valor) : "—";
      const m=document.createElement("span"); m.className="meta";
      const add=(txt,cls)=>{ const s=document.createElement("span"); if(cls) s.className=cls; s.textContent=txt; m.appendChild(s); };
      if(d.local && d.descricao) add(d.local);
      if(d.categoria) add(d.categoria,"tag");
      if(d.metodo){ add(d.metodo,"tag"); pintaPag(m.lastChild,d.metodo); }
      const nv=novidade(d); if(nv){ add(nv,"tag novo"); }
      if(isIncomplete(d)) add("Completar","tag inc");
      if(S.dirty.has(d.id)) add("Não enviado","tag");
      if(d.autor) add("por "+d.autor);
      it.append(t,v,m); sec.appendChild(it);
    }
    box.appendChild(sec);
  }
}
function groupBy(list,key,empty){ const m=new Map(); list.forEach(d => { if(d.valor==null) return; const k=d[key]||empty; m.set(k,(m.get(k)||0)+d.valor); }); return [...m.entries()].sort((a,b)=>b[1]-a[1]); }
function bars(host,groups,total,colorFor,onPick){
  host.innerHTML="";
  if(!groups.length){ const e=document.createElement("div"); e.className="hint"; e.textContent="Sem valores neste mês."; host.appendChild(e); return; }
  const max = groups[0][1] || 1;
  groups.forEach(([name,val],i) => {
    const r=document.createElement("div"); r.className="bar";
    const n=document.createElement("span"); n.className="n"; n.textContent=name;
    const t=document.createElement("span"); t.className="t num"; t.textContent=money(val);
    const p=document.createElement("span"); p.className="p"; p.textContent=Math.round(val/total*100)+"%"; t.appendChild(p);
    const tr=document.createElement("div"); tr.className="track"; const fl=document.createElement("div"); fl.className="fill";
    fl.style.width = Math.max(1,val/max*100)+"%"; fl.style.background = "var("+colorFor(name,i)+")"; tr.appendChild(fl);
    r.append(n,t,tr); host.appendChild(r);
    if(onPick){ clicavel(r,()=>onPick(name),"Ver despesas de "+name); }
  });
}
function clicavel(el,fn,label){ el.classList.add("pick"); el.tabIndex=0; el.setAttribute("role","button"); if(label) el.setAttribute("aria-label",label); el.onclick=fn; el.onkeydown=e=>{ if(e.key==="Enter"||e.key===" "){ e.preventDefault(); fn(); } }; }
const doGrupo=(key,vazio)=>(d,nome)=>(d[key]||vazio)===nome;
/* ---------- Detalhamento: lista das despesas que formam um valor ---------- */
function openDetail(titulo,rows){
  rows=rows.filter(d=>!d.excluido).sort((a,b)=>b.data.localeCompare(a.data)||(b.valor||0)-(a.valor||0));
  $("detTitle").textContent=titulo;
  const tot=rows.reduce((s,d)=>s+(d.valor||0),0);
  $("detSum").textContent=rows.length+(rows.length===1?" despesa":" despesas")+" · "+money(tot);
  const box=$("detList"); box.innerHTML="";
  if(!rows.length){ const e=document.createElement("div"); e.className="empty"; e.textContent="Nenhuma despesa."; box.appendChild(e); }
  for(const d of rows){
    const it=document.createElement("button"); it.type="button"; it.className="item";
    it.onclick=()=>{ closeDetail(); openSheet(d.id); };
    const t=document.createElement("span"); t.className="d"; t.textContent=d.descricao||d.local||d.categoria||"Sem descrição";
    const v=document.createElement("span"); v.className="v num"; v.textContent=d.valor!=null?money(d.valor):"—";
    const m=document.createElement("span"); m.className="meta";
    const add=(txt,cls)=>{ const x=document.createElement("span"); if(cls) x.className=cls; x.textContent=txt; m.appendChild(x); return x; };
    const [y,mm,dd]=d.data.split("-"); add(dd+"/"+mm+"/"+y,"num");
    if(d.local && d.descricao) add(d.local);
    if(d.categoria) add(d.categoria,"tag");
    if(d.metodo) pintaPag(add(d.metodo,"tag"),d.metodo);
    if(d.autor) add("por "+d.autor);
    it.append(t,v,m); box.appendChild(it);
  }
  $("detSheet").hidden=false;
}
function closeDetail(){ $("detSheet").hidden=true; }
function renderCharts(list,total){
  const {days} = monthRange(S.month); const cur = S.month===today().slice(0,7); const elapsed = cur ? Number(today().slice(8)) : days;
  $("kTotal").textContent=money(total); $("kQtd").textContent=String(list.length); $("kMedia").textContent=money(Math.round(total/Math.max(1,elapsed)));
  const catColor = n => { const i=S.lists.cats.indexOf(n); return i<0 ? "--c9" : COLORS[i%(COLORS.length-1)]; };
  const mn=monthName(S.month);
  bars($("chCat"), groupBy(list,"categoria","Sem categoria"), total||1, n => n==="Sem categoria" ? "--c9" : catColor(n), n=>openDetail(n+" · "+mn, list.filter(d=>d.valor!=null && doGrupo("categoria","Sem categoria")(d,n))));
  bars($("chMet"), groupBy(list,"metodo","Sem forma de pagamento"), total||1, (n,i) => n==="Sem forma de pagamento" ? "--c9" : corPag(n) ? "--pg-"+corPag(n) : COLORS[i%(COLORS.length-1)], n=>openDetail(n+" · "+mn, list.filter(d=>d.valor!=null && doGrupo("metodo","Sem forma de pagamento")(d,n))));
  const per = new Array(days).fill(0); list.forEach(d => { if(d.valor) per[Number(d.data.slice(8))-1]+=d.valor; });
  const mx = Math.max(1,...per); const box=$("chDays"); box.innerHTML="";
  per.forEach((v,i) => { const b=document.createElement("div"); b.style.height=(v/mx*100)+"%"; if(!v) b.className="zero"; b.title=(i+1)+": "+money(v); box.appendChild(b);
    if(v){ const dia=S.month+"-"+pad(i+1); clicavel(b,()=>openDetail("Dia "+pad(i+1)+"/"+S.month.slice(5)+"/"+S.month.slice(0,4), list.filter(d=>d.data===dia)),"Ver despesas do dia "+(i+1)); } });
  $("lastDay").textContent=String(days);
  renderCompare(list);
}
/* ---------- Comparação com a média ---------- */
const MES_CURTO=["Jan","Fev","Mar","Abr","Mai","Jun","Jul","Ago","Set","Out","Nov","Dez"];
function monthTotals(cat){ // mapa "AAAA-MM" -> centavos (cat opcional)
  const m=new Map();
  for(const d of S.items.values()){ if(d.excluido||d.valor==null||!d.data) continue; if(cat!==undefined && (d.categoria||"Sem categoria")!==cat) continue; const k=d.data.slice(0,7); m.set(k,(m.get(k)||0)+d.valor); }
  return m;
}
function firstMonth(){ let f=null; for(const d of S.items.values()){ if(!d.excluido&&d.data&&(!f||d.data<f)) f=d.data; } return f?f.slice(0,7):null; }
function renderCompare(list){
  const box=$("chCmp"); box.innerHTML="";
  const fm=firstMonth(); const prev=[]; for(let i=1;i<=12;i++){ const m=shiftMonth(S.month,-i); if(fm && m>=fm) prev.push(m); }
  if(!prev.length){ const e=document.createElement("div"); e.className="hint"; e.textContent="Ainda não há meses anteriores para comparar. A comparação aparece a partir do segundo mês de uso."; box.appendChild(e); return; }
  const prevSet=new Set(prev); const hist=new Map();
  for(const d of S.items.values()){ if(d.excluido||d.valor==null||!d.data||!prevSet.has(d.data.slice(0,7))) continue; const k=d.categoria||"Sem categoria"; hist.set(k,(hist.get(k)||0)+d.valor); }
  const now=new Map(groupBy(list,"categoria","Sem categoria"));
  const cats=[...new Set([...now.keys(),...hist.keys()])].map(k=>({k,cur:now.get(k)||0,avg:Math.round((hist.get(k)||0)/prev.length)})).filter(x=>x.cur||x.avg).sort((a,b)=>(b.cur-b.avg)-(a.cur-a.avg));
  const g=document.createElement("div"); g.className="cmp";
  const hd=(t,c)=>{ const s=document.createElement("span"); s.className="a"; if(c) s.style.textAlign=c; s.textContent=t; g.appendChild(s); };
  hd("Categoria","left"); hd("Este mês / média"); hd("Diferença");
  for(const x of cats){
    const n=document.createElement("span"); n.className="n"; n.textContent=x.k;
    const a=document.createElement("span"); a.className="a num"; a.textContent=money(x.cur)+" / "+money(x.avg);
    const dlt=document.createElement("span"); dlt.className="delta num";
    if(!x.avg){ dlt.classList.add("up"); dlt.textContent="novo"; }
    else { const p=Math.round((x.cur-x.avg)/x.avg*100); dlt.classList.add(p>=10?"up":p<=-10?"down":"eq"); dlt.textContent=(p>0?"+":"")+p+"%"; }
    g.append(n,a,dlt);
  }
  box.appendChild(g);
  const nt=document.createElement("p"); nt.className="hint"; nt.style.marginBottom="0"; nt.textContent="Média calculada sobre "+prev.length+(prev.length===1?" mês anterior.":" meses anteriores."); box.appendChild(nt);
}
/* ---------- Visão anual ---------- */
function renderYear(){
  const y = S.year || Number(S.month.slice(0,4)); S.year=y;
  $("yLabel").textContent=String(y);
  const ym=i=>y+"-"+pad(i+1), pym=i=>(y-1)+"-"+pad(i+1);
  const all=monthTotals(); const cur=MES_CURTO.map((_,i)=>all.get(ym(i))||0), prv=MES_CURTO.map((_,i)=>all.get(pym(i))||0);
  const total=cur.reduce((a,b)=>a+b,0);
  const nowYm=today().slice(0,7); const fm=firstMonth();
  const counted=MES_CURTO.map((_,i)=>ym(i)).filter(m=>m<=nowYm && (!fm||m>=fm)).length || 1;
  const media=Math.round(total/counted); const picoI=cur.indexOf(Math.max(...cur));
  $("yTotal").textContent=money(total); $("yMedia").textContent=money(media); $("yPico").textContent = total ? MES_CURTO[picoI]+" · "+money(cur[picoI]) : "—";
  // barras mensais
  const temPrev=prv.some(v=>v>0);
  const lg=$("yLegend"); lg.innerHTML="";
  const leg=(c,t)=>{ const s=document.createElement("span"); s.className="legend"; const i=document.createElement("i"); i.style.background=c; s.append(i,document.createTextNode(t)); lg.appendChild(s); };
  leg("var(--accent)",String(y)); if(temPrev) leg("var(--line)",String(y-1)); leg("var(--c3)","Mês mais caro");
  const box=$("chMonths"); box.innerHTML="";
  const mx=Math.max(1,...cur,...prv)*1.12;
  const g=document.createElement("div"); g.className="mbars";
  cur.forEach((v,i)=>{
    const c=document.createElement("div"); c.className="mbar"; c.title=MES_CURTO[i]+"/"+y+": "+money(v)+(temPrev?" · "+(y-1)+": "+money(prv[i]):"");
    if(v){ const mes=ym(i); clicavel(c,()=>openDetail(MES_CURTO[i]+"/"+y, [...S.items.values()].filter(d=>!d.excluido&&d.valor!=null&&d.data&&d.data.slice(0,7)===mes)),"Ver despesas de "+MES_CURTO[i]); }
    if(temPrev){ const p=document.createElement("div"); p.className="prev"; p.style.height=(prv[i]/mx*100)+"%"; c.appendChild(p); }
    const b=document.createElement("div"); b.className="cur"+(v&&i===picoI?" pk":""); b.style.height=(v/mx*100)+"%"; c.appendChild(b);
    if(v){ const l=document.createElement("span"); l.className="vl num"; l.style.setProperty("--h",(v/mx*100)+"%"); l.textContent=v>=100000?Math.round(v/100000)+"k":Math.round(v/100); c.appendChild(l); }
    g.appendChild(c);
  });
  if(total){ const al=document.createElement("div"); al.className="avgline"; al.style.bottom=(media/mx*100)+"%"; const t=document.createElement("span"); t.textContent="média "+money(media); al.appendChild(t); g.appendChild(al); }
  box.appendChild(g);
  const ml=document.createElement("div"); ml.className="mlabels"; MES_CURTO.forEach(m=>{ const s=document.createElement("span"); s.textContent=m; ml.appendChild(s); }); box.appendChild(ml);
  // dados por categoria
  const yearItems=[...S.items.values()].filter(d=>!d.excluido&&d.valor!=null&&d.data&&d.data.slice(0,4)===String(y));
  const catMap=new Map();
  yearItems.forEach(d=>{ const k=d.categoria||"Sem categoria"; if(!catMap.has(k)) catMap.set(k,new Array(12).fill(0)); catMap.get(k)[Number(d.data.slice(5,7))-1]+=d.valor; });
  const cats=[...catMap.entries()].map(([k,arr])=>({k,arr,tot:arr.reduce((a,b)=>a+b,0)})).sort((a,b)=>b.tot-a.tot);
  // mapa de calor
  const hb=$("chHeat"); hb.innerHTML="";
  if(!cats.length){ const e=document.createElement("div"); e.className="hint"; e.textContent="Sem despesas com valor em "+y+"."; hb.appendChild(e); }
  else{
    const t=document.createElement("table"); t.className="heat"; const tr0=document.createElement("tr");
    const th0=document.createElement("th"); th0.className="cat"; th0.textContent="Categoria"; tr0.appendChild(th0);
    MES_CURTO.forEach(m=>{ const th=document.createElement("th"); th.textContent=m; tr0.appendChild(th); });
    const tht=document.createElement("th"); tht.textContent="Total"; tht.style.textAlign="right"; tr0.appendChild(tht); t.appendChild(tr0);
    cats.forEach(c=>{
      const tr=document.createElement("tr"); const th=document.createElement("th"); th.className="cat"; th.textContent=c.k; tr.appendChild(th);
      const cmx=Math.max(...c.arr), avg=c.tot/counted;
      c.arr.forEach((v,i)=>{ const td=document.createElement("td");
        if(v){ const a=v/cmx; td.style.background="color-mix(in srgb, var(--accent) "+Math.round(12+a*70)+"%, var(--surface))"; if(a>.55) td.style.color="var(--accent-fg)";
          td.textContent=v>=100000?(v/100000).toFixed(1).replace(".",",")+"k":String(Math.round(v/100)); td.title=c.k+" em "+MES_CURTO[i]+": "+money(v);
          clicavel(td,()=>openDetail(c.k+" · "+MES_CURTO[i]+"/"+y, yearItems.filter(d=>d.data.slice(5,7)===pad(i+1) && doGrupo("categoria","Sem categoria")(d,c.k))),c.k+" em "+MES_CURTO[i]);
          if(counted>2 && v>=avg*1.5) td.classList.add("hot"); }
        else { td.textContent="·"; td.style.color="var(--line)"; }
        tr.appendChild(td); });
      const tt=document.createElement("td"); tt.className="tot"; tt.textContent=money(c.tot); tr.appendChild(tt); t.appendChild(tr);
    });
    hb.appendChild(t);
  }
  // picos sazonais
  const pb=$("chPicos"); pb.innerHTML="";
  const picos=[]; cats.forEach(c=>{ const avg=c.tot/counted; c.arr.forEach((v,i)=>{ if(counted>2 && v>=avg*1.5 && v>=5000) picos.push({k:c.k,i,v,x:v/avg}); }); });
  picos.sort((a,b)=>(b.v-b.v/b.x)-(a.v-a.v/a.x));
  if(!picos.length){ const e=document.createElement("div"); e.className="hint"; e.textContent = counted>2 ? "Nenhum pico relevante neste ano." : "Os picos aparecem depois de 3 meses de uso."; pb.appendChild(e); }
  picos.slice(0,8).forEach(p=>{ const d=document.createElement("div"); d.className="pico"; clicavel(d,()=>openDetail(p.k+" · "+MES_CURTO[p.i]+"/"+y, yearItems.filter(x=>x.data.slice(5,7)===pad(p.i+1) && doGrupo("categoria","Sem categoria")(x,p.k)))); const a=document.createElement("span"); const b=document.createElement("b"); b.textContent=p.k; a.append(b,document.createTextNode(" em "+MES_CURTO[p.i]));
    const v=document.createElement("span"); v.className="num"; v.textContent=money(p.v)+" · "+p.x.toFixed(1).replace(".",",")+"× a média"; d.append(a,v); pb.appendChild(d); });
  // rankings
  const catColor = n => { const i=S.lists.cats.indexOf(n); return i<0 ? "--c9" : COLORS[i%(COLORS.length-1)]; };
  bars($("chYCat"), cats.map(c=>[c.k,c.tot]), total||1, n => n==="Sem categoria" ? "--c9" : catColor(n), n=>openDetail(n+" · "+y, yearItems.filter(d=>doGrupo("categoria","Sem categoria")(d,n))));
  bars($("chYMet"), groupBy(yearItems,"metodo","Sem forma de pagamento"), total||1, (n,i) => n==="Sem forma de pagamento" ? "--c9" : corPag(n) ? "--pg-"+corPag(n) : COLORS[i%(COLORS.length-1)], n=>openDetail(n+" · "+y, yearItems.filter(d=>doGrupo("metodo","Sem forma de pagamento")(d,n))));
  $("exportBtn").textContent="Exportar ano para Excel";
}
function setGView(v){
  S.gview=v; document.querySelectorAll(".seg button").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.g===v)));
  $("gMes").hidden = v!=="mes"; $("gAno").hidden = v!=="ano";
  $("exportBtn").textContent = v==="ano" ? "Exportar ano para Excel" : "Exportar mês para Excel";
  if(v==="ano") S.year=Number(S.month.slice(0,4));
  render();
}
document.querySelectorAll(".seg button").forEach(b=>b.onclick=()=>setGView(b.dataset.g));
$("prevY").onclick=()=>{ S.year--; render(); }; $("nextY").onclick=()=>{ S.year++; render(); };
// Setas para subir/descer um item; a ordem aparece igual na tela de lançar e vale para toda a família.
let ultimoMov=null;
function moveBtns(key,i,name){
  const g=document.createElement("span"); g.className="move";
  [["up","▲",-1,"Subir "],["down","▼",1,"Descer "]].forEach(([c,txt,d,lbl]) => {
    const b=document.createElement("button"); b.type="button"; b.className="mv "+c; b.textContent=txt; b.setAttribute("aria-label",lbl+name);
    const j=i+d; b.disabled = j<0 || j>=S.lists[key].length;
    b.onclick=()=>{ const arr=S.lists[key].slice(); [arr[i],arr[j]]=[arr[j],arr[i]]; S.lists[key]=arr; ultimoMov={key,name,c}; saveLists(); };
    g.appendChild(b);
  });
  return g;
}
function renderLists(){
  renderMetEdit();
  [["catEdit","cats"]].forEach(([hid,key]) => {
    const box=$(hid); box.innerHTML="";
    S.lists[key].forEach((name,i) => {
      const row=document.createElement("div"); row.className="metrow";
      const t=document.createElement("span"); t.className="chip"; t.textContent=name;
      const sp=document.createElement("span"); sp.style.marginLeft="auto";
      const x=document.createElement("button"); x.type="button"; x.className="del"; x.setAttribute("aria-label","Remover "+name); x.textContent="×";
      x.onclick=()=>{ S.lists[key]=S.lists[key].filter((_,j)=>j!==i); saveLists(); };
      row.append(t,sp,moveBtns(key,i,name),x); box.appendChild(row);
    });
  });
}
// Uma vez só: garante os cartões da família na lista, já com as cores pedidas.
function migraPagamentos(){
  const nomes=[["Flash","flash"],["Banricard","banricard"],["Bradesco","bradesco"],["Nubank","nubank"]];
  const mets=S.lists.mets.slice();
  nomes.forEach(([nome,k]) => { if(!mets.some(m=>m.toLowerCase().includes(k))) mets.push(nome); });
  S.lists = Object.assign({}, S.lists, {mets, coresV1:true, cores:Object.assign({}, S.lists.cores||{})});
  saveLists();
}
function renderMetEdit(){
  const box=$("metEdit"); box.innerHTML="";
  S.lists.mets.forEach((name,i) => {
    const row=document.createElement("div"); row.className="metrow";
    const t=document.createElement("span"); t.className="chip"; t.textContent=name; pintaPag(t,name);
    const sw=document.createElement("div"); sw.className="swatches"; sw.setAttribute("role","radiogroup"); sw.setAttribute("aria-label","Cor de "+name);
    const atual=corPag(name);
    PAG_CORES.forEach(([k,rot]) => {
      const b=document.createElement("button"); b.type="button"; b.className="sw"; if(k) b.dataset.cor=k; else b.classList.add("none");
      b.title=rot; b.setAttribute("aria-label",rot); b.setAttribute("role","radio"); b.setAttribute("aria-checked",String(atual===k));
      b.onclick=()=>{ S.lists.cores=Object.assign({},S.lists.cores||{}); S.lists.cores[name]=k; saveLists(); };
      sw.appendChild(b);
    });
    const x=document.createElement("button"); x.type="button"; x.className="del"; x.setAttribute("aria-label","Remover "+name); x.textContent="×";
    x.onclick=()=>{ S.lists.mets=S.lists.mets.filter((_,j)=>j!==i); saveLists(); };
    const sp=document.createElement("span"); sp.style.marginLeft="auto"; row.append(t,sp,moveBtns("mets",i,name),x,sw); box.appendChild(row);
  });
}
function refocaMov(){ if(!ultimoMov) return; const {key,name,c}=ultimoMov; ultimoMov=null; const box=$(key==="cats"?"catEdit":"metEdit"); const b=[...box.querySelectorAll(".mv."+c)].find(x=>x.getAttribute("aria-label").endsWith(" "+name)); if(b && !b.disabled) b.focus(); }
function saveLists(){ store.set("lists",S.lists); S.listsDirty=true; store.set("listsDirty",true); renderLists(); refocaMov(); quick.refreshChips(); sync(); }
function addTo(key,inputId){ const v=$(inputId).value.trim(); if(!v) return; if(!S.lists[key].includes(v)){ S.lists[key]=S.lists[key].concat(v); saveLists(); } $(inputId).value=""; }
$("catAdd").onclick=()=>addTo("cats","catNew"); $("metAdd").onclick=()=>addTo("mets","metNew");
$("catNew").addEventListener("keydown",e=>{ if(e.key==="Enter") addTo("cats","catNew"); });
$("metNew").addEventListener("keydown",e=>{ if(e.key==="Enter") addTo("mets","metNew"); });
function renderAccount(){
  $("nome").value = S.nome;
  $("nome").placeholder = autorPadrao() || "Como aparece nos lançamentos";
  $("contaInfo").textContent = !HAS_SYNC ? "Sincronização ainda não configurada: os dados ficam só neste aparelho."
    : S.session ? "Conectado como "+(S.session.user.email||"")+"." : "";
  $("logout").hidden = !(HAS_SYNC && S.session);
  renderFamilia();
}
function renderFamilia(){
  const card=$("famCard"); const fam=S.familia;
  card.hidden = !(HAS_SYNC && S.session && Array.isArray(fam) && S.membro);
  if(card.hidden) return;
  const eu=(S.session.user.email||"").toLowerCase(); const souAdmin = fam.some(f=>f.email===eu && f.admin);
  const box=$("famList"); box.innerHTML="";
  const wrap=document.createElement("div"); wrap.className="listedit";
  fam.forEach(f => {
    const c=document.createElement("span"); c.className="chip"; const t=document.createElement("span"); t.textContent=f.email+(f.admin?" (admin)":"")+(f.email===eu?" · você":""); c.appendChild(t);
    if(souAdmin && f.email!==eu){
      const x=document.createElement("button"); x.type="button"; x.textContent="×"; x.setAttribute("aria-label","Remover "+f.email);
      let armed=false; x.onclick=async()=>{ if(!armed){ armed=true; t.textContent="Remover "+f.email+"? Toque no × de novo"; setTimeout(()=>{armed=false;renderFamilia();},3500); return; }
        try{ await api("/rest/v1/familia?email=eq."+encodeURIComponent(f.email),{method:"DELETE"}); S.familia=S.familia.filter(z=>z.email!==f.email); store.set("familia",S.familia); toast("Removido da família"); }catch(e){ toast("Sem internet. Tente de novo."); }
        renderFamilia(); };
      c.appendChild(x);
    }
    wrap.appendChild(c);
  });
  box.appendChild(wrap);
  $("famAdmin").hidden = !souAdmin;
  const ref=(API.match(/^https:\/\/([a-z0-9]+)\.supabase\.co/)||[])[1];
  $("famPainel").href = ref ? "https://supabase.com/dashboard/project/"+ref+"/auth/users" : "https://supabase.com/dashboard";
}
async function addFamilia(){
  const v=$("famNew").value.trim().toLowerCase(); if(!v) return;
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)){ toast("E-mail inválido"); return; }
  if((S.familia||[]).some(f=>f.email===v)){ toast("Já está na família"); return; }
  try{ await api("/rest/v1/familia",{method:"POST",headers:{Prefer:"return=minimal"},body:JSON.stringify([{email:v,admin:false}])});
    S.familia=(S.familia||[]).concat({email:v,admin:false}).sort((a,b)=>a.email.localeCompare(b.email)); store.set("familia",S.familia); $("famNew").value=""; toast("Adicionado. Avise a pessoa para fazer o primeiro acesso."); renderFamilia(); }
  catch(e){ toast(e && e.code==="http" ? "Não foi possível adicionar ("+e.status+")" : "Sem internet. Tente de novo."); }
}
$("famAdd").onclick=addFamilia; $("famNew").addEventListener("keydown",e=>{ if(e.key==="Enter") addFamilia(); });
$("nome").addEventListener("change", () => { S.nome=$("nome").value.trim(); store.set("nome",S.nome); toast("Nome salvo"); });

function renderTable(box,rows){
  const cols=[["data","Data",""],["descricao","Descrição",""],["local","Local",""],["categoria","Categoria",""],["metodo","Pagamento",""],["autor","Lançado por",""],["sit","Situação",""],["valor","Valor","r"]];
  const key=S.sort.k, dir=S.sort.dir;
  const val=(d,k)=> k==="sit" ? (isIncomplete(d)?0:1) : k==="valor" ? (d.valor==null?-1:d.valor) : (d[k]||"").toString().toLowerCase();
  rows=rows.slice().sort((x,y)=>{ const a=val(x,key), b=val(y,key); const c = a<b?-1:a>b?1:0; return c*dir || (y.criadoEm||0)-(x.criadoEm||0); });
  const w=document.createElement("div"); w.className="tblwrap";
  const t=document.createElement("table"); t.className="tbl";
  const th=document.createElement("thead"); const hr=document.createElement("tr");
  cols.forEach(([k,n,c])=>{ const x=document.createElement("th"); if(c) x.className=c; const bt=document.createElement("button"); bt.type="button";
    bt.textContent=n+(k===key?(dir>0?" ▲":" ▼"):""); x.setAttribute("aria-sort",k===key?(dir>0?"ascending":"descending"):"none");
    bt.onclick=()=>{ S.sort = {k, dir: k===key ? -dir : (k==="data"||k==="valor"?-1:1)}; render(); }; x.appendChild(bt); hr.appendChild(x); });
  th.appendChild(hr); t.appendChild(th);
  const tb=document.createElement("tbody");
  const td=(txt,cls)=>{ const c=document.createElement("td"); if(cls) c.className=cls; c.textContent=txt; return c; };
  const tdPag=nome=>{ const c=document.createElement("td"); if(!nome){ c.className="faint"; c.textContent="—"; return c; } const s=document.createElement("span"); s.className="tag"; s.textContent=nome; pintaPag(s,nome); c.appendChild(s); return c; };
  for(const d of rows){
    const tr=document.createElement("tr"); tr.className="row"; tr.tabIndex=0;
    tr.onclick=()=>openSheet(d.id); tr.onkeydown=e=>{ if(e.key==="Enter"||e.key===" "){ e.preventDefault(); openSheet(d.id); } };
    const [y,m,dd]=d.data.split("-");
    const sit=td(""); const tg=document.createElement("span");
    if(S.dirty.has(d.id)){ tg.className="tag"; tg.textContent="Não enviado"; } else if(isIncomplete(d)){ tg.className="tag inc"; tg.textContent="Completar"; } else { tg.className="faint"; tg.textContent="OK"; }
    sit.appendChild(tg);
    const dsc=td(d.descricao||"—","desc"+(d.descricao?"":" faint")); const nv=novidade(d); if(nv){ const s2=document.createElement("span"); s2.className="tag novo"; s2.style.marginLeft="6px"; s2.textContent=nv; dsc.appendChild(s2); }
    tr.append(td(dd+"/"+m+"/"+y,"num"), dsc, td(d.local||"—",d.local?"":"faint"), td(d.categoria||"—",d.categoria?"":"faint"), tdPag(d.metodo), td(d.autor||"—","faint"), sit, td(d.valor!=null?money(d.valor):"—","r num val"));
    tb.appendChild(tr);
  }
  t.appendChild(tb);
  const tf=document.createElement("tfoot"); const fr=document.createElement("tr"); const l=td(rows.length+(rows.length===1?" lançamento":" lançamentos")); l.colSpan=7;
  fr.append(l, td(money(rows.reduce((s,d)=>s+(d.valor||0),0)),"r num")); tf.appendChild(fr); t.appendChild(tf);
  w.appendChild(t); box.appendChild(w);
}
function openLancar(){
  if(!S.wide){ selectTab("lancar"); return; }
  S.lancando=true; $("lancarBk").hidden=false; $("v-lancar").hidden=false; quick.focus();
}
function closeLancar(){ const ae=document.activeElement; if(ae && $("v-lancar").contains(ae)) ae.blur(); S.lancando=false; $("lancarBk").hidden=true; if(S.wide) $("v-lancar").hidden=true; }
$("lancarClose").onclick=closeLancar; $("lancarBk").onclick=closeLancar;
document.addEventListener("keydown", e => {
  if(!S.wide) return;
  if(e.key==="Escape" && S.lancando){ closeLancar(); return; }
  const tag=(e.target && e.target.tagName)||""; 
  if(!S.lancando && $("sheet").hidden && $("login").hidden && !/INPUT|TEXTAREA|SELECT/.test(tag) && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key==="n"||e.key==="N")){ e.preventDefault(); openLancar(); }
});
$("busca").addEventListener("input", () => { S.busca=$("busca").value.trim(); render(); });
function selectTab(tab){
  if(S.wide && tab==="lancar"){ if(S.tab==="lancar"){ tab="extrato"; } else { tab=S.tab; openLancar(); } }
  S.tab=tab;
  document.querySelectorAll("nav.tabs button").forEach(x=>x.setAttribute("aria-selected",String(x.dataset.tab===tab)));
  ["lancar","extrato","graficos","ajustes"].forEach(t => $("v-"+t).hidden = S.wide && t==="lancar" ? !S.lancando : t!==tab);
  if(S.wide) document.querySelector('nav.tabs button[data-tab="lancar"]').setAttribute("aria-selected","false");
  if(tab==="ajustes") renderAccount();
  render();
}
document.querySelectorAll("nav.tabs button").forEach(b => b.onclick = () => { selectTab(b.dataset.tab); window.scrollTo(0,0); });
const WIDE = window.matchMedia("(min-width: 1000px)");
function onWide(){ S.wide = WIDE.matches; if(!S.wide){ S.lancando=false; $("lancarBk").hidden=true; } selectTab(S.tab); }
if(WIDE.addEventListener) WIDE.addEventListener("change",onWide); else if(WIDE.addListener) WIDE.addListener(onWide);
onWide();
$("prevM").onclick=()=>{ S.month=shiftMonth(S.month,-1); render(); };
$("nextM").onclick=()=>{ S.month=shiftMonth(S.month,1); render(); };

/* ============ Exportar Excel ============ */
function loadXLSX(){
  if(window.XLSX) return Promise.resolve();
  return new Promise((res,rej) => { const s=document.createElement("script"); s.src="vendor/xlsx.full.min.js"; s.onload=res; s.onerror=rej; document.head.appendChild(s); });
}
$("exportBtn").onclick = async () => {
  const hint=$("exportHint"); hint.textContent="";
  try{ await loadXLSX(); }catch(e){ hint.textContent="Não foi possível carregar o gerador de Excel. Abra o app uma vez com internet e tente de novo."; return; }
  const anual = S.tab==="graficos" && S.gview==="ano"; const Y=String(S.year||S.month.slice(0,4));
  const list = anual ? [...S.items.values()].filter(d=>!d.excluido&&d.data&&d.data.slice(0,4)===Y).sort((a,b)=>a.data.localeCompare(b.data)||(a.criadoEm||0)-(b.criadoEm||0)) : items().slice().reverse();
  const rows = [["Data","Valor (R$)","Descrição","Local","Categoria","Forma de pagamento","Lançado por","Situação"]];
  list.forEach(d => { const [y,m,dd]=d.data.split("-"); rows.push([dd+"/"+m+"/"+y, d.valor!=null?d.valor/100:null, d.descricao||"", d.local||"", d.categoria||"", d.metodo||"", d.autor||"", isIncomplete(d)?"A completar":"Completo"]); });
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws["!cols"]=[{wch:11},{wch:12},{wch:30},{wch:22},{wch:20},{wch:22},{wch:16},{wch:12}];
  for(let r=1;r<rows.length;r++){ const c=ws[XLSX.utils.encode_cell({r,c:1})]; if(c && c.t==="n") c.z='"R$" #,##0.00'; }
  ws["!autofilter"]={ref:"A1:H"+rows.length};
  const total = list.reduce((s,d)=>s+(d.valor||0),0)/100;
  const res = [["Resumo de "+(anual?Y:monthName(S.month))],[],[anual?"Total do ano":"Total do mês",total],[],["Categoria","Total (R$)","%"]];
  groupBy(list,"categoria","Sem categoria").forEach(([k,v]) => res.push([k,v/100,total?v/100/total:0]));
  res.push([],["Forma de pagamento","Total (R$)","%"]);
  groupBy(list,"metodo","Sem forma de pagamento").forEach(([k,v]) => res.push([k,v/100,total?v/100/total:0]));
  const ws2 = XLSX.utils.aoa_to_sheet(res); ws2["!cols"]=[{wch:26},{wch:14},{wch:8}];
  Object.keys(ws2).forEach(a => { if(a[0]==="!") return; const c=ws2[a]; if(c.t!=="n") return; if(a[0]==="B") c.z='"R$" #,##0.00'; if(a[0]==="C") c.z="0.0%"; });
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb,ws,"Despesas"); XLSX.utils.book_append_sheet(wb,ws2,"Resumo");
  if(anual){
    const cm=new Map(); list.forEach(d=>{ if(d.valor==null) return; const k=d.categoria||"Sem categoria"; if(!cm.has(k)) cm.set(k,new Array(12).fill(0)); cm.get(k)[Number(d.data.slice(5,7))-1]+=d.valor/100; });
    const head=["Categoria",...MES_CURTO,"Total"]; const grid=[head];
    [...cm.entries()].sort((a,b)=>b[1].reduce((x,y)=>x+y,0)-a[1].reduce((x,y)=>x+y,0)).forEach(([k,arr])=>grid.push([k,...arr,arr.reduce((x,y)=>x+y,0)]));
    const tm=new Array(12).fill(0); list.forEach(d=>{ if(d.valor!=null) tm[Number(d.data.slice(5,7))-1]+=d.valor/100; }); grid.push(["Total do mês",...tm,tm.reduce((x,y)=>x+y,0)]);
    const ws3=XLSX.utils.aoa_to_sheet(grid); ws3["!cols"]=[{wch:22},...MES_CURTO.map(()=>({wch:11})),{wch:13}];
    Object.keys(ws3).forEach(a=>{ if(a[0]==="!") return; const c=ws3[a]; if(c.t==="n") c.z='"R$" #,##0.00'; });
    XLSX.utils.book_append_sheet(wb,ws3,"Categoria x Mês");
  }
  XLSX.writeFile(wb, "despesas-"+(anual?Y:S.month)+".xlsx");
  toast("Planilha gerada");
};

/* ============ Início ============ */
/* ============ Histórico de alterações ============ */
const NOMES_CAMPO={data:"Data",valor_centavos:"Valor",descricao:"Descrição",local:"Local",categoria:"Categoria",metodo:"Pagamento"};
let logFim=null;
function fmtCampo(k,v){
  if(v==null||v==="") return "vazio";
  if(k==="valor_centavos") return money(Number(v));
  if(k==="data"){ const [y,m,d]=String(v).split("-"); return d+"/"+m+"/"+y; }
  return String(v);
}
function nomeQuem(e){ if(!e) return "Alguém"; if(e===meuEmail()) return "Você"; return e.split("@")[0]; }
async function carregarLog(mais){
  const box=$("logList"), info=$("logInfo"), btn=$("logMais");
  if(!mais){ box.innerHTML=""; logFim=null; }
  info.textContent="Carregando…"; btn.hidden=true;
  if(!HAS_SYNC || !S.session){ info.textContent="Entre na sua conta para ver o histórico."; return; }
  try{
    let q="/rest/v1/historico?select=*&order=quando.desc&limit=50"; if(logFim) q+="&quando=lt."+encodeURIComponent(logFim);
    const rows=await (await api(q)).json();
    info.textContent = (!rows.length && !mais) ? "Nenhuma alteração registrada ainda. O histórico começa a partir de agora." : "";
    let diaAnt=box.dataset.dia||"";
    for(const h of rows){
      const dt=new Date(h.quando); const dia=dt.toLocaleDateString("pt-BR",{weekday:"short",day:"2-digit",month:"short",year:"numeric"});
      if(dia!==diaAnt){ const hd=document.createElement("h3"); hd.className="logday"; hd.textContent=dia; box.appendChild(hd); diaAnt=dia; }
      const it=document.createElement("div"); it.className="logitem";
      const d=h.depois||{}, a=h.antes||{};
      const top=document.createElement("div"); top.className="logtop";
      const hr=document.createElement("span"); hr.className="num faint"; hr.textContent=dt.toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"});
      const who=document.createElement("b"); who.textContent=nomeQuem(h.quem);
      const ac=document.createElement("span"); ac.className="tag "+({criou:"novo",excluiu:"inc"}[h.acao]||""); ac.textContent=h.acao;
      const oq=document.createElement("span"); oq.className="logwhat"; oq.textContent=(d.descricao||d.local||d.categoria||"sem descrição")+(d.valor_centavos!=null?" · "+money(Number(d.valor_centavos)):"");
      top.append(hr,who,ac,oq); it.appendChild(top);
      if(h.acao==="alterou"){
        const ul=document.createElement("ul"); ul.className="logdiff";
        Object.keys(NOMES_CAMPO).forEach(k=>{ if(JSON.stringify(a[k]??null)!==JSON.stringify(d[k]??null)){ const li=document.createElement("li"); li.textContent=NOMES_CAMPO[k]+": "+fmtCampo(k,a[k])+" → "+fmtCampo(k,d[k]); ul.appendChild(li); } });
        if(ul.children.length) it.appendChild(ul);
      }
      if(h.despesa_id && S.items.has(h.despesa_id) && h.acao!=="excluiu"){ it.classList.add("click"); it.tabIndex=0; it.onclick=()=>{ closeLog(); openSheet(h.despesa_id); }; }
      box.appendChild(it);
    }
    box.dataset.dia=diaAnt;
    if(rows.length===50){ logFim=rows[rows.length-1].quando; btn.hidden=false; }
  }catch(e){
    if(e && e.code==="http" && (e.status===404 || e.status===400)) info.textContent="O histórico ainda não foi ativado no banco. Rode o arquivo historico.sql no Supabase (o Claude mandou os passos).";
    else info.textContent="Sem internet. O histórico precisa de conexão.";
  }
}
function openLog(){ $("logSheet").hidden=false; $("logList").dataset.dia=""; carregarLog(false); }
function closeLog(){ $("logSheet").hidden=true; }
$("logBtn").onclick=openLog; $("logClose").onclick=closeLog; $("logMais").onclick=()=>carregarLog(true);
$("logSheet").addEventListener("click",e=>{ if(e.target.id==="logSheet") closeLog(); });
$("detClose").onclick=closeDetail; $("detSheet").addEventListener("click",e=>{ if(e.target.id==="detSheet") closeDetail(); });
document.addEventListener("keydown",e=>{ if(e.key==="Escape" && !$("detSheet").hidden) closeDetail(); });
$("fCat").onchange=()=>{ S.fCat=$("fCat").value; render(); };
$("fMet").onchange=()=>{ S.fMet=$("fMet").value; render(); };
$("fLimpar").onclick=()=>{ S.fCat=""; S.fMet=""; render(); };
document.addEventListener("keydown",e=>{ if(e.key==="Escape" && !$("logSheet").hidden) closeLog(); });

/* ============ Atualização do app ============ */
let swReg=null, recarregando=false;
async function versaoPublicada(){
  try{ const r=await fetch("version.json?t="+Date.now(),{cache:"no-store"}); if(!r.ok) return null; const j=await r.json(); return Number(j.v)||null; }catch(e){ return null; }
}
function podeRecarregarSozinho(){
  const vazio = !$("qvalor").value && !$("qdesc").value && !$("qlocal").value;
  return vazio && $("sheet").hidden && !S.lancando && document.activeElement===document.body;
}
function aplicarAtualizacao(){
  if(recarregando) return; recarregando=true;
  if(swReg && swReg.waiting) swReg.waiting.postMessage("pular-espera");
  location.reload();
}
function avisarAtualizacao(){
  if(podeRecarregarSozinho()){ aplicarAtualizacao(); return; }
  const b=$("updBanner"); b.innerHTML=""; b.hidden=false;
  b.append(document.createTextNode("Há uma versão nova do app. "));
  const bt=document.createElement("button"); bt.type="button"; bt.className="btn"; bt.style.height="34px"; bt.style.marginLeft="6px"; bt.textContent="Atualizar agora"; bt.onclick=aplicarAtualizacao; b.appendChild(bt);
}
async function verificarAtualizacao(manual){
  const info=$("updInfo");
  if(manual && info) info.textContent="Verificando…";
  try{ if(swReg) await swReg.update(); }catch(e){}
  const v=await versaoPublicada();
  if(v==null){ if(manual && info) info.textContent="Sem internet. Tente de novo com conexão."; return; }
  if(v>APP_VERSION){
    if(manual){ if(info) info.textContent="Atualizando para a versão "+v+"…"; await limparCopias(); aplicarAtualizacao(); }
    else avisarAtualizacao();
  } else if(manual && info) info.textContent="Você já está na versão mais nova ("+APP_VERSION+").";
}
async function limparCopias(){
  try{ const ks=await caches.keys(); await Promise.all(ks.map(k=>caches.delete(k))); }catch(e){}
}
if("serviceWorker" in navigator){
  navigator.serviceWorker.register("sw.js",{updateViaCache:"none"}).then(r => { swReg=r; verificarAtualizacao(false); }).catch(()=>{});
  let tinhaControle = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if(tinhaControle) avisarAtualizacao(); tinhaControle=true; });
}else{ verificarAtualizacao(false); }
let escondidoEm=0;
document.addEventListener("visibilitychange", () => {
  if(document.hidden){ escondidoEm=Date.now(); return; }
  verificarAtualizacao(false);
  // voltou depois de 30 min: conta como nova visita para as marcas de novidade
  if(escondidoEm && Date.now()-escondidoEm > 30*60*1000){ S.vistoAntes=store.get("vistoEm",null); S.idsAntes=new Set(S.items.keys()); render(); }
});
setInterval(() => { if(!document.hidden) verificarAtualizacao(false); }, 30*60*1000);
$("updBtn").onclick=()=>verificarAtualizacao(true);
$("appVer").textContent=String(APP_VERSION);
renderLists(); renderAccount(); render();
if(HAS_SYNC){
  if(S.session) sync();
  else silentLogin().then(ok => { if(ok){ renderAccount(); sync(); } else showLogin(""); });
}else{
  showBanner("Sincronização ainda não configurada: por enquanto os lançamentos ficam só neste aparelho.");
}
})();
