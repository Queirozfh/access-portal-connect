import { createAgendaStorage } from "./agenda-storage.js";

/** @param {HTMLElement} root @param {(open: boolean) => void} onAdminChange */
export function mountAgenda(root, onAdminChange) {
  const agendaStorage = createAgendaStorage();
  const controller = new AbortController();
  const { signal } = controller;
  const $ = selector => root.querySelector(selector);
  function esc(s){return String(s).replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})}
  function norm(s){return s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"")}
  var BRL=new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"});
  var hoje=new Date();hoje.setHours(0,0,0,0);
  function dia(n){var d=new Date(hoje);d.setDate(d.getDate()+n);return d}
  function addM(d,m){var x=new Date(d.getFullYear(),d.getMonth()+m,1),l=new Date(x.getFullYear(),x.getMonth()+1,0).getDate();x.setDate(Math.min(d.getDate(),l));return x}
  function fd(d){return d?("0"+d.getDate()).slice(-2)+"/"+("0"+(d.getMonth()+1)).slice(-2)+"/"+String(d.getFullYear()).slice(2):"ao êxito"}
  var IC={clock:'<circle cx="12" cy="12" r="8"/><path d="M12 8v4l2.5 2"/>',clip:'<path d="m21.4 11-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/>',coin:'<circle cx="12" cy="12" r="8"/><path d="M14.5 9.5c-.5-1-1.400-1.500-2.500-1.500-1.400 0-2.500.7-2.500 1.800 0 2.600 5 1.200 5 3.700 0 1.100-1.100 1.800-2.500 1.800-1.200 0-2.100-.5-2.600-1.500M12 6.500V8m0 8v1.500"/>',x:'<path d="M6 6l12 12M18 6 6 18"/>'};
  function ico(n,s){return '<svg width="'+(s||13)+'" height="'+(s||13)+'" viewBox="0 0 24 24">'+IC[n]+'</svg>'}

  var FASES=["Em análise","Aguardando prazo","Audiência","Em recurso","Concluído"];
  var AREAS={trabalho:["Trabalho","#6ea8ff"],previdenciario:["Previdenciário","#5fd0b0"],civel:["Cível","#b9a6ff"],criminal:["Criminal","#ff8fa3"]};
  var seq=0, P=[];
  function byId(i){return P.filter(function(p){return p.id==i})[0]}

  function gen(total,ent,n,st,tipo){
   if(tipo==="Êxito")return[{rot:"Êxito",venc:null,valor:total,pago:false}];
   if(tipo==="À vista")return[{rot:"À vista",venc:st,valor:total,pago:false}];
   var it=[],s=st;
   if(ent>0){it.push({rot:"Entrada",venc:s,valor:ent,pago:false});s=addM(s,1)}
   var rest=Math.round((total-ent)*100),base=Math.floor(rest/n);
   if(rest>0)for(var i=0;i<n;i++)it.push({rot:(i+1)+"/"+n,venc:addM(s,i),valor:(i===n-1?rest-base*(n-1):base)/100,pago:false});
   return it}
  var HON=[];
  function statusHon(pid){var cs=HON.filter(function(c){return c.pid===pid});if(!cs.length)return"";var all=true,late=false;
   cs.forEach(function(c){c.parcelas.forEach(function(x){if(!x.pago){all=false;if(x.venc&&x.venc<hoje)late=true}})});
   return late?'<span class="bd red">'+ico("coin")+'Em atraso</span>':all?'<span class="bd ok">'+ico("coin")+'Quitado</span>':'<span class="bd">'+ico("coin")+'A receber</span>'}

  var ST={v:"quadro",a:"todas",q:"",o:null},main=$("#main"),dr=$("#drawer");

  /* ---------- quadro ---------- */
  function pg(t,d,x){return'<div class="pg"><h2>'+t+"</h2><p>"+d+"</p></div>"+(x||"")}
  function sc(n,l,c){return'<div class="sc '+(c||"")+'"><b>'+n+"</b><span>"+l+"</span></div>"}
  function urg(l,d){return l.filter(function(p){return p.prazo&&Math.round((p.prazo.d-hoje)/864e5)<=d}).length}
  function prazos(){
   var l=P.filter(function(p){return p.prazo}).sort(function(a,b){return a.prazo.d-b.prazo.d});
   return pg("Prazos","Tudo o que vence, do mais próximo ao mais distante.",'<div class="scs">'+sc(urg(P,2),"Vencem em até 2 dias",urg(P,2)?"cream":"")+sc(urg(P,7),"Vencem em até 7 dias")+"</div>")+
   '<div class="plist">'+l.map(function(p){var n=Math.round((p.prazo.d-hoje)/864e5),a=AREAS[p.area];
    return'<button class="pz" data-id="'+p.id+'"><div class="dt"><b>'+("0"+p.prazo.d.getDate()).slice(-2)+"</b><span>"+p.prazo.d.toLocaleDateString("pt-BR",{month:"short"}).replace(".","")+'</span></div><div class="pzb"><h3>'+esc(p.prazo.t)+"</h3><p>"+esc(p.titulo)+" · "+esc(p.num)+'</p><span class="tag"><i style="background:'+a[1]+'"></i>'+a[0]+'</span></div><span class="bd '+(n<=2?"red":n<=7?"gold":"")+'">'+(n<0?"Vencido":n===0?"Hoje":n===1?"Amanhã":"Em "+n+" dias")+"</span></button>"}).join("")+(l.length?"":'<p class="vazio">Nenhum prazo cadastrado.</p>')+"</div>"}

  function kcard(p){
   var pz="";if(p.prazo){var n=Math.round((p.prazo.d-hoje)/864e5);pz='<span class="bd '+(n<=2?"red":n<=7?"gold":"")+'">'+ico("clock")+esc(p.prazo.t)+" · "+fd(p.prazo.d)+"</span>"}
   var a=AREAS[p.area];
   return'<article class="kcard" data-id="'+p.id+'"><span class="tag"><i style="background:'+a[1]+'"></i>'+a[0]+'</span><strong>'+esc(p.titulo)+'</strong><span class="num">'+esc(p.num)+'</span><span class="meta">'+pz+'<span class="bd">'+ico("clip")+p.anexos.length+"</span>"+statusHon(p.id)+'</span><div class="case-card-actions"><button class="btn ghost" type="button" data-case-action="open">Abrir caso</button><button class="btn ghost" type="button" data-case-action="edit">Editar</button><span class="case-drag" draggable="true" title="Arrastar para mudar de fase" aria-hidden="true">⠿</span></div></article>'}
  function quadro(){
   var q=norm(ST.q),l=P.filter(function(p){return(ST.a==="todas"||p.area===ST.a)&&(!q||norm(p.titulo+" "+p.num+" "+p.partes.map(function(x){return x.nome}).join(" ")).indexOf(q)>-1)});
   return pg("Casos","Cada processo na fase em que está, com o próximo prazo e a situação dos honorários.",'<div class="scs">'+sc(l.length,"Processos")+sc(urg(l,7),"Prazos em até 7 dias","cream")+"</div>")+'<div class="board">'+FASES.map(function(f){var it=l.filter(function(p){return p.fase===f});
    return'<section class="col" data-fase="'+f+'"><div class="col-h"><h2>'+f+"</h2><span>"+it.length+"</span></div>"+it.map(kcard).join("")+(it.length?"":'<p class="vazio">Arraste um processo para cá</p>')+"</section>"}).join("")+"</div>"}
  function chips(){
   var l=[["todas","Todos",P.length]].concat(Object.keys(AREAS).map(function(k){return[k,AREAS[k][0],P.filter(function(p){return p.area===k}).length]}));
   $("#chips").innerHTML=l.map(function(a){return'<button class="chip" data-a="'+a[0]+'" aria-pressed="'+(ST.a===a[0])+'">'+a[1]+" <b>"+a[2]+"</b></button>"}).join("")}

  /* ---------- honorários ---------- */
  function formHon(){
   if (!P.length) return '<p class="vazio">Cadastre um caso para lançar honorários.</p>';
   return'<form class="f" id="fh" data-t="Parcelado"><h3>Novo honorário</h3>'+
   '<label>Processo<select class="in" name="proc">'+P.map(function(p){return'<option value="'+p.id+'">'+esc(p.titulo)+"</option>"}).join("")+"</select></label>"+
   '<label>Forma de recebimento<select class="in" name="tipo"><option>Parcelado</option><option>À vista</option><option>Êxito</option></select></label>'+
   '<label>Valor total (R$)<input class="in" name="total" type="number" min="0" step="0.01" placeholder="0,00" required></label>'+
   '<label class="p">Entrada (R$)<input class="in" name="ent" type="number" min="0" step="0.01" placeholder="0,00"></label>'+
   '<label class="p">Nº de parcelas<input class="in" name="n" type="number" min="1" max="60" value="6"></label>'+
   '<label class="d">1º vencimento<input class="in" name="data" type="date"></label>'+
   '<button class="btn">Gerar parcelas</button></form>'}
  function contrato(c,ci){
   var p=byId(c.pid),pago=0,tot=0;c.parcelas.forEach(function(x){tot+=x.valor;if(x.pago)pago+=x.valor});
   return'<article class="pay"><div class="ph"><div><h3>'+esc(c.cliente)+'</h3><p class="num">'+esc(p?p.num:"")+" · "+c.tipo+'</p></div><div class="amt"><strong>'+BRL.format(c.total)+"</strong><span>"+(c.tipo==="Êxito"?"estimativa":BRL.format(pago)+" recebidos")+'</span></div></div><div class="prog"><i style="width:'+Math.round(pago/(tot||1)*100)+'%"></i></div><div class="inst">'+
   c.parcelas.map(function(x,i){var s=x.pago?"pago":(x.venc&&x.venc<hoje?"atraso":"");
    return'<button class="ib '+s+'" data-c="'+ci+'" data-i="'+i+'" aria-pressed="'+x.pago+'"><small>'+esc(x.rot)+(x.pago?" · pago":s?" · atrasada":"")+"</small><b>"+BRL.format(x.valor)+"</b><small>"+fd(x.venc)+"</small></button>"}).join("")+"</div></article>"}
  function fillHon(){
   var rec=0,abr=0,atr=0;HON.forEach(function(c){c.parcelas.forEach(function(x){if(x.pago)rec+=x.valor;else{abr+=x.valor;if(x.venc&&x.venc<hoje)atr+=x.valor}})});
   $("#hs").innerHTML=sc(BRL.format(abr),"A receber")+sc(BRL.format(rec),"Recebido","ok")+sc(BRL.format(atr),"Em atraso",atr?"cream":"");
   $("#pl").innerHTML=HON.map(contrato).join("")}

  /* ---------- painel do processo ---------- */
  function sec(t,h){return'<section class="ds"><h3>'+t+"</h3>"+h+"</section>"}
  const caseDialog = $("#case-dialog");
  const deleteCaseDialog = $("#delete-case-dialog");
  const caseForm = $("#case-form");
  const caseFields = caseForm.elements;
  caseFields.area.replaceChildren(...Object.entries(AREAS).map(([value, [label]]) => new Option(label, value)));
  caseFields.fase.replaceChildren(...FASES.map(label => new Option(label)));

  let editingCase = null;
  let deletingCaseId = null;
  let deletingCaseBusy = false;

  function confirmCaseDeletion(p) {
    if (!p || attachmentBusy || deletingCaseBusy) return;
    deletingCaseId = p.id;
    $("#delete-case-description").textContent = 'Você está prestes a excluir “' + p.titulo + '”.';
    $("#delete-case-error").textContent = "";
    deleteCaseDialog.showModal();
  }

  $("#cancel-delete-case").onclick = () => deleteCaseDialog.close();
  deleteCaseDialog.addEventListener("cancel", event => {
    if (deletingCaseBusy) event.preventDefault();
  });
  deleteCaseDialog.addEventListener("close", () => { deletingCaseId = null; });
  $("#confirm-delete-case").onclick = async () => {
    const p = byId(deletingCaseId);
    if (!p || deletingCaseBusy || attachmentBusy) return;
    deletingCaseBusy = true;
    $("#confirm-delete-case").disabled = true;
    $("#cancel-delete-case").disabled = true;
    const previousCases = P;
    const previousFees = HON;
    P = P.filter(item => item.id !== p.id);
    HON = HON.filter(item => item.pid !== p.id);
    try {
      if (await saveAgenda()) {
        deleteCaseDialog.close();
        ST.opener = ST.v === "quadro" ? $("#novo-caso") : root.querySelector('.tab[aria-selected="true"]');
        closeD();
        render();
      } else {
        throw new Error($("#storage-status").textContent || "Não foi possível excluir o caso.");
      }
    } catch (error) {
      P = previousCases;
      HON = previousFees;
      $("#delete-case-error").textContent = error.message || "Não foi possível excluir o caso.";
    } finally {
      deletingCaseBusy = false;
      $("#confirm-delete-case").disabled = false;
      $("#cancel-delete-case").disabled = false;
    }
  };

  function openCaseForm(p = null) {
    editingCase = p;
    $("#case-heading").textContent = p ? "Editar caso" : "Novo caso";
    caseForm.reset();
    for (const field of [caseFields.titulo, caseFields.prazo, caseFields.data]) field.setCustomValidity("");
    caseFields.titulo.value = p?.titulo ?? "";
    caseFields.numero.value = p?.num ?? "";
    caseFields.area.value = p?.area ?? Object.keys(AREAS)[0];
    caseFields.fase.value = p?.fase ?? FASES[0];
    caseFields.prazo.value = p?.prazo?.t ?? "";
    if (p?.prazo) {
      const date = p.prazo.d;
      caseFields.data.value = [
        String(date.getFullYear()).padStart(4, "0"),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0"),
      ].join("-");
    }
    caseDialog.showModal();
  }

  $("#novo-caso").onclick = () => openCaseForm();
  $("#cancel-case").onclick = () => caseDialog.close();
  caseForm.addEventListener("input", event => {
    event.target.setCustomValidity("");
    caseFields.prazo.setCustomValidity("");
    caseFields.data.setCustomValidity("");
  });
  caseForm.addEventListener("submit", event => {
    event.preventDefault();
    const title = caseFields.titulo.value.trim();
    const deadline = caseFields.prazo.value.trim();
    const date = caseFields.data.value;
    caseFields.titulo.setCustomValidity(title ? "" : "Informe o título do caso.");
    caseFields.prazo.setCustomValidity(date && !deadline ? "Informe a descrição do prazo." : "");
    caseFields.data.setCustomValidity(deadline && !date ? "Informe a data do prazo." : "");
    if (!caseForm.reportValidity()) return;

    const isNew = !editingCase;
    const p = editingCase ?? { id: ++seq, partes: [], anexos: [], campos: [] };
    Object.assign(p, {
      titulo: title,
      num: caseFields.numero.value.trim(),
      area: caseFields.area.value,
      fase: caseFields.fase.value,
      prazo: date ? { t: deadline, d: new Date(date + "T00:00:00") } : null,
    });
    if (isNew) P.push(p);
    void saveAgenda();
    caseDialog.close();
    if (isNew) {
      ST.a = "todas";
      ST.q = "";
      $("#q").value = "";
    }
    render();
    if (isNew) openD(p.id);
    else {
      drawer();
      dr.querySelector('[data-act="edit"]').focus();
    }
  });

  const storageStatus = $("#storage-status");
  let attachmentBusy = false;

  function storageMessage(message) {
    storageStatus.textContent = message;
    const drawerStatus = $(".drawer-storage-status");
    if (drawerStatus) drawerStatus.textContent = message;
  }

  function saveAgenda() {
    return agendaStorage.save({ cases: P, fees: HON, sequence: seq })
      .then(() => {
        storageMessage("");
        return true;
      })
      .catch(error => {
        storageMessage(error.message || "Não foi possível salvar a agenda.");
        return false;
      });
  }

  function attachmentList(p) {
    return '<ul class="li">' + p.anexos.map((attachment, index) => {
      const example = typeof attachment === "string";
      const name = esc(example ? attachment : attachment.name);
      return "<li>" + ico("clip",15) + "<span>" + name +
        (example ? " (exemplo)" : "") + "</span>" +
        (example ? "" : '<button class="btn ghost" data-act="download" data-i="' + index + '">Baixar</button>') +
        '<button class="rm" data-act="rm-anexo" data-i="' + index + '" aria-label="Remover anexo">×</button></li>';
    }).join("") + '</ul><p class="num">Até ' + agendaStorage.maxFileMegabytes + ' MB por arquivo.</p>' +
      '<label class="btn ghost up">Anexar arquivos<input type="file" name="anexo" multiple></label>';
  }

  function drawer(){
   var p=byId(ST.o);if(!p)return;var a=AREAS[p.area],cs=HON.filter(function(c){return c.pid===p.id});
   var hon=cs.length?cs.map(function(c){var k=c.parcelas.filter(function(x){return x.pago}).length;return'<ul class="li"><li><span class="pap">'+c.tipo+"</span><span>"+BRL.format(c.total)+" · "+k+"/"+c.parcelas.length+" pagas</span></li></ul>"}).join(""):'<p class="num">Nenhum honorário vinculado.</p>';
   dr.innerHTML='<div class="dh"><div><span class="tag"><i style="background:'+a[1]+'"></i>'+a[0]+"</span><h2>"+esc(p.titulo)+'</h2><p class="num">'+esc(p.num)+'</p></div><button class="x" data-act="close" aria-label="Fechar">'+ico("x",16)+"</button></div>"+
   '<div class="case-actions"><button class="btn ghost" data-act="edit">Editar caso</button><button class="btn ghost" data-act="delete">Excluir caso</button></div>'+
   sec("Andamento",'<select class="in" name="fase" aria-label="Fase">'+FASES.map(function(f){return"<option"+(f===p.fase?" selected":"")+">"+f+"</option>"}).join("")+"</select>"+(p.prazo?'<p class="num">Próximo prazo: '+esc(p.prazo.t)+" · "+fd(p.prazo.d)+"</p>":""))+
   sec("Partes",'<ul class="li">'+p.partes.map(function(x,i){return'<li><span class="pap">'+esc(x.papel)+"</span><span>"+esc(x.nome)+'</span><button class="rm" data-act="rm-parte" data-i="'+i+'" aria-label="Remover">×</button></li>'}).join("")+'</ul><form class="fr" data-f="parte"><select class="in" name="papel"><option>Cliente</option><option>Parte contrária</option><option>Advogado(a) adverso(a)</option><option>Testemunha</option><option>Perito(a)</option><option>Outro</option></select><input class="in" name="nome" placeholder="Nome" required><button class="btn ghost">Adicionar</button></form>')+
   sec("Anexos",'<p class="storage-status drawer-storage-status" role="status">'+esc(storageStatus.textContent)+"</p>"+attachmentList(p))+
   sec("Informações adicionais",'<ul class="li">'+p.campos.map(function(x,i){return'<li><span class="pap">'+esc(x.k)+"</span><span>"+esc(x.v)+'</span><button class="rm" data-act="rm-campo" data-i="'+i+'" aria-label="Remover">×</button></li>'}).join("")+'</ul><form class="fr" data-f="campo"><input class="in" name="k" placeholder="Campo (ex.: Juiz)" required><input class="in" name="v" placeholder="Valor" required><button class="btn ghost">Adicionar</button></form>')+
   sec("Honorários",hon+'<button class="btn ghost" data-act="hon">Abrir em Honorários</button>')}
  function openD(id, opener = document.activeElement) {
    const p = byId(id);
    if (!p) return false;
    ST.opener = opener;
    ST.o = p.id;
    drawer();
    dr.hidden = false;
    $("#scrim").hidden = false;
    dr.classList.add("open");
    $("#scrim").classList.add("open");
    dr.inert = false;
    dr.setAttribute("aria-hidden", "false");
    dr.querySelector(".x").focus();
    return true;
  }
  function closeD(){if(ST.o===null||attachmentBusy)return;dr.classList.remove("open");$("#scrim").classList.remove("open");dr.inert=true;dr.setAttribute("aria-hidden","true");ST.o=null;if(ST.opener?.isConnected)ST.opener.focus();else $("#novo-caso").focus();ST.opener=null}

  /* ---------- render e eventos ---------- */
  function render(){
   root.querySelectorAll(".tab").forEach(function(t){t.setAttribute("aria-selected",t.dataset.v===ST.v)});
   $("#bar").hidden=ST.v!=="quadro";chips();$("#nb").textContent=urg(P,2)||"";
   if(ST.v==="quadro")main.innerHTML=quadro();
   else if(ST.v==="prazos")main.innerHTML=prazos();
   else{main.innerHTML=pg("Honorários","Valores a receber, parcelamentos e pagamentos de cada processo.")+'<div class="scs" id="hs"></div><div class="hgrid"><div class="plist" id="pl"></div>'+formHon()+"</div>";fillHon()}}
  $(".tabs").onclick=function(e){var b=e.target.closest(".tab");if(b){ST.v=b.dataset.v;render()}};
  $("#chips").onclick=function(e){var b=e.target.closest(".chip");if(b){ST.a=b.dataset.a;render()}};
  $("#q").oninput=function(e){ST.q=e.target.value;render()};
  main.addEventListener("click",function(e){
   const card = e.target.closest(".kcard,.pz");
   if (card) {
     const action = e.target.closest("[data-case-action]");
     if (openD(card.dataset.id, action || card) && action?.dataset.caseAction === "edit") {
       openCaseForm(byId(ST.o));
     }
     return;
   }
   var b=e.target.closest(".ib");if(b){var x=HON[b.dataset.c].parcelas[b.dataset.i];x.pago=!x.pago;void saveAgenda();fillHon()}});
  main.addEventListener("change",function(e){if(e.target.name==="tipo")e.target.form.dataset.t=e.target.value});
  main.addEventListener("submit",function(e){
   e.preventDefault();var f=e.target.elements,p=byId(f.proc.value),tipo=f.tipo.value,total=parseFloat(f.total.value)||0;if(!total)return;
   var ent=Math.min(parseFloat(f.ent.value)||0,total),n=Math.max(1,parseInt(f.n.value)||1),st=f.data.value?new Date(f.data.value+"T00:00:00"):dia(30);
   HON.unshift({pid:p.id,cliente:p.partes[0]?.nome||p.titulo,tipo:tipo,total:total,parcelas:gen(total,ent,n,st,tipo)});e.target.reset();e.target.dataset.t="Parcelado";void saveAgenda();fillHon()});
  main.addEventListener("dragstart", event => {
    const handle = event.target.closest(".case-drag");
    if (!handle) return;
    event.dataTransfer.setData("text/plain", handle.closest(".kcard").dataset.id);
  });
  main.addEventListener("dragover",function(e){var c=e.target.closest(".col");if(c){e.preventDefault();c.classList.add("over")}});
  main.addEventListener("dragleave",function(e){var c=e.target.closest(".col");if(c&&!c.contains(e.relatedTarget))c.classList.remove("over")});
  main.addEventListener("drop",function(e){var c=e.target.closest(".col");if(!c)return;e.preventDefault();var p=byId(e.dataTransfer.getData("text/plain"));if(p){p.fase=c.dataset.fase;void saveAgenda();render()}});
  dr.addEventListener("click",function(e){
   var b=e.target.closest("[data-act]");if(!b)return;var p=byId(ST.o),a=b.dataset.act,i=+b.dataset.i;
   if(a==="edit"){openCaseForm(p);return}
   if(a==="delete"){confirmCaseDeletion(p);return}
   if(a==="close"){closeD();return}
   if(a==="hon"){closeD();ST.v="honorarios";render();return}
   if(a==="download"){agendaStorage.download(p.anexos[i]);return}
   if(a==="rm-anexo"&&attachmentBusy)return;
   if(a==="rm-parte")p.partes.splice(i,1);if(a==="rm-anexo")p.anexos.splice(i,1);if(a==="rm-campo")p.campos.splice(i,1);
   void saveAgenda();
   drawer();render()});
  dr.addEventListener("change", async function(e) {
    const p = byId(ST.o);
    const input = e.target;
    if (input.name === "fase") {
      p.fase = input.value;
      void saveAgenda();
      drawer();
      render();
      return;
    }
    if (input.name !== "anexo" || attachmentBusy || !input.files.length) return;
    attachmentBusy = true;
    const surfaces = [dr, main, $("#bar"), $(".tabs")];
    surfaces.forEach(surface => { surface.inert = true; });
    storageMessage("Salvando anexos…");
    try {
      const attachments = await Promise.all(Array.from(input.files, agendaStorage.encode));
      p.anexos.push(...attachments);
      if (!await saveAgenda()) {
        p.anexos = p.anexos.filter(attachment => !attachments.includes(attachment));
      }
    } catch (error) {
      storageMessage(error.message);
    } finally {
      attachmentBusy = false;
      surfaces.forEach(surface => { surface.inert = false; });
      drawer();
      render();
    }
  });
  dr.addEventListener("submit",function(e){e.preventDefault();var p=byId(ST.o),f=e.target.elements;
   if(e.target.dataset.f==="parte")p.partes.push({papel:f.papel.value,nome:f.nome.value});
   else p.campos.push({k:f.k.value,v:f.v.value});
   void saveAgenda();
   drawer();render()});
  $("#scrim").onclick=closeD;
  root.addEventListener("keydown",function(e){if(e.key==="Escape"&&!caseDialog.open)closeD()}, { signal });
  const loginPanel = $("#agenda-login");
  const loginForm = $("#agenda-login-form");
  const authNotice = $("#auth-notice");
  const profile = $("#agenda-profile");
  const tabs = $(".tabs");
  let activeUserId;
  let accessToken;
  let sessionCheck;
  let signingOut = false;
  let sessionUnavailable = false;
  const adminButton = $("#agenda-admin");
  adminButton.onclick = () => { if (!adminButton.hidden) onAdminChange(true); };

  async function accessRequest(token) {
    const response = await fetch("/api/public/agenda-access", {
      credentials: "same-origin",
      cache: "no-store",
      signal,
      headers: { Authorization: "Bearer " + token },
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result) {
      const error = new Error(result?.error || "Não foi possível conferir o acesso à Agenda Jurídica.");
      error.status = response.status;
      throw error;
    }
    return result;
  }

  async function authRequest(path, body, headers = {}) {
    const response = await fetch("/api/public/" + path, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      signal,
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const error = new Error(data?.error || "Não foi possível acessar sua conta. Tente novamente.");
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function showLogin(message = "") {
    profile.hidden = true;
    tabs.hidden = true;
    authNotice.textContent = message;
    $("#agenda-switch").hidden = true;
    loginPanel.hidden = false;
  }

  function verifySession() {
    if (signingOut || signal.aborted) return Promise.resolve();
    sessionCheck ??= (async () => {
      try {
        const session = await authRequest("session", { include_profile: true });
        if (signingOut || signal.aborted) return;
        if (typeof session?.userId !== "string" || !session.userId) throw new Error("A conta não pôde ser identificada.");
        if (activeUserId && activeUserId !== session.userId) {
          window.location.reload();
          return;
        }
        accessToken = session.access_token;
        const permission = await accessRequest(accessToken);
        if (signingOut || signal.aborted) return;
        if (permission.userId !== session.userId || !permission.allowed) {
          const error = new Error("Seu acesso à Agenda Jurídica depende de liberação do administrador.");
          error.status = 403;
          throw error;
        }
        adminButton.hidden = !permission.isAdmin;
        if (!permission.isAdmin) onAdminChange(false);
        if (!activeUserId) {
          const state = await agendaStorage.open(session.userId);
          if (signal.aborted) { agendaStorage.close(); return; }
          if (state) {
            P = state.cases;
            HON = state.fees;
            seq = state.sequence;
          }
          activeUserId = session.userId;
          storageMessage("");
          render();
        }
        if (sessionUnavailable) { window.location.reload(); return; }
        profile.hidden = false;
        tabs.hidden = false;
        tabs.inert = attachmentBusy;
        loginPanel.hidden = true;
        $("#agenda-switch").hidden = true;
        authNotice.textContent = "";
      } catch (error) {
        if (signingOut || signal.aborted) return;
        onAdminChange(false);
        sessionUnavailable = Boolean(activeUserId);
        if (caseDialog.open) caseDialog.close();
        if (deleteCaseDialog.open && !deletingCaseBusy) deleteCaseDialog.close();
        profile.hidden = true;
        tabs.hidden = true;
        dr.hidden = true;
        $("#scrim").hidden = true;
        if (activeUserId && [401, 403].includes(error.status)) {
          window.location.reload();
          return;
        }
        if (!activeUserId) {
          showLogin(error.status === 401 ? "" : error.message);
          if (accessToken && error.status === 403) {
            loginPanel.hidden = true;
            $("#agenda-switch").hidden = false;
          }
        } else {
          authNotice.textContent = "Não foi possível confirmar a sessão. Recarregue a página para tentar novamente.";
        }
      }
    })().finally(() => { sessionCheck = undefined; });
    return sessionCheck;
  }

  loginForm.addEventListener("submit", async event => {
    event.preventDefault();
    const fields = new FormData(loginForm);
    const button = loginForm.querySelector("button");
    button.disabled = true;
    try {
      await authRequest("register", { action: "login", email: fields.get("email"), password: fields.get("password") });
      loginForm.reset();
      await verifySession();
    } catch (error) {
      showLogin(error.message);
    } finally {
      button.disabled = false;
    }
  });

  async function logoutAgenda() {
    signingOut = true;
    await sessionCheck;
    try {
      await authRequest("logout", {}, { Authorization: "Bearer " + accessToken });
      window.location.reload();
    } catch (error) {
      signingOut = false;
      if (profile.hidden) authNotice.textContent = error.message;
      else storageMessage(error.message);
    }
  }
  $("#agenda-logout").onclick = logoutAgenda;
  $("#agenda-switch button").onclick = logoutAgenda;
  window.addEventListener("focus", () => { if (activeUserId) void verifySession(); }, { signal });
  window.addEventListener("pageshow", event => { if (event.persisted) window.location.reload(); }, { signal });
  const sessionTimer = setInterval(() => {
    if (activeUserId && !document.hidden) void verifySession();
  }, 60_000);
  void verifySession();
  return () => {
    controller.abort();
    clearInterval(sessionTimer);
    agendaStorage.close();
  };
}
