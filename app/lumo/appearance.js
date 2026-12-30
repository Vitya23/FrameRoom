/* FrameRoom / FR. Все координаты заданы в системе исходного SVG 100 × 100.
   draw(ctx, номер с нуля, время в мс, центр X, центр Y, размер монтажной области).
   Анимация детерминирована. При повторе контура и цвета совпадают покадрово. */
const drawLaunch3=()=>{
if(typeof Path2D!=='function'||!document.createElementNS)return null
const designs=[
 {name:'Контакт',lead:650,hold:130,out:320,desc:'Буквы встречаются на диагональном срезе. Короткая искра отмечает момент соединения.'},
 {name:'Голос',lead:905,hold:120,out:315,desc:'Две половины звуковой волны подхватывают друг друга. Из столбиков складываются буквы FR.'},
 {name:'Росчерк',lead:920,hold:135,out:315,desc:'Две световые линии рисуют контуры. За ними мягко проступает цвет.'},
 {name:'Орбита',lead:1010,hold:115,out:335,desc:'Два светящихся следа обходят знак по наклонной орбите и возвращаются в свои буквы.'},
 {name:'Грани',lead:870,hold:130,out:310,desc:'Объёмная монограмма поворачивается к зрителю. Свет проходит по граням и открывает исходный знак.'},
 {name:'Аркада',lead:955,hold:135,out:300,desc:'Пиксельная улыбка подмигивает. Её цветные блоки разлетаются и собираются в логотип.'}
]
designs.forEach((d,i)=>{d.id=i;d.ms=d.lead+d.hold+d.out;d.no=String(i+1).padStart(2,'0')})
const paths=["M4 90V24C4 16.268 10.268 10 18 10H48L38 29H23V43H34V61H23V79L4 90Z","M57 10H66C83.673 10 95 20.9 95 37C95 49 89.5 57.6 79.6 62L97 89H75L60 63V79L42 90V43H64C70.7 43 74 40.2 74 36C74 31.5 70.5 29 64 29H47L57 10Z"], colors=['#D4FF52','#9D91FF'], lights=['#F4FFC0','#DFD7FF'], bg='#161623'
const forms=paths.map(d=>new Path2D(d)), tau=2*Math.PI
const {min,max,sin,cos,abs,pow,PI,sqrt,floor}=Math
const clamp=x=>min(1,max(0,x)), lerp=(a,b,t)=>a+(b-a)*t
const part=(x,a,b)=>clamp((x-a)/(b-a)),poly=u=>u*u*(3-2*u)
const S=(x,a=0,b=1)=>poly(part(x,a,b)),O=(x,a=0,b=1)=>1-(1-part(x,a,b))**3
const ease=x=>x<=0?0:x>=1?1:x<.5?4*x*x*x:1-4*(1-x)**3
const wave=x=>sin(PI*clamp(x)),frac=x=>x-floor(x),rnd=n=>frac(sin(n*392.653+31)*1552.3871)

function color(t,c,a=1){let n=parseInt(c.slice(1),16);return 'rgba('+[n>>16,n>>8&255,n&255,clamp(t*a)].join(',')+')'}
function fade(c,opacity,fn){if(opacity<=0)return;c.save();c.globalAlpha*=clamp(opacity);fn();c.restore()}
function dot(c,x,y,r,fill){if(r<=0)return;c.beginPath();c.arc(x,y,r,0,tau);c.fillStyle=fill;c.fill()}
function glow(c,x,y,r,col,alpha){
 if(alpha<.001||r<.1)return
 let g=c.createRadialGradient(x,y,0,x,y,r)
 g.addColorStop(0,color(alpha,col));g.addColorStop(.22,color(alpha*.61,col));g.addColorStop(.58,color(alpha*.14,col));g.addColorStop(1,color(0,col))
 c.fillStyle=g;c.fillRect(x-r,y-r,r*2,r*2)
}
function spark(c,x,y,r,w,angle,col){
 if(r<.1)return;c.save();c.translate(x,y);c.rotate(angle);c.beginPath();c.moveTo(0,-r);c.quadraticCurveTo(w*.055,-r*.08,w,0);c.quadraticCurveTo(w*.055,r*.08,0,r);c.quadraticCurveTo(-w*.055,r*.08,-w,0);c.quadraticCurveTo(-w*.055,-r*.08,0,-r);c.fillStyle=col;c.fill();c.restore()
}
function face(c,i,col=colors[i]){c.fillStyle=col;c.fill(forms[i])}
function logo(c){face(c,0);face(c,1)}
function shine(c,u,power=1){
 if(u<=0||u>=1)return
 let x=lerp(-27,128,u),g=c.createLinearGradient(x-21,40,x+21,60)
 for(let [t,a] of [[0,0],[.4,.09],[.55,.58],[.61,.36],[1,0]])g.addColorStop(t,color(power*a,'#ffffff'))
 face(c,0,g);face(c,1,g)
}
function contact(c,t){
 let h=.435,impact=part(t,h,1),bounce=sin(impact*PI*2.3)*(1-impact)**2
 function shift(k){
  if(k>=h)return 0
  let p=clamp(k/h)
  return 67*(1-p**1.6)*(1-.36*p)
 }
 let o=shift(t)
 glow(c,50,50,105,'#9881ff',.12*wave(t))
 for(let i=0;i<2;i++){
  let dir=i?1:-1
  for(let j=3;j>=0;j--){
   let k=t-j*.037,d=shift(k)
   let opacity=S(k,-.02,.19)*(j?(1-S(t,h-.025,h+.15))*(.26-.061*j):1)
   fade(c,opacity,()=>{
    c.translate(50+dir*(d-2.65*bounce),50-dir*(d*.39+.9*bounce))
    c.rotate(dir*d*.00155)
    let a=1-.0024*d
    c.scale(a*(1-.035*bounce),a*(1+.038*bounce));c.translate(-50,-50)
    face(c,i)
   })
  }
 }
 let p=part(t,h-.025,.885),z=wave(p)**.65
 if(z>0){
  for(let j=0;j<7;j++){
   let a=[-1.09,-.47,.07,1.94,2.7,3.7,-1.92][j],r=22+O(p)*[53,29,27,45,25,37,26][j]
   let x=46.8+r*cos(a),y=28+r*sin(a)
   spark(c,x,y,(j%3===0?11:4)*(1-p),1.15*z,a-PI/2,colors[j%2])
  }
  let k=1-S(t,h,.77)
  glow(c,47,20,28,'#D8E4FF',.45*k)
  spark(c,47,20,31*z*k,7*z,.49,'#ffffff')
 }
 shine(c,part(t,.405,.99),.44)
}
function voice(c,t){
 let beat=wave(part(t,0,.94))
 for(let i=0;i<2;i++)glow(c,16+67*i,50,70,colors[i],.112*beat)
 for(let n=0;n<12;n++){
  let i=n>4?1:0,dist=abs(n-5.5)
  let a=S(t,.005+dist*.024,.175+dist*.024),u=S(t,.428+.006*n,.805+.006*n)
  let px=(n-5.5)*11.9
  let k=(i?(n-5):n),cols=i?7:5,lo=i?42:4,hi=i?97:48,unit=(hi-lo)/cols
  let x=lerp(50+px,lo+(k+.5)*unit,u),w=lerp(7.7,unit+1,u),pulse=sin(14*t-.86*n)
  let envelope=Math.max(0,1-(dist/6.05)**1.55)
  let h=a*lerp(3.85+envelope*(10+(pulse*.5+.5)*24+3.5*cos(t*25+.98*n)),41,u)
  let y=50+sin(t*15+n*.58)*1.65*(1-u)
  let mask=S(t,.48+.009*n,.77+.009*n)
  let rect=new Path2D()
  rect.roundRect(x-w*.5,y-h,w,2*h,min(w*.5,h)*(1-u))
  fade(c,a,()=>{
    c.fillStyle=colors[i]
    fade(c,1-mask,()=>c.fill(rect))
    if(mask>0){c.save();c.clip(forms[i]);c.fill(rect);c.restore()}
  })
 }
 for(let j=0;j<2;j++)for(let n=0;n<3;n++){
  let k=part(t,.17+.035*n,.5+.035*n)
  dot(c,50+(j?1:-1)*(80+8*n),50+sin(6*k)*3,2.35*wave(k),colors[j])
 }
 fade(c,S(t,.787,.88),()=>logo(c))
 shine(c,part(t,.63,.995),.43)
}
/* Точки вдоль векторных контуров нужны световому перу и экструзии. */
function outline(d){
 let svg=document.createElementNS('http://www.w3.org/2000/svg','path')
 svg.setAttribute('d',d)
 let len=svg.getTotalLength(),sample=x=>{let p=svg.getPointAtLength(x*len);return [p.x,p.y]}
 return {len,sample}
}
const curves=paths.map(outline)
function trace(c,t){
 let open=S(t,.015,.22),k=1-S(t,.705,.99)
 for(let i=0;i<2;i++){
  const {sample,len}=curves[i],p=part(t,.028*i,.79+.032*i)
  let u=.5-.5*cos(p**.83*PI)
  let [x,y]=sample(u)
  fade(c,open*k,()=>{
   c.lineJoin='round';c.lineCap='round'
   c.strokeStyle=color(.25,colors[i]);c.lineWidth=.74;c.stroke(forms[i])
   c.save();c.setLineDash([u*len,len+3])
   for(let [w,a] of [[12,.06],[6.5,.095],[2.3,1]]){
    c.lineWidth=w;c.strokeStyle=color(a,colors[i]);c.stroke(forms[i])
   }
   c.restore()
   if(p<1){
    c.save();let l=min(.18,u)*len
    c.setLineDash([l,len+5]);c.lineDashOffset=-(u*len-l)
    c.strokeStyle=lights[i];c.lineWidth=1.34;c.stroke(forms[i]);c.restore()
   }
   glow(c,x,y,16,colors[i],.68)
   spark(c,x,y,8,4,.22+t*PI,'#FFFFFF');dot(c,x,y,1.75,'#ffffff')
  })
  let f=S(t,.365+.05*i,.936+.018*i)
  if(f>0){
   let e=lerp(113,-18,f),g=c.createLinearGradient(10,e-20,10,e+22)
   g.addColorStop(0,color(.03,colors[i]));g.addColorStop(.46,color(.64,colors[i]));g.addColorStop(.58,lights[i]);g.addColorStop(.97,colors[i])
   face(c,i,g)
  }
  fade(c,S(t,.78,.986),()=>face(c,i))
 }
}


function orbit(c,t){
 const p=part(t,0,.93),angle=-.36*PI+PI*(1.73*p+.8*p*p)
 const radius=85-22*S(p,.1,.6)-29*S(p,.72,.98)
 const tilt=-.42+.48*sin(t*tau-2.2)*.54, a=cos(tilt),b=sin(tilt)
 const size=.25+.75*O(t,.2,.8)+.078*wave(part(t,.43,.9))
 const power=S(t,0,.18)*(1-S(t,.72,.94))
 glow(c,52,50,108,'#8074ff',.28*power)
 function unit(ang,i,f=1){
   let an=ang+PI*i
   let x=cos(an)*radius*f,y=sin(an)*radius*(.39+.13*cos(PI*p))*f
   return [50+x*a-y*b,50+x*b+y*a,sin(an)]
 }
 function arc(i,front){
  if(power<=0)return
  let len=(.2+.95*S(p,0,.34)-.66*S(p,.7,1))*PI,steps=68
  for(let j=steps;j>0;j--){
    let q=j/steps,q2=(j-1)/steps,a=unit(angle-q*len,i,1+q*.1),b=unit(angle-q2*len,i,1+q2*.1)
    if((a[2]>=0)!==front)continue
    let d=.8+.2*a[2]
    c.beginPath();c.moveTo(a[0],a[1]);c.lineTo(b[0],b[1]);c.lineCap='round'
    c.lineWidth=(.45+5.7*(1-q)**2)*d*power
    c.strokeStyle=color(min(1,(1-q)*2.62)*power,colors[i]);c.stroke()
    if(j%6===0)glow(c,a[0],a[1],14,colors[i],(1-q)*power*.15)
  }
  let [x,y,z]=unit(angle,i)
  if((z>=0)===front){
   let d=power*(1+z*.19)
   glow(c,x,y,22,colors[i],.57*d);dot(c,x,y,6.25*d,colors[i]);dot(c,x-.6,y-1,3.15*d,lights[i])
  }
 }
 for(let j=0;j<16;j++){
  let i=j%2,v=part(t,.06+rnd(j)*.24,.56+.31*rnd(46+j)),u=wave(v)
  let [x,y]=unit(j*2.4+v,i,.77+.54*rnd(j*3+3))
  dot(c,x,y,u*(.42+rnd(j+4)*.84),colors[i])
 }
 arc(0,false);arc(1,false)
 fade(c,S(t,.19,.55),()=>{
   c.translate(50,50);c.rotate(-.35*(1-O(t,.2,.7)));c.scale(size,size);c.translate(-50,-50)
   logo(c);shine(c,part(t,.56,.935),.74)
 })
 arc(0,true);arc(1,true)
}
function contourMesh(d){
 /* Сохраняем все углы, аппроксимируем только кубические участки. */
 let parts=d.match(/[MVHLCZ]|-?(?:\d*\.)?\d+/g),i=0,pts=[],x=0,y=0
 const next=()=>+parts[i++]
 while(i<parts.length){
  let cmd=parts[i++]
  if(cmd==='M'||cmd==='L'){x=next();y=next()}
  else if(cmd==='V')y=next()
  else if(cmd==='H')x=next()
  else if(cmd==='C'){
   let a=next(),b=next(),cc=next(),dd=next(),e=next(),f=next()
   const B=(x,a,b,c,t)=>x*(1-t)**3+3*a*(1-t)**2*t+3*b*(1-t)*t*t+c*t**3
   for(let k=1;k<19;k++)pts.push([B(x,a,cc,e,k/19),B(y,b,dd,f,k/19)])
   x=e;y=f
  }else if(cmd==='Z')break
  else throw new Error('Формат SVG')
  pts.push([x,y])
 }
 return pts
}
const meshes=paths.map(contourMesh)
function facets(c,t){
 let k=part(t,0,.95),rot=1-S(k,-.12,.76)
 let yaw=1.68*rot-.25*wave(part(t,.43,.91))
 let pitch=-.46*(1-S(k,.10,.90))+.095*wave(part(k,.50,.95)),roll=.30*(1-S(k,0,.82))
 let A=cos(yaw),B=sin(yaw),C=cos(pitch),D=sin(pitch),E=cos(roll),F=sin(roll)
 let scale=.82+.18*O(k,.04,.64)+.07*wave(part(k,.21,.94))
 let depth=14*(1-S(t,.49,.9))
 function point(pair,z){
  let x=pair[0]-50,y=pair[1]-50
  let r=x*A+z*B,zz=z*A-x*B,u=y*C-zz*D,v=zz*C+y*D
  let f=scale*300/(300-v)
  return [50+(r*E-u*F)*f+B*7,50+(r*F+u*E)*f,v]
 }
 function poly(pts,fill,edge){
  c.beginPath();c.moveTo(pts[0][0],pts[0][1])
  for(let j=1;j<pts.length;j++)c.lineTo(pts[j][0],pts[j][1])
  c.closePath();c.fillStyle=fill;c.fill()
  if(edge){c.strokeStyle=edge;c.lineWidth=.36;c.stroke()}
 }
 function letter(i){
  let pts=meshes[i],front=pts.map(p=>point(p,0)),back=pts.map(p=>point(p,-depth))
  if(depth>.12){
    let dark=i?'#4B36B3':'#79A227'
    poly(back,dark,dark)
    let faces=[]
    for(let j=0;j<pts.length;j++){
     let n=(j+1)%pts.length,p=pts[j],q=pts[n]
     let a=front[j],b=front[n],z=back[j],v=back[n],dx=q[0]-p[0],dy=q[1]-p[1]
     let normal=(dy*.41-dx*.9)/Math.hypot(dx,dy)
     let light=clamp(.51-normal*.29+sin(k*9+normal*2)*.145+.22*abs(B))
     let col=i?'hsl(250 62% '+(20+light*43)+'%)':'hsl(77 67% '+(15+light*42)+'%)'
     faces.push({z:a[2]+b[2],points:[a,b,v,z],col})
    }
    faces.sort((a,b)=>a.z-b.z)
    for(let f of faces)poly(f.points,f.col,f.col)
  }
  let gleam=part(t,.27,.84),u=lerp(-55,157,gleam)
  let g=c.createLinearGradient(u-47,22,u+45,65)
  g.addColorStop(0,colors[i]);g.addColorStop(.27,colors[i]);g.addColorStop(.47,lights[i]);g.addColorStop(.53,'#FCFFEA');g.addColorStop(.65,lights[i]);g.addColorStop(.94,colors[i])
  poly(front,g)
  if(depth>.1){c.strokeStyle=color(.7*(1-S(t,.43,.875)),lights[i]);c.lineWidth=1.35; c.lineJoin='round';c.stroke()}
 }
 glow(c,53,56,94,'#8573ff',.18*wave(k))
 fade(c,S(t,0,.15),()=>{if(B>0){letter(1);letter(0)}else{letter(0);letter(1)}})
}
let pixels
function makePixels(){
 let ctx=document.createElement('canvas').getContext('2d'),list=[]
 for(let j=0;j<10;j++)for(let i=0;i<12;i++){
  let x=6+i*8,y=14+j*8
  let col=forms.findIndex(p=>ctx.isPointInPath(p,x,y))
  if(col!==-1)list.push({x,y,col})
 }
 return list
}
const grin=[[-3,-2],[-3,-1],[-3,0],[3,-2],[3,-1],[3,0],[-4,2],[-3,3],[-2,4],[-1,4],[0,4],[1,4],[2,4],[3,3],[4,2]]
function pixel(c,t){
 if(!pixels)pixels=makePixels()
 let step=Math.floor(t*32)/32
 glow(c,50,50,88,'#9284ff',.09*wave(t))
 let start=S(t,.0,.118),wink=step>=.156&&step<.25,fadeFace=1-S(t,.305,.382)
 fade(c,fadeFace*start,()=>{
  c.translate(50,47+(1-start)*8);c.scale(.45+.55*start,.45+.55*start)
  for(let [x,y] of grin){
   if(wink&&x===3&&y<1)continue
   c.fillStyle=colors[x>0?1:0];c.fillRect(x*7.5-3.5,y*7.5-3.5,7.06,7.06)
  }
  if(wink){c.fillStyle=colors[1];c.fillRect(12.5,-9,19.75,6)}
 })
 if(t>.275){
  let m=S(t,.777,.945)
  pixels.forEach(({x,y,col},i)=>{
   let u=rnd(i+33),d=abs(x-50)/50
   let p=part(step,.281+u*.089,.58+u*.14+d*.074),q=O(p)
   if(!p)return
   let xy=grin[(i*7)%grin.length]
   let X=lerp(50+xy[0]*7.5,x,q)+(x-50)*.52*wave(p)
   let Y=lerp(47+xy[1]*7.5,y,q)+(rnd(i+10)-.5)*57*wave(p)
   let r=lerp(2.1,3.72,S(p,0,.6))+.24*m
   c.fillStyle=color((1-m)*S(p,0,.27),p>.62&&p<.78?lights[col]:colors[col])
   c.fillRect(X-r,Y-r,2*r,2*r)
  })
  for(let i=0;i<20;i++){
   let p=part(step,.314+rnd(16+i)*.13,.625+rnd(i+81)*.266),a=2*PI*i/20,r=O(p)*(54+27*rnd(i+14)),s=wave(p)**.55*4
   c.fillStyle=colors[i%2];c.fillRect(50+cos(a)*r-s/2,50+sin(a)*r-s/2,s,s)
  }
  fade(c,m,()=>logo(c))
 }
}
const paint=[contact,voice,trace,orbit,facets,pixel]
function draw(c,key,t,x,y,size){
 let d=designs[key]
 c.save()
 c.translate(x,y);c.scale(size/100,size/100);c.translate(-50,-50)
 c.lineJoin='round'
 if(t>=d.lead-1)logo(c)
 else paint[key](c,clamp(t/d.lead))
 c.restore()
}
/* Встроенный запуск и демонстрация используют одни и те же времена и кривые. */
function splash(c,w,h,key,t,mobile,target){
 let d=designs[key],p=part(t,d.lead+d.hold,d.ms),q=ease(p)
 if(p>=1)return
 let base=mobile?min(w*.311,h*.205):min(w*.165,h*.202)
 let cx=w/2,cy=h/2,r=base
 let shade=mobile?1-S(p,.05,.965):1-S(p,.05,.975)
 c.save()
 c.fillStyle=color(shade,bg);c.fillRect(0,0,w,h)
 let alpha=1
 if(mobile){
  cy-=h*.031*q
  r*=1+.033*wave(p)-.205*q
  alpha=1-S(p,.04,.654)
 }else{
  let pt=target||{x:w*34/1440,y:h*24/900,size:w*28/1440}
  cx=lerp(cx,pt.x,q)
  cy=lerp(cy,pt.y,q)-sin(q*PI)*.037*h
  r=lerp(r,pt.size,O(q,0,1))+(base-pt.size)*.2*wave(q)
  alpha=1-S(p,.812,1)
 }
 fade(c,alpha,()=>draw(c,key,t,cx,cy,r))
 c.restore()
}
return {draw,splash,designs,forms,colors,bg,part,S,O,ease}
}



