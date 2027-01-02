'use strict';
window.createRoomWalker=(T,source)=>{
  const cell=.085;
  const clearance=.205;
  const outlines=source.rooms.map(r=>r.outline);
  const xs=outlines.flat().map(p=>p[0]), zs=outlines.flat().map(p=>p[1]);
  const minX=Math.min(...xs)-.6, minZ=Math.min(...zs)-.6;
  const w=Math.ceil((Math.max(...xs)-minX+.6)/cell);
  const h=Math.ceil((Math.max(...zs)-minZ+.6)/cell);
  const pos=i=>[minX+(i%w+.5)*cell,minZ+(Math.floor(i/w)+.5)*cell];
  const index=(x,z)=>{
    const a=Math.floor((x-minX)/cell),b=Math.floor((z-minZ)/cell);
    return (a>=0&&a<w&&b>=0&&b<h)?b*w+a:-1;
  };
  const roomAt=new Uint8Array(w*h);
  const solid=new Uint8Array(w*h);
  const inside=(x,z,p)=>{
    let hit=false;
    for(let i=0,j=p.length-1;i<p.length;j=i++){
      const [a,b]=p[i],[c,d]=p[j];
      if((b>z)!==(d>z)&&x<(c-a)*(z-b)/(d-b)+a)hit=!hit;
    }
    return hit;
  };
  const distanceToEdge=(x,z,a,b)=>{
    const u=b[0]-a[0],v=b[1]-a[1],m=u*u+v*v;
    const t=m?Math.max(0,Math.min(1,((x-a[0])*u+(z-a[1])*v)/m)):0;
    return (x-a[0]-u*t)**2+(z-a[1]-v*t)**2;
  };
  function raster(poly,margin,paint){
    if(poly.length<3)return;
    const u=poly.map(p=>p[0]), v=poly.map(p=>p[1]);
    const x0=Math.max(0,Math.floor((Math.min(...u)-minX-margin)/cell));
    const z0=Math.max(0,Math.floor((Math.min(...v)-minZ-margin)/cell));
    const x1=Math.min(w-1,Math.floor((Math.max(...u)-minX+margin)/cell));
    const z1=Math.min(h-1,Math.floor((Math.max(...v)-minZ+margin)/cell));
    for(let z=z0;z<=z1;z++)for(let x=x0;x<=x1;x++){
      const i=z*w+x,[a,b]=pos(i);
      if(inside(a,b,poly)||margin&&poly.some((p,k)=>distanceToEdge(a,b,p,poly[(k+1)%poly.length])<=margin**2))paint(i);
    }
  }
  for(let i=0;i<outlines.length;i++)raster(outlines[i],0,k=>{roomAt[k]=i+1;});
  const surface=roomAt.slice();
  for(const door of source.portals){
    const {approach:a,exit:b,t,w:width}=door,r=width*.49;
    raster([a,b,b,a].map(([x,z],i)=>[x+t[0]*r*(i<2?-1:1),z+t[1]*r*(i<2?-1:1)]),0,k=>{surface[k]=1;});
  }
  // Project real obstacle triangles within the person's height, including thin doors and walls.
  const clip=(poly,bound,sign)=>{
    const out=[];
    for(let i=0;i<poly.length;i++){
      const a=poly[i],b=poly[(i+1)%poly.length],x=(a[1]-bound)*sign,y=(b[1]-bound)*sign;
      if(x>=0)out.push(a);
      if((x>=0)!==(y>=0)){
        const t=x/(x-y);out.push(a.map((v,j)=>v+(b[j]-v)*t));
      }
    }
    return out;
  };
  for(const room of source.rooms)for(const part of (room.meshes||[])){
    if(part.kind==='floor')continue;
    for(let i=0;i<part.i.length;i+=3){
      const tri=part.i.slice(i,i+3).map(v=>part.p.slice(v*3,v*3+3));
      const p=clip(clip(tri,.018,1),1.69,-1).map(v=>[v[0],v[2]]);
      raster(p,clearance,k=>{solid[k]=1;});
    }
  }
  if(Array.isArray(source.obstacles)){
    for(const poly of source.obstacles){
      if(Array.isArray(poly)&&poly.length>=3)raster(poly,clearance*.65,k=>{solid[k]=1;});
    }
  }
  const pass=i=>i>=0&&i<surface.length&&surface[i]&&!solid[i];
  const steps=[[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[-1,1],[1,-1],[1,1]];
  function neighbors(i,visit){
    const x=i%w,z=Math.floor(i/w);
    for(const [a,b] of steps){
      if(x+a<0||x+a>=w||z+b<0||z+b>=h)continue;
      const next=i+a+b*w;
      if(pass(next)&&(!(a&&b)||pass(i+a)&&pass(i+b*w)))visit(next,a&&b?Math.SQRT2:1);
    }
  }
  function nearest(x,z,allowed){
    let best=-1,cost=Infinity;
    for(let i=0;i<surface.length;i++){
      if(!pass(i))continue;
      const [a,b]=pos(i),d=(x-a)**2+(z-b)**2;
      if(d<cost&&allowed(i)){best=i;cost=d;}
    }
    return best;
  }
  const sh=Array.isArray(source.spawnHint)?source.spawnHint:[-3.62,3.58];
  const entryRoom=source.rooms.find(r=>r.id==='entry')||source.rooms.find(r=>r.zone==='public')||source.rooms[0];
  let spawn=nearest(sh[0],sh[1],i=>entryRoom?source.rooms[roomAt[i]-1]?.id===entryRoom.id:true);
  if(spawn<0)spawn=nearest(sh[0],sh[1],()=>true);
  if(spawn<0){
    for(let i=0;i<surface.length;i++){if(surface[i]){spawn=i;solid[i]=0;break;}}
  }
  if(spawn<0)throw new Error('The entry has no walkable floor');
  const reachable=new Uint8Array(w*h), queue=[spawn];
  reachable[spawn]=1;
  for(let k=0;k<queue.length;k++)neighbors(queue[k],next=>{
    if(!reachable[next]){reachable[next]=1;queue.push(next);}
  });
  const straight=(a,b)=>{
    const distance=Math.hypot(a[0]-b[0],a[1]-b[1]),n=Math.max(1,Math.ceil(distance/(cell*.24)));
    let prev=index(...a);
    for(let s=0;s<=n;s++){
      const f=s/n,i=index(a[0]+(b[0]-a[0])*f,a[1]+(b[1]-a[1])*f);
      if(!pass(i))return false;
      const dx=i%w-prev%w;
      if(dx&&Math.floor(i/w)!==Math.floor(prev/w)&&(!pass(prev+dx)||!pass(i-dx)))return false;
      prev=i;
    }
    return true;
  };
  function path(start,goal){
    const startIndex=index(...start);
    const from=reachable[startIndex]?startIndex:nearest(start[0],start[1],i=>reachable[i]&&straight(start,pos(i)));
    if(from<0||goal<0)return null;
    const stack=[from], prev=new Int32Array(w*h).fill(-1);prev[from]=from;
    for(let k=0;k<stack.length&&prev[goal]<0;k++)neighbors(stack[k],next=>{
      if(prev[next]===-1){prev[next]=stack[k];stack.push(next);}
    });
    if(prev[goal]<0)return null;
    const raw=[];
    for(let i=goal;i!==from;i=prev[i])raw.push(pos(i));
    raw.push(pos(from),start);raw.reverse();
    const points=[start];
    for(let a=0;a<raw.length-1;){
      let b=raw.length-1;
      while(b>a+1&&!straight(raw[a],raw[b]))b--;
      points.push(raw[b]);a=b;
    }
    // Round only corners whose curve samples remain clear of walls and furniture.
    const soft=[points[0]];
    for(let i=1;i<points.length-1;i++){
      const [a,p,b]=points.slice(i-1,i+2);
      const trim=q=>{const f=Math.min(.25,.22/(Math.hypot(q[0]-p[0],q[1]-p[1])||1));return p.map((x,j)=>x+(q[j]-x)*f);};
      const u=trim(a),v=trim(b);
      const curve=[u,...[.2,.4,.6,.8].map(t=>p.map((x,j)=>(1-t)**2*u[j]+2*t*(1-t)*x+t*t*v[j])),v];
      soft.push(...(curve.slice(1).every((q,j)=>straight(curve[j],q))?curve:[p]));
    }
    soft.push(points.at(-1));
    return soft.map(([x,z])=>new T.Vector3(x,0,z));
  }
  const room=(p,old)=>{
    const match=source.rooms.find(r=>r.id===old);
    if(match&&inside(p.x,p.z,match.outline))return old;
    return source.rooms[roomAt[index(p.x,p.z)]-1]?.id||old;
  };
  const isWalkable=(x,z)=>{
    const i=index(x,z);
    return i>=0&&Boolean(reachable[i]);
  };
  const canStep=(x0,z0,x1,z1)=>isWalkable(x1,z1)&&isWalkable((x0+x1)*.5,(z0+z1)*.5);
  function moveWithSlide(posVec,dx,dz){
    const x0=posVec.x, z0=posVec.z;
    if(canStep(x0,z0,x0+dx,z0+dz)){posVec.x=x0+dx;posVec.z=z0+dz;return true;}
    if(Math.abs(dx)>1e-5&&canStep(x0,z0,x0+dx,z0)){posVec.x=x0+dx;return true;}
    if(Math.abs(dz)>1e-5&&canStep(x0,z0,x0,z0+dz)){posVec.z=z0+dz;return true;}
    return false;
  }
  const spawnVec=new T.Vector3(pos(spawn)[0],0,pos(spawn)[1]);
  function roomSpot(roomId,slotIndex=0){
    const r=source.rooms.find(x=>x.id===roomId);
    if(!r)return spawnVec.clone();
    const angle=slotIndex*2.39996;
    const radius=slotIndex===0?0:(slotIndex<4?.42:.74);
    const tx=r.center[0]+Math.cos(angle)*radius;
    const tz=r.center[1]+Math.sin(angle)*radius;
    const ridIdx=source.rooms.indexOf(r)+1;
    const cellIdx=nearest(tx,tz,i=>reachable[i]&&roomAt[i]===ridIdx);
    const fallbackIdx=cellIdx>=0?cellIdx:nearest(...r.center,i=>reachable[i]);
    if(fallbackIdx<0)return spawnVec.clone();
    const [fx,fz]=pos(fallbackIdx);
    return new T.Vector3(fx,0,fz);
  }
  function nearestWalkable(pt){
    if(!pt)return null;
    const i=nearest(pt.x,pt.z,idx=>reachable[idx]);
    if(i<0)return null;
    const [x,z]=pos(i);
    return new T.Vector3(x,0,z);
  }
  function roomSweepPath(roomId,opts={}){
    const ridIdx=source.rooms.findIndex(r=>r.id===roomId)+1;
    if(ridIdx<=0)return null;
    const mode=typeof opts==='string'?opts:(opts?.mode||'zigzag');
    const laneStep=Number(opts?.laneStep||(mode==='edge'?0.36:0.56));
    let minC=w,maxC=-1,minR=h,maxR=-1;
    const cellOk=(c,r)=>c>=0&&c<w&&r>=0&&r<h&&reachable[r*w+c]&&roomAt[r*w+c]===ridIdx;
    for(let r=0;r<h;r++)for(let c=0;c<w;c++){
      if(cellOk(c,r)){
        if(c<minC)minC=c; if(c>maxC)maxC=c;
        if(r<minR)minR=r; if(r>maxR)maxR=r;
      }
    }
    if(maxC<minC||maxR<minR)return null;
    const out=[];
    const pushPt=pt=>{
      if(!pt)return;
      const prev=out.at(-1);
      if(prev&&Math.hypot(pt[0]-prev[0],pt[1]-prev[1])<0.08)return;
      out.push(pt);
    };
    const appendConnected=pt=>{
      if(!pt)return;
      const prev=out.at(-1);
      if(prev&&!straight(prev,pt)){
        const goalIdx=nearest(pt[0],pt[1],i=>reachable[i]);
        const bridge=goalIdx>=0?path(prev,goalIdx):null;
        if(bridge&&bridge.length>2){
          for(let k=1;k<bridge.length-1;k++)pushPt([bridge[k].x,bridge[k].z]);
        }
      }
      pushPt(pt);
    };
    if(mode==='edge'){
      const spanC=Math.max(1,maxC-minC), spanR=Math.max(1,maxR-minR);
      const strideC=Math.max(2,Math.ceil(spanC/10));
      const strideR=Math.max(2,Math.ceil(spanR/10));
      const perim=[];
      for(let c=minC;c<=maxC;c+=strideC){
        for(let r=minR;r<=maxR;r++)if(cellOk(c,r)){perim.push(pos(r*w+c));break;}
      }
      for(let r=minR;r<=maxR;r+=strideR){
        for(let c=maxC;c>=minC;c--)if(cellOk(c,r)){perim.push(pos(r*w+c));break;}
      }
      for(let c=maxC;c>=minC;c-=strideC){
        for(let r=maxR;r>=minR;r--)if(cellOk(c,r)){perim.push(pos(r*w+c));break;}
      }
      for(let r=maxR;r>=minR;r-=strideR){
        for(let c=minC;c<=maxC;c++)if(cellOk(c,r)){perim.push(pos(r*w+c));break;}
      }
      for(const pt of perim){
        const prev=out.at(-1);
        if(prev&&Math.hypot(pt[0]-prev[0],pt[1]-prev[1])<0.18)continue;
        appendConnected(pt);
        if(out.length>=48)break;
      }
    }else{
      const horiz=(maxC-minC)>=(maxR-minR);
      const crossSpan=horiz?(maxR-minR):(maxC-minC);
      let stride=Math.max(4,Math.round(laneStep/cell));
      if(crossSpan/stride>13)stride=Math.max(stride,Math.ceil(crossSpan/13));
      const lo=horiz?minR:minC;
      const hi=horiz?maxR:maxC;
      let laneIdx=0;
      for(let cross=lo;cross<=hi;cross+=stride){
        const runs=[];
        const aLo=horiz?minC:minR;
        const aHi=horiz?maxC:maxR;
        let startA=-1;
        for(let a=aLo;a<=aHi+1;a++){
          const ok=a<=aHi&&(horiz?cellOk(a,cross):cellOk(cross,a));
          if(ok&&startA<0)startA=a;
          else if(!ok&&startA>=0){
            if(a-startA>=2)runs.push([startA,a-1]);
            startA=-1;
          }
        }
        if(!runs.length)continue;
        const rev=laneIdx%2===1;
        if(rev)runs.reverse();
        for(const [r0,r1] of runs){
          const p0=horiz?pos(cross*w+(rev?r1:r0)):pos((rev?r1:r0)*w+cross);
          const p1=horiz?pos(cross*w+(rev?r0:r1)):pos((rev?r0:r1)*w+cross);
          appendConnected(p0);
          appendConnected(p1);
          if(out.length>=64)break;
        }
        laneIdx++;
        if(out.length>=64)break;
      }
    }
    if(out.length<2)return null;
    return out.map(([x,z])=>new T.Vector3(x,0,z));
  }
  return {
    spawn:spawnVec,
    room,
    isWalkable,
    moveWithSlide,
    nearestWalkable,
    roomSpot,
    roomSweepPath,
    roomPath(start,id){
      const r=source.rooms.find(r=>r.id===id);
      if(!r)return null;
      return path([start.x,start.z],nearest(...r.center,i=>reachable[i]&&source.rooms[roomAt[i]-1]?.id===id));
    },
    pointPath(start,hit){
      if(!surface[index(hit.x,hit.z)])return null;
      const goal=nearest(hit.x,hit.z,i=>reachable[i]);
      if(goal<0||Math.hypot(hit.x-pos(goal)[0],hit.z-pos(goal)[1])>.58)return null;
      return path([start.x,start.z],goal);
    }
  };
};
