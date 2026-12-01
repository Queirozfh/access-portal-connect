const privacyShareBaseAct=act;
act=function(action,id,index){
  if(action==='bill-card'){openPersonBillCard(id);return}
  privacyShareBaseAct(action,id,index)
};
function currentPersonBill(person){
  const group=monthStats(selected()).groups[person];if(!group?.items?.length)return null;
  return{person,month:selected(),items:group.items,total:group.items.reduce((sum,item)=>sum+Number(item.amount||0),0)}
}
function createBillCardCanvas(bill){
  const canvas=document.createElement('canvas'),rowHeight=64,width=1000,header=280,footer=140;
  canvas.width=width;canvas.height=header+bill.items.length*rowHeight+footer;
  const ctx=canvas.getContext('2d'),gradient=ctx.createLinearGradient(0,0,width,canvas.height);gradient.addColorStop(0,'#242a38');gradient.addColorStop(1,'#171b26');ctx.fillStyle=gradient;ctx.fillRect(0,0,width,canvas.height);
  ctx.strokeStyle='#c39d60';ctx.lineWidth=4;ctx.strokeRect(28,28,width-56,canvas.height-56);
  ctx.fillStyle='#c39d60';ctx.font='700 24px Arial';ctx.fillText('MEU PATRIMONIO',64,78);
  ctx.fillStyle='#eef1f7';ctx.font='700 38px Arial';ctx.fillText('Resumo de despesas',64,140);
  ctx.fillStyle='#abb3c4';ctx.font='24px Arial';ctx.fillText(bill.person+' · '+longMonthLabel(bill.month),64,190);
  ctx.fillStyle='#c39d60';ctx.font='700 20px Arial';ctx.fillText('ITENS',64,245);
  bill.items.forEach((item,index)=>{const y=header+index*rowHeight;ctx.fillStyle='#eef1f7';ctx.font='22px Arial';ctx.fillText(String(item.name||'').slice(0,48),64,y);if(item.installments>1){ctx.fillStyle='#abb3c4';ctx.font='16px Arial';ctx.fillText('Parcela '+(item.part||1)+'/'+item.installments,64,y+24)}ctx.textAlign='right';ctx.fillStyle='#eef1f7';ctx.font='600 22px Arial';ctx.fillText(money(item.amount),width-64,y);ctx.textAlign='left';ctx.strokeStyle='#394152';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(64,y+36);ctx.lineTo(width-64,y+36);ctx.stroke()});
  const totalY=header+bill.items.length*rowHeight+70;ctx.fillStyle='#abb3c4';ctx.font='700 20px Arial';ctx.fillText('VALOR DA PARTE',64,totalY);ctx.textAlign='right';ctx.fillStyle='#c39d60';ctx.font='700 32px Arial';ctx.fillText(money(bill.total),width-64,totalY);ctx.textAlign='left';
  return canvas
}
async function openPersonBillCard(person){
  const bill=currentPersonBill(person);if(!bill)return;
  const group=monthStats(bill.month).groups[person],pix=db.settings.pix||'';
  let message=collectionMessage(person,monthLabel(bill.month),group,pix);if(!pix)message=message.replace('\nPix: \n','\n');
  const canvas=createBillCardCanvas(bill),dataUrl=canvas.toDataURL('image/png');
  showModal('Resumo visual · '+person,'<div class="bill-card-preview"><img alt="Resumo visual das despesas" src="'+dataUrl+'"><div class="bill-card-actions"><button type="button" class="btn secondary" id="saveBillCard">Salvar imagem</button><button type="button" class="btn primary" id="shareBillCard">Compartilhar imagem</button><button type="button" class="btn secondary" id="openBillWhatsApp">Abrir WhatsApp</button></div><small>Imagem somente com os itens e seus valores, sem QR Pix.</small></div>',()=>{});
  const save=()=>new Promise(resolve=>canvas.toBlob(blob=>{if(!blob){toast('Não foi possível salvar a imagem.');resolve();return}const link=document.createElement('a');link.href=URL.createObjectURL(blob);link.download='resumo-despesas-'+person.toLowerCase().replace(/[^a-z0-9]+/g,'-')+'-'+bill.month+'.png';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);resolve()},'image/png'));
  document.querySelector('#saveBillCard').onclick=save;
  document.querySelector('#shareBillCard').onclick=async()=>{const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));if(!blob)return;const file=new File([blob],'resumo-despesas.png',{type:'image/png'});if(navigator.canShare?.({files:[file]})){try{await navigator.share({files:[file],title:'Resumo de despesas · '+person,text:'Resumo de '+longMonthLabel(bill.month)})}catch(error){if(error.name!=='AbortError')toast('Compartilhamento cancelado. Você ainda pode salvar a imagem.')}}else{await save();toast('Imagem salva. Anexe-a à conversa no WhatsApp.')}}
  document.querySelector('#openBillWhatsApp').onclick=()=>{document.querySelector('#modal').close();if(!openWhatsAppChat(db.settings.peoplePhones?.[person],message)){toast('Cadastre o WhatsApp de '+person+' em Ajustes → Pessoas.');setPage('ajustes')}}
}
const collectionPageWithBillCard=collectionPage;
collectionPage=function(){return collectionPageWithBillCard().replace(/(<button class="btn secondary" data-action="whatsapp" data-id="([^"]+)"[^>]*>↗ WhatsApp<\/button>)/g,'$1<button type="button" class="btn secondary" data-action="bill-card" data-id="$2">Cartão visual</button>')};