// Delegate only controls generated by this studio. DOM user values never become callbacks.
function studioControls3(s){
 const handlers=[];
 const icon=(name,size=20)=>name?frIcon(name,size):'';
 const bind=(id,fn)=>' data-id="'+esc(id)+'" data-studio="'+(handlers.push(fn)-1)+'" ';
 const wrap=(...parts)=>'<div class="wrap">'+parts.join('')+'</div>';
 const row=(...parts)=>'<div class="row">'+parts.join('')+'</div>';
 const set=patch=>()=>Object.assign(s,patch);
 const note=(msg,type='')=>'<div class="note '+type+'">'+esc(msg)+'</div>';
 const custom=(id,tip,html,fn,c='entry',extras='')=>'<button type="button" '+bind(id,fn)+' class="'+c+'" title="'+esc(tip)+'" aria-label="'+esc(tip)+'" '+extras+'>'+html+'</button>';
 const button=c=>(id,t,fn,ic='',block='')=>custom(id,block||t,icon(ic)+'<span>'+esc(t)+'</span>',fn,c,block?'disabled aria-disabled="true"':'');
 const main=button('primary'),btn=button('secondary'),link=button('green');
 const choice=(id,items,v,fn)=>wrap(...items.map((t,i)=>button(t===v?'sel':'secondary')(id+'.'+i,t,()=>fn(t,i))));
 const toggle=(id,k,label,fn)=>custom(id,label,row('<span class="grow">'+esc(label)+'</span>','<span class="switch '+(s[k]?'on':'')+'"></span>'),()=>{s[k]=!s[k];fn?.()},'toggle','role="switch" aria-checked="'+!!s[k]+'"');
 function refresh(wrap,html){
  const focus=root.activeElement?.dataset?.id,scroll=wrap.closest('.scroll');
  const before=scroll?.scrollTop;
  handlers.length=0;
  wrap.innerHTML=html();
  applyStyles(wrap);
  if(focus)$$('[data-id]',wrap).find(el=>el.dataset.id===focus)?.focus({preventScroll:true});
  if(scroll)scroll.scrollTop=before;
 }
 function install(key,command,open,run){
  listen(root,'click',event=>{
   if(event.target.closest('[data-do]')?.dataset.do!==command)return;
   event.preventDefault();event.stopImmediatePropagation();open();
  },true);
  for(const type of ['click','change'])listen(dialog,type,event=>{
   if(S.dialog!==key)return;
   const el=event.target.closest('[data-studio]');
   if(!el||el.matches(':disabled')||(type==='click')!==(el.tagName==='BUTTON'))return;
   const fn=handlers[el.dataset.studio];
   if(typeof fn!=='function')return;
   event.stopImmediatePropagation();event.preventDefault();run(fn,el);
  },true);
 }
 return {icon,bind,custom,main,btn,link,wrap,row,choice,toggle,set,note,refresh,install};
}


