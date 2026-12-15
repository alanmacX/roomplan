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
  const sharedSphere=new T.SphereGeometry(1,18,14);
  const sharedTorsoGeo=new T.CapsuleGeometry(.115,.25,8,16);
  const sharedCollarGeo=new T.CylinderGeometry(.066,.086,.046,16);
  const sharedBeltGeo=new T.CylinderGeometry(.125,.127,.044,16);
  const sharedNeckGeo=new T.CylinderGeometry(.040,.045,.075,14);
  const sharedArmGeo=new T.CapsuleGeometry(.035,.31,6,12);
  const sharedLegGeo=new T.CapsuleGeometry(.047,.49,6,12);
  const sharedSoleGeo=new T.CapsuleGeometry(.046,.065,5,10);
  const sharedShadowGeo=new T.CircleGeometry(.24,28);
  const sharedRingGeo=new T.RingGeometry(.21,.255,32);
  const sharedHitGeo=new T.CylinderGeometry(.25,.25,1.72,12);

  const stdMat=(c,roughness=.78)=>new T.MeshStandardMaterial({color:c,roughness});
  const skinMat=stdMat('#e5b895',.76);
  const collarMat=stdMat('#f2f5f9',.70);
  const beltMat=stdMat('#242b33',.68);
  const trousersMat=stdMat('#343d48',.84);
  const shoesMat=stdMat('#1f252c',.72);
  const soleMat=stdMat('#edf1f6',.65);
  const eyeMat=stdMat('#191f26',.35);
  const hairDarkMat=stdMat('#2a201b',.82);
  const hairChestnutMat=stdMat('#472b20',.80);
  const hairSilverMat=stdMat('#c8ced7',.78);
  const shadowMat=new T.MeshBasicMaterial({color:'#1e293b',transparent:true,opacity:.20,depthWrite:false});
  const hitMat=new T.MeshBasicMaterial({visible:false});

  const makeMesh=(parent,geo,x,y,z,sx,sy,sz,material,rx=0,ry=0,rz=0)=>{
    const node=new T.Mesh(geo,material);
    node.position.set(x,y,z);
    node.scale.set(sx,sy,sz);
    if(rx||ry||rz)node.rotation.set(rx,ry,rz);
    node.matrixAutoUpdate=false;
    node.updateMatrix();
    parent.add(node);
    return node;
  };
  const makePart=(parent,x,y,z,a,b,c,material,rx=0)=>makeMesh(parent,sharedSphere,x,y,z,a,b,c,material,rx,0,0);

  const resolveResidentStyle=(id,name,roleTag)=>{
    const key=String(id||'').toLowerCase();
    const label=String(name||'');
    if(roleTag==='elder'||key==='grandma'||label.includes('奶'))return 'grandma';
    if(roleTag==='child'||key==='son'||label.includes('儿'))return 'son';
    if(key==='mom'||label.includes('妈'))return 'mom';
    return 'dad';
  };

  const buildHair=(parent,style)=>{
    if(style==='grandma'){
      makePart(parent,0,1.520,-.012,.113,.092,.110,hairSilverMat);
      makePart(parent,-.094,1.482,-.008,.030,.056,.066,hairSilverMat);
      makePart(parent,.094,1.482,-.008,.030,.056,.066,hairSilverMat);
      makePart(parent,0,1.460,-.074,.095,.058,.044,hairSilverMat);
      makePart(parent,0,1.515,-.116,.048,.044,.044,hairSilverMat);
      return;
    }
    if(style==='mom'){
      makePart(parent,0,1.522,-.012,.114,.094,.112,hairChestnutMat);
      makePart(parent,-.092,1.452,-.008,.033,.086,.074,hairChestnutMat);
      makePart(parent,.092,1.452,-.008,.033,.086,.074,hairChestnutMat);
      makePart(parent,0,1.434,-.082,.098,.078,.046,hairChestnutMat);
      makePart(parent,0,1.445,-.124,.044,.040,.040,hairChestnutMat);
      return;
    }
    if(style==='son'){
      makePart(parent,0,1.522,-.006,.114,.092,.112,hairDarkMat);
      makePart(parent,0,1.542,.066,.094,.034,.048,hairDarkMat,.18);
      makePart(parent,-.092,1.488,-.008,.026,.048,.058,hairDarkMat);
      makePart(parent,.092,1.488,-.008,.026,.048,.058,hairDarkMat);
      makePart(parent,0,1.468,-.078,.096,.058,.045,hairDarkMat);
      return;
    }
    // dad (clean sculpted short hair)
    makePart(parent,0,1.525,-.008,.111,.088,.108,hairDarkMat);
    makePart(parent,.012,1.564,.052,.076,.032,.044,hairDarkMat,-.12);
    makePart(parent,-.092,1.488,-.010,.025,.050,.056,hairDarkMat);
    makePart(parent,.092,1.488,-.010,.025,.050,.056,hairDarkMat);
    makePart(parent,0,1.466,-.078,.094,.056,.042,hairDarkMat);
  };

  const makeArm=(parent,x,coatMaterial)=>{
    const side=Math.sign(x)||1;
    const g=new T.Group();
    g.position.set(x,1.24,0);
    g.rotation.z=side*.07;
    parent.add(g);
    makePart(g,0,-.01,0,.045,.045,.045,coatMaterial);
    makeMesh(g,sharedArmGeo,0,-.20,0,1,1,1,coatMaterial);
    makePart(g,0,-.415,.006,.034,.040,.034,skinMat);
    return g;
  };
  const makeLeg=(parent,x)=>{
    const g=new T.Group();
    g.position.set(x,.76,0);
    parent.add(g);
    makeMesh(g,sharedLegGeo,0,-.34,0,1,1,1,trousersMat);
    makePart(g,0,-.695,.026,.050,.040,.086,shoesMat);
    makeMesh(g,sharedSoleGeo,0,-.735,.026,1.04,1,.36,soleMat,Math.PI/2,0,0);
    return g;
  };

  const drawBadgeTexture=(name,accentHex)=>{
    const cvs=document.createElement('canvas');
    cvs.width=240;cvs.height=68;
    const ctx=cvs.getContext('2d');
    if(ctx){
      ctx.clearRect(0,0,240,68);
      ctx.fillStyle='rgba(15, 24, 36, 0.78)';
      ctx.beginPath();
      if(ctx.roundRect)ctx.roundRect(16,10,208,48,24);
      else ctx.rect(16,10,208,48);
      ctx.fill();
      ctx.strokeStyle='rgba(255, 255, 255, 0.24)';
      ctx.lineWidth=1.8;
      ctx.stroke();
      ctx.fillStyle=accentHex||'#38bdf8';
      ctx.beginPath();
      ctx.arc(44,34,7.5,0,Math.PI*2);
      ctx.fill();
      ctx.fillStyle='#ffffff';
      ctx.font='600 25px -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif';
      ctx.textBaseline='middle';
      ctx.textAlign='left';
      ctx.fillText(String(name||'?').slice(0,5),62,35);
    }
    const tex=new T.CanvasTexture(cvs);
    tex.colorSpace=T.SRGBColorSpace;
    return tex;
  };

  function createResident({id,name,colorHex='#2d6bc4',roleTag='adult'}={}){
    const avatar=new T.Group();
    avatar.name=`resident-${id||name||'member'}`;
    home.add(avatar);

    const style=resolveResidentStyle(id,name,roleTag);
    const heightScale=style==='son'?.90:(style==='grandma'?.95:(style==='mom'?.97:1.02));

    const coatMat=stdMat(colorHex,.74);
    const body=new T.Group();
    body.scale.setScalar(heightScale);
    avatar.add(body);

    // Tailored torso, collar & waistband
    makeMesh(body,sharedTorsoGeo,0,1.04,0,1.10,1,.78,coatMat);
    makeMesh(body,sharedBeltGeo,0,.79,0,1.02,1,.76,beltMat);
    makeMesh(body,sharedCollarGeo,0,1.275,.006,1,1,.92,collarMat);

    // Neck, head, subtle front eyes & per-member sculpted hair
    makeMesh(body,sharedNeckGeo,0,1.335,.004,1,1,1,skinMat);
    makePart(body,0,1.465,.008,.106,.118,.104,skinMat);
    makePart(body,-.104,1.458,.002,.014,.024,.016,skinMat);
    makePart(body,.104,1.458,.002,.014,.024,.016,skinMat);
    makePart(body,-.036,1.462,.105,.011,.014,.009,eyeMat);
    makePart(body,.036,1.462,.105,.011,.014,.009,eyeMat);
    buildHair(body,style);

    const legs=[makeLeg(body,-.068),makeLeg(body,.068)];
    const arms=[makeArm(body,-.168,coatMat),makeArm(body,.168,coatMat)];

    const shadow=new T.Mesh(sharedShadowGeo,shadowMat);
    shadow.rotation.x=-Math.PI/2;shadow.position.y=.021;avatar.add(shadow);

    const ringMat=new T.MeshBasicMaterial({color:colorHex,transparent:true,opacity:.32,depthWrite:false});
    const ring=new T.Mesh(sharedRingGeo,ringMat);
    ring.rotation.x=-Math.PI/2;ring.position.y=.023;avatar.add(ring);

    const hitMesh=new T.Mesh(sharedHitGeo,hitMat);
    hitMesh.position.y=.86*heightScale;
    hitMesh.userData={memberId:id};
    avatar.add(hitMesh);

    let badgeTex=drawBadgeTexture(name,colorHex);
    const badgeMat=new T.SpriteMaterial({map:badgeTex,transparent:true,depthTest:false,depthWrite:false});
    const badge=new T.Sprite(badgeMat);
    badge.position.set(0,1.82*heightScale,0);
    badge.scale.set(.64,.18,1);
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
        badgeMat.opacity=curActive?1:.84;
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
        body.position.y=Math.abs(stride)*.022*heightScale;
        body.rotation.z=stride*-.028;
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
