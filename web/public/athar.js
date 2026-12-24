// بصمة أثر — بطاقة X مولّدة لزوار ملتقى تمكين X 2027. صفحة مستقلة لا ترسل أي بيانات.
// ===== إعدادات قابلة للتعديل =====
const EVENT={title:'ملتقى تمكين X 2027',slogan:'نُمكّن نحو أثر مستدام',date:'17 – 21 يناير 2027م'};
const THEMES=[
 {t:'القيادة الاستراتيجية',c:'#a78bfa',d:'#4fa6ff',ideas:['سأمنح فريقي مساحة أكبر للقرار','سأكتب رؤية واضحة لفريقي','سأرشد قائدًا جديدًا هذا العام']},
 {t:'الابتكار والتمكين',c:'#4fa6ff',d:'#3fd6c1',ideas:['سأجرّب فكرة جديدة كل شهر','سأحوّل مشكلة يومية إلى حل','سأفتح بابًا لأفكار زملائي']},
 {t:'مستقبل التعلم وتنمية القدرات',c:'#3fd6c1',d:'#a78bfa',ideas:['سأتعلم مهارة وأعلّمها لغيري','سأخصص ساعة للتعلم كل أسبوع','سأوظّف الذكاء الاصطناعي في عملي']}];
// =================================
const $=i=>document.getElementById(i),cv=$('cv'),logo=$('logo'),g=cv.getContext('2d');
const PRIV=$('note').textContent;let theme=0,raf=0,timer=0;
const still=matchMedia('(prefers-reduced-motion: reduce)').matches;
function hash(s){let h=2166136261;for(const c of s){h^=c.codePointAt(0);h=Math.imul(h,16777619)}return h>>>0}
function rng(a){return()=>{a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
const letters=s=>[...s].filter(c=>/\p{L}/u.test(c)&&c!=='ـ');
function model(){
 const name=$('name').value.trim(),r=rng(hash(name+'|'+$('pledge').value.trim()+'|'+theme)),T=THEMES[theme];
 const spread=70+r()*110,twist=(r()-.5)*300,pinch=.12+r()*.4,lines=[];
 for(let arm=0;arm<2;arm++){const n=46+Math.floor(r()*34),sw=(r()-.5)*220;
  for(let i=0;i<n;i++){const u=i/(n-1)*2-1,j=(r()-.5)*26;
   lines.push({arm,a:u*spread+j,b:u*spread*pinch+twist*u*.35,e:-u*spread*(.6+r()*.7)+j,sw:sw*(1-Math.abs(u)),w:.8+r()*1.9,o:.16+r()*.42,c:r()<.72?(arm?T.d:T.c):'#ffffff'})}}
 // كل حرف من الاسم دائرة على أحد الخطوط، من أعلى إلى أسفل، في أبعد موضع متاح عن بقية الحروف
 const ls=letters(name||'تمكين'),R=Math.max(17,32-ls.length*.65),put=[],dots=ls.map((c,i)=>{let best=null;
  for(let k=0;k<40;k++){let p=.06+.88*Math.min(1,Math.max(0,(i+.5+(r()-.5)*.7)/ls.length));if(p>.4&&p<.6)p=p<.5?.4-r()*.08:.6+r()*.08;
   const l=Math.floor(r()*lines.length),q=bz(pts(lines[l],1080,285,500),p),d=Math.min(999,...put.map(o=>Math.hypot(o[0]-q[0],o[1]-q[1])));if(!best||d>best.d)best={d,l,p,q}}
  put.push(best.q);return{l:best.l,p:best.p,s:R,ch:c}});
 return{lines,dots,name,pledge:$('pledge').value.trim(),T}}
function pts(l,W,top,size){const x0=(W-size)/2,x1=x0+size,y1=top+size,cx=W/2,cy=top+size/2,k=.7071;
 const A=l.arm?[x1,top]:[x0,top],B=l.arm?[x0,y1]:[x1,y1],nx=l.arm?k:-k,ny=k,q=(P,o)=>[P[0]+nx*o,P[1]+ny*o];
 const m=q([cx,cy],l.b),tx=(B[0]-A[0])/size*k,ty=k,d=size*.2;
 return[q(A,l.a),[m[0]-tx*d+nx*l.sw*.4,m[1]-ty*d+ny*l.sw*.4],[m[0]+tx*d-nx*l.sw*.4,m[1]+ty*d-ny*l.sw*.4],q(B,l.e)]}
const bz=(p,t)=>[0,1].map(i=>{const u=1-t;return u*u*u*p[0][i]+3*u*u*t*p[1][i]+3*u*t*t*p[2][i]+t*t*t*p[3][i]});
function wrap(s,max){const out=[];let l='';for(const w of s.split(/\s+/)){const n=l?l+' '+w:w;if(g.measureText(n).width>max&&l){out.push(l);l=w}else l=n}if(l)out.push(l);return out}
function text(s,x,y,size,col,bold,al='right'){g.font=`${bold?700:400} ${size}px Plex,Tahoma,sans-serif`;g.fillStyle=col;g.textAlign=al;g.fillText(s,x,y)}
function draw(M,t){
 const W=cv.width,H=cv.height,P=84,story=H>1500;g.direction='rtl';g.textBaseline='alphabetic';
 g.globalCompositeOperation='source-over';g.globalAlpha=1;g.fillStyle='#050a1e';g.fillRect(0,0,W,H);
 const size=story?800:500,top=story?385:285;
 g.globalCompositeOperation='lighter';g.lineCap='round';
 M.lines.forEach((l,i)=>{const lt=Math.min(1,Math.max(0,t*1.6-(i%46)/46*.6));if(!lt)return;const p=pts(l,W,top,size),N=36;
  g.globalAlpha=l.o;g.strokeStyle=l.c;g.lineWidth=l.w;g.beginPath();g.moveTo(...p[0]);for(let k=1;k<=N*lt;k++)g.lineTo(...bz(p,k/N));g.stroke()});
 g.globalCompositeOperation='source-over';
 M.dots.forEach((d,i)=>{const dt=Math.min(1,Math.max(0,t*2-1-i/M.dots.length*.5)*3);if(!dt)return;const[x,y]=bz(pts(M.lines[d.l],W,top,size),d.p);
  g.globalAlpha=dt;g.fillStyle='#050a1e';g.beginPath();g.arc(x,y,d.s+5,0,7);g.fill();g.fillStyle='#fff';g.beginPath();g.arc(x,y,d.s,0,7);g.fill();g.font=`700 ${d.s*1.15}px Plex,Tahoma,sans-serif`;g.textAlign='center';g.fillStyle='#050a1e';const m=g.measureText(d.ch);g.fillText(d.ch,x+(m.actualBoundingBoxLeft-m.actualBoundingBoxRight)/2,y+(m.actualBoundingBoxAscent-m.actualBoundingBoxDescent)/2)});
 g.globalAlpha=1;
 const lw=story?310:250,lh=lw*logo.naturalHeight/(logo.naturalWidth||1),ly=story?130:62;if(logo.naturalWidth)g.drawImage(logo,W-P-lw,ly,lw,lh);
 text(EVENT.title,P,ly+(lh||90)/2+14,40,'#e9eeff',1,'left');
 let y=H-(story?230:84);text(EVENT.slogan,W-P,y,30,'#9aa7cf',0);text(EVENT.date,P,y,30,'#9aa7cf',0,'left');
 g.font='400 38px Plex,Tahoma,sans-serif';const pl=wrap(M.pledge||'الأثر الذي ألتزم به يظهر هنا',W-2*P).slice(0,3);
 y-=74;for(let i=pl.length-1;i>=0;i--){text(pl[i],W-P,y,38,M.pledge?'#e9eeff':'#9aa7cf',0);y-=56}
 y-=30;let fs=76;const nm=M.name||'اسمك هنا';do{g.font=`700 ${fs}px Plex,Tahoma,sans-serif`;fs-=4}while(g.measureText(nm).width>W-2*P&&fs>34);
 text(nm,W-P,y,fs+4,'#fff',1);y-=fs+34;text(M.T.t,W-P,y,30,M.T.c,1)}
function run(anim){cancelAnimationFrame(raf);const M=model();if(!anim||still)return draw(M,1);const s=performance.now();
 const step=n=>{const t=Math.min(1,(n-s)/1500);draw(M,1-Math.pow(1-t,2.2));if(t<1)raf=requestAnimationFrame(step)};raf=requestAnimationFrame(step)}
const later=()=>{clearTimeout(timer);$('note').textContent=PRIV;timer=setTimeout(()=>run(true),350);$('count').textContent=`(${$('pledge').value.length} من 90)`};
function ideas(){$('ideas').replaceChildren(...THEMES[theme].ideas.map(s=>{const b=document.createElement('button');b.type='button';b.textContent=s;b.onclick=()=>{$('pledge').value=s;later()};return b}));document.documentElement.style.setProperty('--c',THEMES[theme].c)}
THEMES.forEach((T,i)=>{const l=document.createElement('label'),r=document.createElement('input');l.style.setProperty('--k',T.c);r.type='radio';r.name='theme';r.checked=!i;r.onchange=()=>{theme=i;ideas();run(true)};l.append(r,T.t);$('themes').append(l)});
$('name').oninput=$('pledge').oninput=later;
function shape(h){cv.height=h;$('post').setAttribute('aria-pressed',h<1500);$('story').setAttribute('aria-pressed',h>1500);run(false)}
$('post').onclick=()=>shape(1350);$('story').onclick=()=>shape(1920);
const ready=()=>{if($('name').value.trim())return true;$('note').textContent='اكتب اسمك أولًا لتُرسم بصمتك.';$('name').focus();return false};
const blob=()=>{run(false);return new Promise(r=>cv.toBlob(r,'image/png'))};
$('save').onclick=async()=>{if(!ready())return;const u=URL.createObjectURL(await blob()),a=document.createElement('a');a.href=u;a.download='tamkeen-x-athar.png';a.click();setTimeout(()=>URL.revokeObjectURL(u),5000);$('note').textContent='جاهزة. انشرها وادعُ زميلًا ليرسم بصمته.'};
try{if(navigator.canShare&&navigator.canShare({files:[new File(['x'],'a.png',{type:'image/png'})]}))$('share').hidden=false}catch{}
$('share').onclick=async()=>{if(!ready())return;try{await navigator.share({files:[new File([await blob()],'tamkeen-x-athar.png',{type:'image/png'})],text:'بصمتي في '+EVENT.title})}catch(e){if(e.name!=='AbortError')$('note').textContent='تعذّرت المشاركة، حمّل البطاقة وانشرها بنفسك.'}};
ideas();$('count').textContent='(0 من 90)';
Promise.all([logo.decode(),document.fonts.load('400 30px Plex','تمكين X'),document.fonts.load('700 30px Plex','تمكين X')]).catch(()=>{}).then(()=>run(true));