// Full settings surfaces share the same commands, disclosure rules and
// native chrome as the rest of the unlocked application.
function settingRail30(zone){
 const visible=id=>{const el=document.getElementById(id);return !!el&&!el.hidden;};
 const rows=[
  ['me','Профиль','user','profile',SELF],
  !meshOnly&&['devices','Связанные устройства','mobile','devices'],
  ['voice','Микрофон и звук','head','soundSettings'],
  ['signals','Уведомления и звуки','bell','uiSounds'],
  ['theme','Оформление и окно','sun','appearance3'],
  ['quality','Качество показа','stats','mediaVideoSettings'],
  visible('showPhone')&&['phone','Экран телефона','screen','legacy','showPhone'],
  ['privacy','Приватность и PIN','lock','access'],
  api.transportSettings&&['network','Соединение','tune','developer'],
  ['backup','Резервные копии','cloud','backupHub30'],
  visible('updatesButton')&&['updates','Обновления','down','legacy','updatesButton'],
  ['help','Помощь','help','help30']
 ];
 return '<aside class="side column settingRail30" id="settingSections30" aria-label="Разделы настроек"><div class="sideTop"><div class="row">'+
  '<button type="button" data-id="P01.back" class="ico close-dialog" '+act('close','','К беседам')+'>'+frIcon('back')+'</button><h3>Настройки</h3></div></div>'+
  '<div class="list scroll">'+rows.filter(Boolean).map(([id,label,ic,action,value])=>
   '<button type="button" class="entry '+(zone===id?'sel':'')+'" data-id="P01.'+({backup:'copies',updates:'update'}[id]||id)+'" '+act(action,value)+(zone===id?' aria-current="page"':'')+'>'+frIcon(ic)+label+'</button>').join('')+
  '</div></aside>';
}
function presentSetting30(key,title,content,zone,foot=''){
 const phone=document.documentElement.dataset.frDevice==='android';
 const heading='<h1 id="dialogTitle">'+esc(title)+'</h1>';
 const back='<button type="button" class="ico close-dialog" '+act('close','','Назад')+'>'+frIcon('back')+'</button>';
 const body=content+(foot?'<footer class="settingFoot30">'+foot+'</footer>':'');
 const zoneMark=' data-zone="'+esc(zone)+'"';
 present(key,esc(title),'');
 dialog.className='frSettings30 '+(phone?'android ph-settings':'shell');
 if(phone){
  dialog.innerHTML='<main class="phMain"><header class="phBar">'+back+heading+'</header><div class="phScroll doc stack scroll sheet-content"'+zoneMark+'>'+body+'</div></main>';
 }else{
  const chrome=typeof nativeTitleBar30==='function'?nativeTitleBar30():'';
  const nav=typeof nav30==='function'?nav30(false).replaceAll('roomRail','settingRoomRail'):'';
  const list='<button type="button" class="ico settingSmallBack" aria-label="Разделы настроек" aria-controls="settingSections30" data-id="P01.list">'+frIcon('back')+'</button>';
  dialog.innerHTML=chrome+'<div class="body">'+nav+settingRail30(zone)+
   '<section class="workspace"><div class="doc stack scroll sheet-content"'+zoneMark+'><div class="row">'+list+heading+'</div>'+body+'</div></section></div>';
  const active=$('.rail [aria-current]',dialog);
  if(active){active.removeAttribute('aria-current');active.classList.remove('sel');}
  $('.rail [data-do=settings]',dialog)?.classList.add('sel');
  const rail=$('.settingRail30',dialog),openList=$('.settingSmallBack',dialog);
  if(rail&&openList){
   openList.onclick=()=>{
    rail.classList.add('showList');
    ($('[aria-current]',rail)||$('button',rail))?.focus();
   };
   // Returning to the same section keeps unsaved profile edits and scroll position.
   rail.onclick=e=>{
    if(rail.classList.contains('showList')&&e.target.closest('[aria-current]')){
     e.stopPropagation();rail.classList.remove('showList');openList.focus({preventScroll:true});
    }
   };
  }
 }
 applyStyles(dialog);
}

