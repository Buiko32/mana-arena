// Orthographic icosahedron. Orient the winning face first, then animate
// relative to that basis so its inscription settles upright on every throw.
(() => {
  'use strict';
    const phi=(1+Math.sqrt(5))/2, vertices=[[-1,phi,0],[1,phi,0],[-1,-phi,0],[1,-phi,0],[0,-1,phi],[0,1,phi],[0,-1,-phi],[0,1,-phi],[phi,0,-1],[phi,0,1],[-phi,0,-1],[-phi,0,1]], faces=[[0,11,5],[0,5,1],[0,1,7],[0,7,10],[0,10,11],[1,5,9],[5,11,4],[11,10,2],[10,7,6],[7,1,8],[3,9,4],[3,4,2],[3,2,6],[3,6,8],[3,8,9],[4,9,5],[2,4,11],[6,2,10],[8,6,7],[9,8,1]];
  const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
  const unit=v=>v.map(x=>x/Math.hypot(...v));
  const cross=([x,y,z],[a,b,c])=>[y*c-z*b,z*a-x*c,x*b-y*a];
  const sub=(a,b)=>a.map((x,i)=>x-b[i]);
  const normal=points=>unit(points[0].map((x,i)=>x+points[1][i]+points[2][i]));
  const bases=faces.map(f=>{
    const points=f.map(i=>vertices[i]), z=normal(points);
    const x=unit(sub(points[1],points[2])), y=cross(z,x);
    return vertices.map(v=>[dot(x,v),dot(y,v),dot(z,v)]);
  });
  function paint(canvas,result=20,ax=0,ay=0,az=0,height=0,offset=0){
    const c=canvas.getContext('2d');
    if(canvas.width!==360)canvas.width=canvas.height=360;
    c.setTransform(2.4,0,0,2.4,0,0);
    c.clearRect(0,0,150,150);
    const [a,b,d,e,f,g]=[Math.cos(ax),Math.sin(ax),Math.cos(ay),Math.sin(ay),Math.cos(az),Math.sin(az)];
    const mesh=bases[result-1].map(([x,y,z])=>{
      const v=y*a-z*b,w=y*b+z*a,u=x*d+w*e;
      return [u*f-v*g,v*f+u*g,w*d-x*e];
    });
    const center=75+offset;
    const floor=142-Math.max(...mesh.map(p=>p[1]))*31-height;
    c.save();c.translate(center,140);c.scale(1,.15);
    const shade=c.createRadialGradient(0,0,1,0,0,57);
    shade.addColorStop(0,'rgba(48,20,7,'+(.56-height*.009)+')');shade.addColorStop(1,'#29100000');
    c.fillStyle=shade;c.fillRect(-60,-60,120,120);c.restore();
    c.translate(center,floor);c.lineJoin='round';
    faces.forEach((face,i)=>{
      const points=face.map(j=>mesh[j]), [nx,ny,nz]=normal(points);
      if(nz<=0)return;
      const light=Math.max(0, -.44*nx-.58*ny+.68*nz);
      const glint=Math.pow(Math.max(0,-.25*nx-.32*ny+.91*nz),18);
      const [[x,y],[u,v],[p,q]]=points.map(pt=>pt.map(n=>31*n));
      const fill=c.createLinearGradient(x,y,(p+u)/2,(q+v)/2);
      fill.addColorStop(0,`hsl(43 75% ${54+light*40+glint*10}%)`);
      fill.addColorStop(1,`hsl(37 55% ${43+light*53}%)`);
      c.beginPath();c.moveTo(x,y);c.lineTo(u,v);c.lineTo(p,q);c.closePath();
      c.fillStyle=fill;c.fill();
      c.lineWidth=2.6;c.strokeStyle='#724117';c.stroke();
      c.lineWidth=1.35;c.strokeStyle=`hsl(41 90% ${45+light*35}%)`;c.stroke();
      if(nz<.1)return;
      c.save();
      c.transform((u-p)/62,(v-q)/62,((u+p)/2-x)/53.69,((v+q)/2-y)/53.69,(x+u+p)/3,(y+v+q)/3);
      c.beginPath();c.moveTo(0,-29);c.lineTo(25,14.5);c.lineTo(-25,14.5);c.closePath();
      c.strokeStyle='#965722';c.lineWidth=.85;c.stroke();
      c.fillStyle=i===19?'#8f2214':'#38200f';c.font='bold 19px Georgia,serif';c.textAlign='center';
      c.fillText(String(i+1),0,10);
      if(i===5||i===8)c.fillRect(-3,11,6,1);
      c.restore();
    });
  }
  let audio;
  function impact(volume){
    if(!audio||audio.state!=='running')return;
    const osc=audio.createOscillator(),gain=audio.createGain();
    osc.type='triangle';osc.frequency.value=310+Math.random()*180;
    gain.gain.value=volume;gain.gain.exponentialRampToValueAtTime(.0001,audio.currentTime+.065);
    osc.connect(gain).connect(audio.destination);osc.start();osc.stop(audio.currentTime+.07);
  }
  function launch(canvas,value,sound=false){
    if(sound && window.AudioContext){audio??=new AudioContext();audio.resume();}
    const start=performance.now(), speed=10+Math.random()*6, direction=Math.random()<.5?-1:1;
    const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let last=0;
    return new Promise(resolve=>{
      function frame(now){
        const t=reduced?1:Math.min(1,(now-start)/1750);
        const breaks=[0,.44,.69,.83,.91,1];
        const part=breaks.findIndex(n=>n>t)-1;
        if(part>last){if(sound)impact(.12/part);last=part;}
        const h=part<0?0:600*(t-breaks[part])*(breaks[part+1]-t);
        const spin=(1-t)**2*speed;
        paint(canvas,value,spin,direction*spin*.72,spin*.32,h,direction*12*Math.sin(7*t)*(1-t));
        if(t<1)requestAnimationFrame(frame);
        else{canvas.dataset.natural=value;resolve();}
      }
      requestAnimationFrame(frame);
    });
  }
  // Equal-mass impacts along the tray. Vertical motion and face rotation
  // are rendered separately, so a collision never changes the chosen result.
  function collide(nodes){
    if(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;
    const bodies=nodes.map((node,i)=>({node,x:i,v:i===0?0:-.95*i}));
    const start=performance.now();
    let elapsed=0;
    return new Promise(resolve=>{
      function step(now){
        const end=Math.min(1.75,(now-start)/1000);
        while(elapsed<end){
          const dt=Math.min(.008,end-elapsed);
          for(const [i,b] of bodies.entries()){
            b.v+=((i-b.x)*6-1.6*b.v)*dt;
            b.x+=b.v*dt;
            const prev=bodies[i-1];
            if(prev && b.x-prev.x<.77 && b.v<prev.v){
              const impulse=.88*(prev.v-b.v);
              b.v+=impulse;prev.v-=impulse;
            }
          }
          elapsed+=dt;
        }
        bodies.forEach((b,i)=>{b.node.style.transform='translateX('+((b.x-i)*100*Math.min(1,(1.75-end)*3))+'%)';});
        if(end<1.75)requestAnimationFrame(step);
        else resolve();
      }
      requestAnimationFrame(step);
    });
  }
  window.ArenaDie={paint,launch,collide};
})();
