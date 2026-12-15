'use strict';
window.createRoomWalker=(T,source,home)=>{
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
  for(const room of source.rooms)for(const part of room.meshes){
    if(part.kind==='floor')continue;
    for(let i=0;i<part.i.length;i+=3){
      const tri=part.i.slice(i,i+3).map(v=>part.p.slice(v*3,v*3+3));
      const p=clip(clip(tri,.018,1),1.69,-1).map(v=>[v[0],v[2]]);
      raster(p,clearance,k=>{solid[k]=1;});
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
  const spawn=nearest(-3.62,3.58,i=>source.rooms[roomAt[i]-1]?.id==='entry');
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
  const sharedSphere=new T.SphereGeometry(1,12,8);
  const sharedShadowGeo=new T.CircleGeometry(.23,24);
  const sharedRingGeo=new T.RingGeometry(.20,.245,28);
  const sharedHitGeo=new T.CylinderGeometry(.24,.24,1.65,10);
  const stdMat=c=>new T.MeshStandardMaterial({color:c,roughness:.86});
  const skinMat=stdMat('#c48b64'), trousersMat=stdMat('#39424b'), shoesMat=stdMat('#20252b'), hairMat=stdMat('#443228');
  const shadowMat=new T.MeshBasicMaterial({color:'#344943',transparent:true,opacity:.22,depthWrite:false});
  const hitMat=new T.MeshBasicMaterial({visible:false});

  const makePart=(parent,x,y,z,a,b,c,material)=>{
    const node=new T.Mesh(sharedSphere,material);
    node.position.set(x,y,z);
    node.scale.set(a,b,c);
    node.matrixAutoUpdate=false;
    node.updateMatrix();
    parent.add(node);
    return node;
  };
  const makeLimb=(parent,x,y,length,r,material,foot,arm)=>{
    const g=new T.Group();g.position.set(x,y,0);parent.add(g);
    makePart(g,0,-length*.48,0,r,length*.53,r,material);
    makePart(g,0,-length,arm?0:.038,arm?.032:.05,arm?.056:.045,arm?.035:.09,foot);
    return g;
  };
  const drawBadgeTexture=(name,accentHex)=>{
    const cvs=document.createElement('canvas');
    cvs.width=256;cvs.height=72;
    const ctx=cvs.getContext('2d');
    if(ctx){
      ctx.clearRect(0,0,256,72);
      ctx.fillStyle='rgba(16, 26, 38, 0.80)';
      ctx.beginPath();
      if(ctx.roundRect)ctx.roundRect(18,12,220,48,24);
      else ctx.rect(18,12,220,48);
      ctx.fill();
      ctx.strokeStyle='rgba(255, 255, 255, 0.28)';
      ctx.lineWidth=2;
      ctx.stroke();
      ctx.fillStyle=accentHex||'#38bdf8';
      ctx.beginPath();
      ctx.arc(46,36,8,0,Math.PI*2);
      ctx.fill();
      ctx.fillStyle='#ffffff';
      ctx.font='600 26px -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif';
      ctx.textBaseline='middle';
      ctx.textAlign='left';
      ctx.fillText(String(name||'?').slice(0,5),64,37);
    }
    const tex=new T.CanvasTexture(cvs);
    tex.colorSpace=T.SRGBColorSpace;
    return tex;
  };

  function createResident({id,name,colorHex='#2d6bc4'}={}){
    const avatar=new T.Group();
    avatar.name=`resident-${id||name||'member'}`;
    home.add(avatar);

    const coatMat=stdMat(colorHex);
    const body=new T.Group();avatar.add(body);
    makePart(body,0,1.12,0,.143,.255,.105,coatMat);
    makePart(body,0,1.369,0,.048,.073,.052,skinMat);
    makePart(body,0,1.485,.01,.092,.122,.091,skinMat);
    makePart(body,0,1.553,-.013,.095,.076,.091,hairMat);
    const legs=[
      makeLimb(body,-.067,.83,.76,.056,trousersMat,shoesMat,false),
      makeLimb(body,.067,.83,.76,.056,trousersMat,shoesMat,false)
    ];
    const arms=[
      makeLimb(body,-.163,1.26,.48,.037,coatMat,skinMat,true),
      makeLimb(body,.163,1.26,.48,.037,coatMat,skinMat,true)
    ];

    const shadow=new T.Mesh(sharedShadowGeo,shadowMat);
    shadow.rotation.x=-Math.PI/2;shadow.position.y=.021;avatar.add(shadow);

    const ringMat=new T.MeshBasicMaterial({color:colorHex,transparent:true,opacity:.32,depthWrite:false});
    const ring=new T.Mesh(sharedRingGeo,ringMat);
    ring.rotation.x=-Math.PI/2;ring.position.y=.023;avatar.add(ring);

    const hitMesh=new T.Mesh(sharedHitGeo,hitMat);
    hitMesh.position.y=.84;
    hitMesh.userData={memberId:id};
    avatar.add(hitMesh);

    let badgeTex=drawBadgeTexture(name,colorHex);
    const badgeMat=new T.SpriteMaterial({map:badgeTex,transparent:true,depthTest:false,depthWrite:false});
    const badge=new T.Sprite(badgeMat);
    badge.position.set(0,1.86,0);
    badge.scale.set(.68,.19,1);
    badge.renderOrder=12;
    avatar.add(badge);

    let curName=name, curColor=colorHex, curActive=false;
    return {
      avatar,
      hitMesh,
      setActive(on){
        curActive=Boolean(on);
        ringMat.color.set(curActive?'#ffffff':curColor);
        ringMat.opacity=curActive?.94:.28;
        ring.scale.setScalar(curActive?1.16:1);
        badgeMat.opacity=curActive?1:.82;
      },
      setIdentity(nextName,nextColor){
        if(nextColor&&nextColor!==curColor){
          curColor=nextColor;
          coatMat.color.set(nextColor);
          if(!curActive)ringMat.color.set(nextColor);
        }
        if(nextName!==curName||(nextColor&&nextColor!==curColor)){
          curName=nextName;
          const old=badgeTex;
          badgeTex=drawBadgeTexture(nextName,curColor);
          badgeMat.map=badgeTex;
          badgeMat.needsUpdate=true;
          old.dispose();
        }
      },
      stride(distance,amount){
        const stride=Math.sin(distance*10.4)*amount;
        body.position.y=Math.abs(stride)*.024;
        body.rotation.z=stride*-.032;
        legs.forEach((g,i)=>{g.rotation.x=stride*(i?-.49:.49);});
        arms.forEach((g,i)=>{g.rotation.x=stride*(i?.41:-.41);});
        ring.scale.setScalar((curActive?1.16:1)+Math.abs(stride)*.08);
      },
      dispose(){
        home.remove(avatar);
        coatMat.dispose();
        ringMat.dispose();
        badgeMat.dispose();
        badgeTex.dispose();
      }
    };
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
  return {
    spawn:spawnVec,
    room,
    isWalkable,
    moveWithSlide,
    roomSpot,
    createResident,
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