const appearance3=(()=>{
const phone=document.documentElement.dataset.frDevice==='android';
const s={styleTab:'themes',theme:'Тёмная',still:false};
const {icon,bind,custom,main,btn,link,wrap,choice,toggle,set,note,refresh,install}=studioControls3(s);
const reduce=window.matchMedia?.('(prefers-reduced-motion: reduce)')||{matches:false};
const busyVoice=()=>!!(S.call||S.share||voiceModel?.incoming||api.voice?.()?.busy?.()||api.state?.()?.watching);
let alert='',storageError=false,initialized=false;
function notify(message){alert=message;showStatus();}
function showStatus(){
 const target=$('#lookStatus',dialog);
 if(!target)return;
 target.textContent=storageError?'Локальное хранилище недоступно. Оформление останется до закрытия окна.':alert;
 target.hidden=!target.textContent;
}
// W06. Восемь оформлений. Базовые роли без переопределений остаются из studio.css.
const looks={
 base:['FrameRoom','19192b','b4a3ff','7152e3','manrope'],
 arcade:['Неон','19142c','ff8ace','ba3581','bahns'],
 pines:['Тихий лес','0f2422','78e3bb','19715b','segoe'],
 dawn:['Сакура','291c28','ffb3b9','a53868','calibri'],
 orbit:['Орбита','131b35','a7c5ff','4a5fba','manrope'],
 coast:['Побережье','102636','74deed','126b89','segoe'],
 winter:['Новый год','10222e','ffcf80','9f442c','manrope'],
 discord:['Discord','313338','aebaff','5865f2','segoe']
}
if(phone)for(const preset of Object.values(looks))preset[4]='manrope'
const typefaces=phone?{manrope:['Manrope','Manrope'],segoe:['Системный','system-ui'],calibri:['С засечками','serif'],bahns:['Моно','monospace']}:{manrope:['Manrope','Manrope'],segoe:['Segoe UI','"Segoe UI Variable Text","Segoe UI"'],calibri:['Calibri','Calibri'],bahns:['Bahnschrift','Bahnschrift'],arial:['Arial','Arial'],tahoma:['Tahoma','Tahoma']}
const defaultLook=()=>({...studioDefaults(),skin:'base',paint:'base',font:'manrope',layout:'frame',scenery:true,custom:{}})

const rgbOf=x=>x.replace('#','').replace(/^([a-f0-9])([a-f0-9])([a-f0-9])$/i,'$1$1$2$2$3$3').match(/../g).map(x=>parseInt(x,16))
const toneHex=c=>'#'+c.map(x=>Math.round(x).toString(16).padStart(2,'0')).join('')
const blendColor=(x,y,t)=>toneHex(rgbOf(x).map((v,i)=>v*(1-t)+rgbOf(y)[i]*t))
const lumOf=x=>rgbOf(x).reduce((a,c,i)=>{let n=c/255;return a+[.2126,.7152,.0722][i]*(n<=.04045?n/12.92:((n+.055)/1.055)**2.4)},0)
function contrastFit(x,bg,ratio,to){
 const l=lumOf(bg)+.05
 for(let i=0;i<=64;i++){let value=blendColor(x,to,i/64),v=lumOf(value)+.05;if(Math.max(v/l,l/v)>=ratio)return value}
 return '#'+to
}
function appearancePalette(k,light=false,c={}){
 const [,base,bright,brand]=looks[k],neutral=k==='discord'&&!light&&!c.base
 const ink=light?'10111c':'ffffff',paper=light?'ffffff':'060712'
 const tone=light?blendColor(base,'ffffff',.96):'#'+base
 let bg=c.base||tone
 if(light&&lumOf(bg)<.72)bg=contrastFit(bg,'000000',15.4,'ffffff')
 if(!light&&lumOf(bg)>.057)bg=contrastFit(bg,'ffffff',9.9,'060712')
 const soft=t=>blendColor(bg,light?brand:ink,t)
 const side=neutral?'#2b2d31':soft(light?.055:.033)
 const chrome=neutral?'#1e1f22':blendColor(bg,light?brand:'000000',light?.10:.32)
 const raised=neutral?'#424549':soft(light?.16:.135),panel=neutral?'#313338':soft(light?.015:.066)
 const roll=contrastFit(c.accent||(light?brand:bright),raised,4.55,ink)
 const focus=contrastFit(roll,raised,4.7,ink)
 const high=contrastFit(c.accent||brand,'ffffff',4.55,'000000')
 const bubble=neutral?'#383a40':soft(light?.075:.063)
 let mine=blendColor(bg,roll,light?.14:.17)
 if(c.bubble)mine=blendColor(bg,c.bubble,light?.22:.25)
 const fg=light?blendColor(base,'000000',.16):'#f4f5fa',sub=contrastFit(blendColor(raised,ink,.62),raised,4.65,ink)
 return {base:bg,side,chrome,coal:bg,coal2:side,fg,sub,panel,raised,bubble,outgoing:mine,surface:neutral?'#383a40':soft(light?.093:.085),field:soft(light?.064:.092),line:soft(light?.16:.115),seam:soft(light?.21:.17),edge:soft(.48),trackBG:soft(.29),rowHover:soft(.089),rowSelected:soft(light?.16:.144),accent:roll,onAccent:light?'#ffffff':'#0c0d15',highlight:high,soft:blendColor(bg,roll,.15),ring:focus,focus,link:roll}
}
// Слои оформление аватаров, поведение, библиотека пользователя. Все параметры локальны.
const sceneEffects={base:'none',discord:'none',winter:'snow',arcade:'spark',pines:'flame',dawn:'petal',orbit:'star',coast:'bubble'}
const studioOptions={
 feed:{auto:'По теме',bubbles:'Облачка',line:'Лента'},
 radius:{auto:'По теме',4:'4 px',12:'12 px',22:'22 px'},
 size:{auto:'По теме',14:'14 px',16:'16 px',18:'18 px',20:'20 px'},
 weight:{auto:'По теме',400:'Обычный',550:'Средний',700:'Жирный'},
 spacing:{auto:'По теме',4:'Плотно',12:'Обычно',22:'Свободно'},
 art:{auto:'По теме',...Object.fromEntries(Object.entries(looks).map(([k,t])=>[k,t[0]]).filter(([k])=>!['base','discord'].includes(k)))},
 depth:{18:'Едва заметный',36:'Мягкий',auto:'По теме',62:'Выразительный'},
 fx:{auto:'По теме',none:'Без эффекта',snow:'Снег',petal:'Лепестки',flame:'Светлячки',spark:'Неон',star:'Звёзды',bubble:'Пузырьки'},
 amount:{10:'Редко',24:'Обычно',44:'Часто'},
 tempo:{0.7:'Быстро',1:'Обычно',1.6:'Плавно'},
}
const studioDefaults=()=>({feed:'auto',radius:'auto',size:'auto',weight:'auto',spacing:'auto',art:'auto',depth:'auto',fx:'auto',amount:'24',tempo:'1',compactList:false,patterned:false})
function unpackStudio(o,x){
 for(const [k,v] of Object.entries(studioOptions))if(Object.hasOwn(v,x[k]))o[k]=String(x[k])
 for(const k of ['compactList','patterned'])o[k]=x[k]===true
}
function studioStyle(o,body){
 const art=o.art==='auto'?o.skin:o.art
 body.dataset.wall=o.scenery&&!['base','discord'].includes(art)?art:'none'
 body.style.setProperty('--panorama','url("'+new URL('stream/assets/skin-'+art+'.svg',document.baseURI).href+'")')
 body.dataset.feed=o.feed==='auto'?(o.layout==='discord'?'line':'bubbles'):o.feed

 for(let k of ['depth','radius','size','weight','spacing']){let v=o[k];if(v==='auto')body.style.removeProperty('--pref-'+k);else body.style.setProperty('--pref-'+k,k==='depth'?v/100:k==='weight'?v:v+'px')}
 body.style.setProperty('--tempo',o.tempo)
}
const tabsStyle={themes:'Темы и цвета',chat:'Переписка',effects:'Фон и эффекты',launch:'Запуск',saved:'Мои темы'}
function studioNav(){
 const tab=s.styleTab||'themes'
 return '<div class="studioTabs">'+Object.entries(tabsStyle).map(([k,t])=>custom('W06.tab.'+k,t,t,set({styleTab:k}),'studioTab','aria-pressed="'+(tab===k)+'"')).join('')+'</div>'
}
function optSet(k,label){
 const o=s.appearance
 return `<label class="studioSelect"><span>${label}</span><select ${bind('W06.style.'+k,el=>{o[k]=el.value;saveLook()})}>${Object.entries(studioOptions[k]).map(([id,name])=>`<option value="${id}" ${o[k]===id?'selected':''}>${name}</option>`).join('')}</select></label>`
}
function clock(){return new Date().toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})}
function studioExample(){
 return '<div class="miniFeed"><div class="miniHistory">'+['Пример входящего сообщения','Ваш ответ','Так выглядит интервал между сообщениями'].map((text,i)=>
  '<div class="miniMsg '+(i===1?'own':'')+'">'+(i===1?ava(SELF,34):'<span class="studioGuest">'+icon('user',20)+'</span>')+'<div><b>'+(i===1?nameOf(SELF):'Собеседник')+'</b> <time>'+clock()+'</time><p>'+text+'</p></div></div>').join('')+'</div></div>'
}
function studioChat(){
 return studioExample()+'<div class="studioFields">'+[['feed','Вид сообщений'],['radius','Скругление облачков'],['size','Размер текста'],['weight','Насыщенность'],['spacing','Между сообщениями']].map(x=>optSet(...x)).join('')+'</div>'+toggle('C01.dense','dense','Плотный список бесед',()=>{s.appearance.compactList=s.dense;saveLook()})+toggle('C02.pattern','pattern','Узор на фоне переписки',()=>{s.appearance.patterned=s.pattern;saveLook()})+'<small>В ленте сообщения выстроены слева. Скругление применяется только к облачкам.</small>'
}
function motionControl(){
 const hint=reduce.matches?'Система ограничивает движение. Аватары и эффекты чата приостановлены независимо от этого переключателя.':
  s.still?'Анимация аватаров и эффекты чата приостановлены на этом устройстве.':'';
 return toggle('W06.motion','still','Уменьшить движение',saveLook)+(hint?'<small role="status">'+hint+'</small>':'');
}
function studioEffects(){
 const o=s.appearance;
 const hint=o.fx==='auto'&&sceneEffects[o.skin]==='none'?'<small>У этой темы нет анимации фона. Выберите эффект в списке «Эффект в чате».</small>':'';
 return studioExample()+toggle('W06.scenery','showArt','Иллюстрация в чате',()=>{s.appearance.scenery=s.showArt;saveLook()})+'<div class="studioFields">'+[['art','Иллюстрация'],['depth','Яркость фона'],['fx','Эффект в чате'],['amount','Количество частиц'],['tempo','Скорость переходов']].map(x=>optSet(...x)).join('')+'</div>'+hint+motionControl()
}
function restoreLook(st,cached){
 Object.assign(st,defaultLook());unpackStudio(st,cached);s.pattern=st.patterned;s.dense=st.compactList
 for(let key of ['skin','paint'])if(typeof cached[key]==='string'&&Object.hasOwn(looks,cached[key]))st[key]=cached[key]
 if(typeof cached.font==='string'&&Object.hasOwn(typefaces,cached.font))st.font=cached.font
 if(cached.layout==='discord')st.layout='discord'
 if(cached.scenery===false)st.scenery=false
 s.theme=cached.light===true?'Светлая':'Тёмная'
 s.still=cached.reduce===true
 for(const key of ['base','accent','bubble'])if(typeof cached.custom?.[key]==='string'&&/^#[\da-f]{6}$/i.test(cached.custom?.[key]))st.custom[key]=cached.custom[key]
}
function modifyLook(fn){return ()=>{fn(s.appearance);saveLook()}}
function pickLook(k){return modifyLook(o=>{Object.assign(o,defaultLook(),{skin:k,paint:k,font:looks[k][4],layout:k==='discord'?'discord':'frame'});s.theme='Тёмная';s.pattern=s.dense=false})}
function toggleLookMode(){s.theme=s.theme==='Светлая'?'Тёмная':'Светлая';saveLook()}
let appliedStyle=new Set()
function styleScene(){
 const o=s.appearance||defaultLook(),light=s.theme==='Светлая',body=frUI
 let roles=o.paint==='base'&&!Object.keys(o.custom).length?{}:appearancePalette(o.paint,light,o.custom)
 if(o.font!=='manrope')roles.font=typefaces[o.font][1]+',Manrope,"Segoe UI",sans-serif'
 for(const key of appliedStyle)if(!Object.hasOwn(roles,key))body.style.removeProperty('--'+key)
 for(const [key,val] of Object.entries(roles))body.style.setProperty('--'+key,val)
 appliedStyle=new Set(Object.keys(roles))
 body.dataset.font=o.font;body.dataset.skin=o.skin;body.dataset.layout=o.layout
 studioStyle(o,body)
}
function swatchSet(){
 const o=s.appearance,light=s.theme==='Светлая'
 const base=appearancePalette(o.paint,light,o.custom)
 const shades=Object.entries(looks).map(([k,[name,bg,ac]])=>custom('W06.paint.'+k,'Палитра · '+name,'<span data-scheme="'+k+'">'+(o.paint===k&&!Object.keys(o.custom).length?icon('done',16):'')+'</span>',modifyLook(st=>{st.paint=k;st.custom={}}),'schemePick','aria-pressed="'+(o.paint===k&&!Object.keys(o.custom).length)+'"')).join('')
 let customCols=[['accent','Акцент'],['base','Фон'],['bubble','Сообщения']].map(([k,t])=>{
 const v=o.custom[k]||(k==='bubble'?base.outgoing:base[k])
 return `<label class="colorCell"><input type="color" aria-label="${t}" value="${v}" ${bind('W06.color.'+k,el=>{s.appearance.custom[k]=el.value;saveLook()})}><span>${t}</span></label>`
 }).join('')
 return `<div class="paletteHead"><h3>Цвета</h3>${choice('W06.theme',['Светлая','Тёмная'],s.theme,v=>{s.theme=v;saveLook()})}</div><div class="colorSwatches">${shades}</div><div class="ownColors">${customCols}</div><small>Оттенок может стать светлее или темнее для читаемости текста.</small>`
}
function themeChoices(){
 const o=s.appearance
 const tiles=Object.entries(looks).map(([key,[name,bg,a]])=>{
 const active=o.skin===key
 return custom('W06.skin.'+key,name,`<span class="coverArt" data-cover="${key}"></span><span class="styleName">${name}${active?icon('done',16):''}</span>`,pickLook(key),'lookTile'+(active?' active':''),'aria-pressed="'+active+'"')
 }).join('')
 const fonts=Object.entries(typefaces).map(([k,[name,font]])=>custom('W06.font.'+k,name,`<b data-type="${k}">Аа</b><span>${name}</span>`,modifyLook(st=>st.font=k),'typeTile'+(o.font===k?' active':''),'aria-pressed="'+(o.font===k)+'"')).join('')
 return `<div class="paletteHead"><h3>Готовые темы</h3>${link('W06.original','Вернуть основную',pickLook('base'),'retry')}</div><div class="lookCards">${tiles}</div>
 <div class="twoLooks"><section>${swatchSet()}</section>
 <section><div class="paletteHead"><h3>Шрифт</h3><small>${typefaces[o.font][0]}</small></div><div class="fontList">${fonts}</div></section></div>
 <div class="lookDemo">${ava(SELF,32)}<div><b>${nameOf(SELF)}</b> <time>${clock()}</time><p>Так выглядит сообщение.</p></div><div class="demoReply">Ваш ответ</div></div>
 <div class="paletteHead"><h3>Расположение</h3>${choice('W06.layout',['FrameRoom','Discord'],o.layout==='frame'?'FrameRoom':'Discord',t=>{o.layout=t==='FrameRoom'?'frame':'discord';saveLook()})}</div>
 ${motionControl()}
 `
}
function savedStudio(){
 const save=()=>{let name=(s.styleName||'').trim()
 if(!name)return notify('Введите название темы.')
 if(shelf.some(r=>r.name.toLowerCase()===name.toLowerCase()))return notify('Такое название уже есть. Введите другое.')
 if(shelf.length>=50)return notify('Сохранено 50 тем. Удалите одну, чтобы освободить место.')
 shelf.unshift({...snapshot(),name});updateShelf();s.styleName='';s.deleteStyle=null;notify('Тема сохранена')}
 return studioExample()+`<div class="paletteHead"><h3>Сохранить текущее оформление</h3></div><div class="saveStudio"><input autocomplete="off" data-id="W06.name" aria-label="Название темы" maxlength="36" placeholder="Например, Зимний вечер" value="${esc(s.styleName)}">${main('W06.keep','Сохранить',save)}</div><small>Здесь хранятся копии настроек на этом устройстве. Изменение активной темы не затрагивает сохранённые.</small>`+
 shelf.map((r,i)=>`<div class="savedLook"><img alt="" src="stream/assets/skin-${r.skin}.svg"><div class="grow"><b class="cut">${esc(r.name)}</b><small>${looks[r.skin][0]} · ${typefaces[r.font]?.[0]||'Manrope'} · ${r.light?'Светлая':'Тёмная'}</small></div>${s.deleteStyle===i?wrap(btn('W06.cancelForget','Отмена',set({deleteStyle:null})),btn('W06.forget','Удалить тему',()=>{shelf.splice(i,1);s.deleteStyle=null;updateShelf()})):wrap(btn('W06.use','Применить',()=>{restoreLook(s.appearance,r);saveLook();s.deleteStyle=null;notify('Тема применена')}),btn('W06.remove','Удалить',set({deleteStyle:i})))}</div>`).join('')
}
function lookPanel(){
 const tab=s.styleTab||'themes'
 return '<section class="lookPanel">'+studioNav()+({themes:themeChoices,chat:studioChat,effects:studioEffects,launch:FRLaunch.panel,saved:savedStudio}[tab]||themeChoices)()+'</section>'
}




// The motion curves and timing are shared with the approved Windows and Android studies.
const FRLaunch=(()=>{
let api;
const ids=['contact','voice','trace','orbit','facets','arcade'];
const poses=[208,300,472,413,289,174];
let choice={enabled:true,id:'voice'},closed=false,layer=null,frame=0,watch=0,entry=0,flash=-1,thumbRAF=0;
let pending=false,restoredFocus;
function init(value){
 choice={enabled:value?.enabled!==false,id:ids.includes(value?.id)?value.id:'voice'};
}
function change(patch){
 choice={...choice,...patch};
 persist();
}
function motion(){
 if(api===undefined)try{api=drawLaunch3()}catch{api=null}
}
const index=()=>ids.indexOf(choice.id);
const isStill=()=>reduce.matches||s.still;
function reason(){
 if(!api)return 'Не удалось открыть анимации. В этом режиме доступно статичное оформление.'
 if(reduce.matches)return 'В системе включено уменьшение движения. Выбор сохранён, заставка временно не показывается.'
 if(isStill())return 'Включено «Уменьшить движение». Заставка появится, когда вы отключите этот режим в разделе «Фон и эффекты».'
 if(busyVoice())return 'Полный просмотр будет доступен после завершения разговора или показа.'
 return ''
}
function panel(){
 motion()
 const current=api?.designs[index()]
 const heading='Анимация запуска'
 const sub=!choice.enabled?'Без анимации'+(current?' · При включении вернётся «'+current.name+'»':''):''
 const bar=custom('W06.launch.enabled',heading,
  '<span class="row"><span class="grow"><b>'+heading+'</b>'+(sub?'<small>'+sub+'</small>':'')+'</span><span class="switch '+(choice.enabled?'on':'')+'"></span></span>',
  ()=>{change({enabled:!choice.enabled});flash=-1},
  'toggle frEnable','role="switch" aria-checked="'+choice.enabled+'"'+(sub?' aria-description="'+sub+'"':''))
 if(!choice.enabled)return bar
 if(!api)return bar+note(reason(),'warn')
 const block=reason()
 const cards=api.designs.map((d,i)=>{
  const active=choice.id===ids[i]
  const seconds=(d.ms/1000).toFixed(2).replace('.',',')+' с'
  return custom('W06.launch.'+ids[i],d.name,
    '<span class="frPose"><canvas aria-hidden="true" data-pose="'+i+'"></canvas></span>'+
    '<span class="frCaption"><b>'+d.name+'</b><small>'+seconds+'</small></span>'+
    (active?'<span class="frTick">'+icon('done',16)+'</span>':''),
    ()=>{change({id:ids[i]});if(!isStill())flash=i},
    'frOption','aria-pressed="'+active+'" aria-description="'+seconds+'"')
 }).join('')
 const play=btn('W06.launch.preview','Предпросмотр',()=>{pending=true},'play',block)
 return bar+'<div class="frGrid" role="group" aria-label="Выбор анимации запуска">'+cards+'</div>'+
   '<div class="frFooter">'+play+(block?'<small role="status">'+block+'</small>':'')+'</div>'
}
function paintTile(el,time){
 const w=el.clientWidth,h=el.clientHeight
 if(!w||!h)return
 const ratio=Math.min(2.5,Math.max(1.5,devicePixelRatio||1))
 const W=Math.round(w*ratio),H=Math.round(h*ratio)
 if(el.width!==W||el.height!==H){el.width=W;el.height=H}
 const ctx=el.getContext('2d')
 if(!ctx)return
 ctx.setTransform(W/w,0,0,H/h,0,0)
 ctx.clearRect(0,0,w,h)
 const i=+el.dataset.pose
 api.draw(ctx,i,time??poses[i],w/2,h/2,Math.min(w*.392,h*.615))
}
const observer=typeof ResizeObserver==='function'?new ResizeObserver(entries=>{
 for(const {target} of entries)if(target.isConnected&&!target.dataset.running)paintTile(target)
}):null
function tiles(){
 cancelAnimationFrame(thumbRAF)
 observer?.disconnect()
 if(S.dialog!=='appearance3'||s.styleTab!=='launch'){flash=-1;return}
 const list=$$('.frPose canvas',dialog)
 const play=flash;flash=-1
 for(const el of list){paintTile(el);observer?.observe(el)}
 if(!list[play]||isStill()||busyVoice())return
 const el=list[play],d=api.designs[play]
 el.dataset.running='true'
 let at
 const step=now=>{
  if(!el.isConnected)return
  at??=now
  const t=now-at
  if(isStill()||document.hidden||t>=d.lead+390){
   delete el.dataset.running;el.style.removeProperty('opacity');paintTile(el);return
  }
  if(t>d.lead+135){
   const u=(t-d.lead-135)/255
   el.style.opacity=String(Math.abs(1-u*2))
   paintTile(el,u<.5?d.lead:undefined)
  }else paintTile(el,t)
  thumbRAF=requestAnimationFrame(step)
 }
 thumbRAF=requestAnimationFrame(step)
}
function end(){
 const node=layer
 if(!node)return
 layer=null;cancelAnimationFrame(frame);clearTimeout(watch)
 node.parentElement?.remove()
 document.removeEventListener('visibilitychange',hide)
 window.removeEventListener('pagehide',end)
 if(restoredFocus?.isConnected)restoredFocus.focus({preventScroll:true})
 restoredFocus=null
}
function hide(){if(document.hidden)end()}
function mount(){
 if(layer)end()
 const node=document.createElement('canvas')
 node.id='frIntro';node.setAttribute('aria-label','Пропустить заставку')
 node.setAttribute('role','button');node.tabIndex=0
 node.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();end()})
 const curtain=document.createElement('dialog')
 curtain.className='frStartup'
 curtain.setAttribute('aria-label','Запуск FrameRoom')
 curtain.addEventListener('cancel',e=>{e.preventDefault();end()})
 curtain.append(node);frUI.append(curtain);layer=node
 try{curtain.showModal()}catch{end();return node}
 document.addEventListener('visibilitychange',hide)
 window.addEventListener('pagehide',end)
 watch=setTimeout(end,2300)
 return node
}
function playFull(preview){
 if(!choice.enabled||!api||isStill()||busyVoice()||(S.dialog&&(!preview||S.dialog!=='appearance3'))||document.hidden){end();return}
 if(preview){
  restoredFocus=$('[data-id="W06.launch.preview"]')
  mount().focus({preventScroll:true})
  entry=performance.now()
 }
 const node=layer
 if(!node)return
 const ctx=node.getContext('2d'),selected=index(),d=api.designs[selected]
 if(!ctx){end();return}
 const step=now=>{
  if(node!==layer)return
  let t=Math.max(0,now-entry)
  if(t>=d.ms||document.hidden||isStill()||busyVoice()||(S.dialog&&(!preview||S.dialog!=='appearance3'))){end();return}
  const w=node.clientWidth,h=node.clientHeight,ratio=Math.min(2,devicePixelRatio||1)
  const width=Math.round(w*ratio),height=Math.round(h*ratio)
  if(!w||!h){end();return}
  if(node.width!==width||node.height!==height){node.width=width;node.height=height}
  ctx.setTransform(width/w,0,0,height/h,0,0)
  ctx.clearRect(0,0,w,h)
  let logo=$('.titlebar .frSymbol'),box=logo?.getBoundingClientRect()
  const dest=box?.width?{x:box.x+box.width/2,y:box.y+box.height/2,size:box.width-2*parseFloat(getComputedStyle(logo).paddingLeft)}:null
  api.splash(ctx,w,h,selected,t,phone,dest)
  node.style.background='transparent'
  frame=requestAnimationFrame(step)
 }
 frame=requestAnimationFrame(step)
}
function afterRender(){
 if(layer&&(busyVoice()||isStill()||S.dialog!=='appearance3'))end()
 tiles()
 if(pending){pending=false;playFull(true)}
}

function begin(){
 if(closed||host.hidden||signal.aborted)return;
 closed=true;
 if(document.documentElement.hasAttribute('data-fr-started'))return;
 document.documentElement.setAttribute('data-fr-started','');
 if(suppressed||document.hidden||S.dialog||!choice.enabled||isStill()||busyVoice())return;
 motion();if(!api)return;
 mount();entry=performance.now();playFull(false);
}
let suppressed=false;
function stop(){
 suppressed=true;pending=false;
 const visible=!!layer;
 end();disposeTiles();return visible;
}
function disposeTiles(){
 observer?.disconnect();cancelAnimationFrame(thumbRAF);flash=-1;
}
listen(window,'keydown',e=>{
 if(!layer)return;
 if(['Escape','Enter',' '].includes(e.key)){e.preventDefault();e.stopImmediatePropagation();end();}
},true);
listen(signal,'abort',stop);
return {init,begin,stop,end,panel,afterRender,disposeTiles,get value(){return {...choice}}};
})();


let shelf=[],saveSerial=0;
function snapshot(){
 return {...s.appearance,custom:{...s.appearance.custom},light:s.theme==='Светлая',reduce:!!s.still};
}
function init(prefs={}){
 if(typeof prefs.dark!=='boolean')S.dark=true;
 if(typeof prefs.paper!=='boolean')S.paper=false;
 const record=prefs.studio3?.version===1?prefs.studio3:{};
 s.appearance=defaultLook();shelf=[];
 if(Array.isArray(record.shelf))for(const item of record.shelf.slice(0,50)){
  if(typeof item?.name!=='string'||typeof item.skin!=='string'||!Object.hasOwn(looks,item.skin))continue;
  restoreLook(s.appearance,item);
  shelf.push({...snapshot(),name:item.name.slice(0,36)});
 }
 restoreLook(s.appearance,{...record.look,light:!S.dark,reduce:S.reduce,patterned:!!S.paper});
 FRLaunch.init(record.launch);
 initialized=true;
 paint();
}
async function persist(){
 const serial=++saveSerial;
 try{
  const ok=await api.savePreferences({...api.preferences(),dark:S.dark,paper:S.paper,reduce:S.reduce,
   studio3:{version:1,look:snapshot(),launch:FRLaunch.value,shelf:[...shelf]}});
  if(serial===saveSerial)storageError=ok===false||!people[SELF]?.uid;
 }catch{if(serial===saveSerial)storageError=true;}
 if(!signal.aborted)showStatus();
}
function saveLook(){
 S.dark=s.theme!=='Светлая';S.reduce=s.still;S.paper=s.appearance.patterned;
 paint();persist();
}
function updateShelf(){persist();}
function paint(){
 const still=s.still||reduce.matches;
 frUI.classList.toggle('light',s.theme==='Светлая');
 frUI.classList.toggle('still',!!still);
 frUI.classList.toggle('dense',!!s.appearance.compactList);
 host.dataset.theme=S.dark?'night':'day';
 app.classList.remove('pattern');
 for(const history of $$('.history,.miniHistory',root))history.classList.toggle('pattern',!!S.paper);
 app.classList.toggle('reduced',!!still);
 styleScene();
 if(window.frameRoomDesktop&&typeof nativeSync30==='function')nativeSync30();
}
function flakes(scope){
 const o=s.appearance,fx=o.fx==='auto'?sceneEffects[o.skin]:o.fx;
 for(const target of $$('.history,.miniHistory',scope)){
  const parent=target.parentElement;
  const old=$(':scope > .studioFlakes',parent);
  if(fx==='none'||s.still||reduce.matches){old?.remove();continue;}
  if(old?.classList.contains(fx)&&old.childElementCount===+o.amount)continue;
  old?.remove();
  const layer=document.createElement('div');
  layer.className='studioFlakes flakes '+fx;layer.setAttribute('aria-hidden','true');
  // Rebuilding the message list should not rewind the weather.
  const elapsed=performance.now()/1000;
  for(let i=0;i<+o.amount;i++){
   const p=document.createElement('i');
   // R2 sequence spreads both position and phase even with just 10 particles.
   const left=(.5+i*.754877666)%1,phase=(.5+i*.569840296)%1;
   p.style.left=left*100+'%';p.style.setProperty('--size',(i%3+2)+'px');
   const seconds=11+i%9,duration=seconds*o.tempo;
   p.style.setProperty('--time',seconds+'s');p.style.setProperty('--lag','-'+((phase*duration+elapsed)%duration)+'s');
   layer.append(p);
  }
  parent.append(layer);
 }
}
function panel(){
 const mount=$('#lookPanel3',dialog);
 if(!mount||S.dialog!=='appearance3')return;
 s.showArt=s.appearance.scenery;
 refresh(mount,lookPanel);
 for(const t of $$('[data-scheme]',mount)){
  const [,bg,ac]=looks[t.dataset.scheme];
  t.style.setProperty('--a','#'+bg);t.style.setProperty('--b','#'+ac);
 }
 for(const t of $$('[data-cover]',mount))t.style.backgroundImage='url("stream/assets/skin-'+t.dataset.cover+'.svg")';
 for(const t of $$('[data-type]',mount))t.style.fontFamily=typefaces[t.dataset.type][1]+',Manrope,sans-serif';
 $('.miniHistory',mount)?.classList.toggle('pattern',!!S.paper);
 flakes(mount);showStatus();FRLaunch.afterRender();
}
function open(tab='themes'){
 if(!initialized)return;
 s.styleTab=Object.hasOwn(tabsStyle,tab)?tab:'themes';s.styleName='';s.deleteStyle=null;alert='';
 const native=(!phone&&typeof nativeOptions30==='function'?nativeOptions30():'')+(!phone&&typeof dropOption30==='function'?dropOption30():'');
 presentSetting30('appearance3',phone?'Оформление':'Оформление и окно','<div id="lookStatus" role="status" hidden></div><div id="lookPanel3"></div>'+(native?'<hr>'+native:''),'theme');
 panel();
}
function onRender(){
 if(!initialized)return;
 s.theme=S.dark?'Тёмная':'Светлая';s.still=!!S.reduce;
 s.pattern=s.appearance.patterned=!!S.paper;
 paint();flakes(app);
 if(S.dialog!=='appearance3')FRLaunch.disposeTiles();
 if(busyVoice())FRLaunch.stop();else FRLaunch.begin();
 if(typeof avatarStudio3!=='undefined')avatarStudio3.onRender();
}
install('appearance3','appearance3',open,(fn,el)=>{
 const tab=s.styleTab,layout=s.appearance.layout,still=s.still,old=JSON.stringify(snapshot());
 alert='';fn(el);
 if(old!==JSON.stringify(snapshot())){
  if(layout!==s.appearance.layout||still!==s.still)render();
  else{flakes(app);avatarStudio3.onRender();}
 }
 panel();
 if(tab!==s.styleTab){
  const scroller=$('.sheet-content',dialog);
  if(scroller)scroller.scrollTop=0;
  if(!s.still&&!reduce.matches)$('.lookPanel',dialog)?.animate?.([{opacity:.55,transform:'translateY(4px)'},{opacity:1,transform:'none'}],{duration:170*Number(s.appearance.tempo),easing:'cubic-bezier(.18,.76,.25,1)'});
 }
});
listen(dialog,'input',e=>{
 if(S.dialog!=='appearance3')return;
 if(e.target.dataset.id==='W06.name')s.styleName=e.target.value.slice(0,36);
});
listen(dialog,'keydown',e=>{
 if(S.dialog==='appearance3'&&e.target.dataset.id==='W06.name'&&e.key==='Enter'&&!e.isComposing){
  e.preventDefault();e.stopImmediatePropagation();$('[data-id="W06.keep"]',dialog)?.click();
 }
},true);
listen(dialog,'close',()=>{if(!dialog.open)FRLaunch.disposeTiles()});
if(reduce.addEventListener)listen(reduce,'change',()=>{
 if(!initialized)return;
 if(reduce.matches)FRLaunch.end();
 onRender();panel();
});
return {init,onRender,open,stop:FRLaunch.stop};
})();
function initAppearance3(prefs){appearance3.init(prefs);}
function renderAppearance3(){appearance3.onRender();}
function openAppearance3(tab){appearance3.open(tab);}
function stopLaunch3(){return appearance3.stop();}
