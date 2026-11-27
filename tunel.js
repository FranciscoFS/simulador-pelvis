// Todas las posiciones y longitudes geométricas están en LPS, en milímetros.
export const DIAMETER = 7.3;
const names = {hip_left:"Coxal izquierdo", hip_right:"Coxal derecho", sacro_completo:"Sacro con S1"};
const COLORS = [
    {line:"#6df7ed", fill:"rgba(23,213,214,0.30)"},
    {line:"#c6a3ff", fill:"rgba(162,120,255,0.26)"},
    {line:"#8ce8a4", fill:"rgba(96,214,140,0.26)"},
    {line:"#8fb8ff", fill:"rgba(110,160,255,0.26)"}
];
const STEEL_FILL = "rgba(228,236,241,0.34)";
const OUTSIDE_LINE = "#ff5a5a";
const HEAD_LENGTH = 5;
const add = (a,b) => a.map((v,i)=>v+b[i]);
const sub = (a,b) => a.map((v,i)=>v-b[i]);
const scale = (a,k) => a.map(v=>v*k);
const dot = (a,b) => a.reduce((s,v,i)=>s+v*b[i],0);
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit = a => scale(a,1/Math.hypot(...a));
const radians = Math.PI/180;
const $ = id => document.getElementById(id);

function localFrame(axis) {
    const ref = Math.abs(axis[2]) < 0.98 ? [0,0,1] : [0,1,0];
    const vertical = unit(sub(ref,scale(axis,dot(ref,axis))));
    return {horizontal:cross(vertical,axis),vertical};
}

function ring(center,radial,radius) {
    const points=[];
    for(let i=0;i<48;i++){
        const t=i*2*Math.PI/48;
        points.push(add(center,scale(add(scale(radial.horizontal,Math.cos(t)),scale(radial.vertical,Math.sin(t))),radius)));
    }
    return points;
}

export function tunnelShape(entry, normal, length, turn, tilt, diameter=DIAMETER) {
    const {horizontal,vertical} = localFrame(normal);
    const a=turn*radians, e=tilt*radians;
    const axis=add(scale(add(scale(normal,Math.cos(a)),scale(horizontal,Math.sin(a))),Math.cos(e)),scale(vertical,Math.sin(e)));
    const tip=add(entry,scale(axis,length));
    const radial=localFrame(axis);
    const radius=diameter/2;
    return {entry,tip,axis,radial,radius,length,startRing:ring(entry,radial,radius),endRing:ring(tip,radial,radius)};
}

export function screwShape(shape, diameter) {
    const {entry,axis,radial,radius,length} = shape;
    const cone=Math.max(radius*1.8,2.2);
    const core=add(shape.tip,scale(axis,-cone));
    const usable=Math.max(length-cone,1);
    const turns=Math.min(14,Math.max(3,Math.round(usable/Math.max(diameter*0.6,1.6))));
    const pitch=usable/turns;
    const thread=[];
    for(let i=0;i<=turns*16;i++){
        const theta=2*Math.PI*i/16;
        const center=add(entry,scale(axis,pitch*i/16));
        thread.push(add(center,scale(add(scale(radial.horizontal,Math.cos(theta)),scale(radial.vertical,Math.sin(theta))),radius*1.18)));
    }
    return {
        cone,core,
        head:ring(add(entry,scale(axis,-HEAD_LENGTH)),radial,radius*1.9).concat(ring(entry,radial,radius*1.9)),
        coneRing:ring(core,radial,radius),
        thread
    };
}

export function boneIndex(meshes,cell=5) {
    const entries=Object.values(meshes);
    const low=[Infinity,Infinity,Infinity], high=[-Infinity,-Infinity,-Infinity];
    for(const {positions} of entries){
        for(let i=0;i<positions.length;i+=3) for(let k=0;k<3;k++){
            const value=positions[i+k];
            if(value<low[k]) low[k]=value;
            if(value>high[k]) high[k]=value;
        }
    }
    const dims=low.map((v,k)=>Math.max(1,Math.ceil((high[k]-v)/cell)));
    const cellOf=(value,k)=>Math.min(dims[k]-1,Math.max(0,Math.floor((value-low[k])/cell)));
    const slot=(x,y,z)=>x+dims[0]*(y+dims[1]*z);
    const cells=new Map();
    const stamps=entries.map(({indices})=>new Int32Array(indices.length/3).fill(-1));
    entries.forEach(({positions,indices},mesh)=>{
        for(let t=0;t<indices.length;t+=3){
            let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity,z1=-Infinity;
            for(let j=0;j<3;j++){
                const p=3*indices[t+j];
                const x=positions[p],y=positions[p+1],z=positions[p+2];
                if(x<x0)x0=x; if(x>x1)x1=x;
                if(y<y0)y0=y; if(y>y1)y1=y;
                if(z<z0)z0=z; if(z>z1)z1=z;
            }
            const range=[cellOf(x0,0),cellOf(x1,0),cellOf(y0,1),cellOf(y1,1),cellOf(z0,2),cellOf(z1,2)];
            const packed=mesh*1e6+t/3;
            for(let z=range[4];z<=range[5];z++) for(let y=range[2];y<=range[3];y++) for(let x=range[0];x<=range[1];x++){
                const list=cells.get(slot(x,y,z));
                if(list) list.push(packed); else cells.set(slot(x,y,z),[packed]);
            }
        }
    });
    let query=0;
    function crosses(px,py,pz,{positions,indices},tri) {
        const a=3*indices[3*tri], b=3*indices[3*tri+1], c=3*indices[3*tri+2];
        const ax=positions[a], ay=positions[a+1], az=positions[a+2];
        const ux=positions[b]-ax, uy=positions[b+1]-ay, uz=positions[b+2]-az;
        const vx=positions[c]-ax, vy=positions[c+1]-ay, vz=positions[c+2]-az;
        const det=uy*(-vz)+uz*vy;
        if(Math.abs(det)<1e-12) return false;
        const tx=px-ax, ty=py-ay, tz=pz-az;
        const u=(ty*(-vz)+tz*vy)/det;
        if(u<0 || u>1) return false;
        const qx=ty*uz-tz*uy, qy=tz*ux-tx*uz, qz=tx*uy-ty*ux;
        const v=qx/det;
        if(v<0 || u+v>1) return false;
        return (vx*qx+vy*qy+vz*qz)/det>0;
    }
    return function inside(point) {
        const [px,py,pz]=point;
        if(px<low[0] || py<low[1] || pz<low[2] || px>high[0] || py>high[1] || pz>high[2]) return false;
        const cx=cellOf(px,0), cy=cellOf(py,1), cz=cellOf(pz,2);
        query++;
        const parity=[0,0,0];
        for(let x=cx;x<dims[0];x++){
            const list=cells.get(slot(x,cy,cz));
            if(!list) continue;
            for(const packed of list){
                const mesh=Math.floor(packed/1e6), tri=packed-mesh*1e6;
                if(stamps[mesh][tri]===query) continue;
                stamps[mesh][tri]=query;
                if(crosses(px,py,pz,entries[mesh],tri)) parity[mesh]^=1;
            }
        }
        return Boolean(parity[0]|parity[1]|parity[2]);
    };
}

function tunnelBands(shape,inside,bodyEnd) {
    const {entry,axis,radial,radius}=shape;
    const at=s=>add(entry,scale(axis,s));
    const offset=(center,theta,r)=>add(center,scale(add(scale(radial.horizontal,Math.cos(theta)),scale(radial.vertical,Math.sin(theta))),r));
    function outside(s) {
        const center=at(s);
        if(!inside(center)) return true;
        for(let i=0;i<8;i++) if(!inside(offset(center,i*Math.PI/4,radius*0.98))) return true;
        return false;
    }
    const start=Math.min(radius,bodyEnd/2);
    const step=Math.max(0.75,bodyEnd/60);
    const intervals=[];
    let open=null;
    for(let s=start;;s+=step){
        const end=Math.min(s,bodyEnd);
        const current=outside(end);
        if(current && open===null) open=end;
        if(!current && open!==null){ intervals.push([open,end]); open=null; }
        if(end>=bodyEnd) break;
    }
    if(open!==null) intervals.push([open,bodyEnd]);
    const outsideAt=s=>intervals.some(([a,b])=>s>=a && s<=b);
    return {intervals, end:bodyEnd, outsideAt, outside:intervals.length>0};
}

export function viewportCamera(view,center,sid,field,w,h) {
    const source=add(center,scale(view.source,sid));
    const pixels=Math.min(w,h)/(2*field);
    function ray(x,y) {
        const delta=add(scale(view.right,(x-w/2)/pixels),scale(view.up,(h/2-y)/pixels));
        return {source,dir:unit(sub(delta,scale(view.source,sid)))};
    }
    function project(point) {
        const d=sub(point,center);
        const k=pixels*sid/(sid-dot(d,view.source));
        return [w/2+k*dot(d,view.right),h/2-k*dot(d,view.up)];
    }
    function atDepth(x,y,point) {
        const {dir}=ray(x,y);
        return add(source,scale(dir,dot(sub(point,source),view.source)/dot(dir,view.source)));
    }
    return {ray,project,atDepth};
}

export function pickSurface(ray, meshes) {
    const [dx,dy,dz]=ray.dir, [sx,sy,sz]=ray.source;
    let closest=Infinity, hit=null;
    for(const [name,{positions,indices}] of meshes){
        for(let i=0;i<indices.length;i+=3){
            const a=3*indices[i], b=3*indices[i+1], c=3*indices[i+2];
            const ax=positions[a], ay=positions[a+1], az=positions[a+2];
            const ux=positions[b]-ax, uy=positions[b+1]-ay, uz=positions[b+2]-az;
            const vx=positions[c]-ax, vy=positions[c+1]-ay, vz=positions[c+2]-az;
            const px=dy*vz-dz*vy, py=dz*vx-dx*vz, pz=dx*vy-dy*vx;
            const det=ux*px+uy*py+uz*pz;
            if(Math.abs(det)<1e-9) continue;
            const tx=sx-ax, ty=sy-ay, tz=sz-az;
            const u=(tx*px+ty*py+tz*pz)/det;
            if(u<0 || u>1) continue;
            const qx=ty*uz-tz*uy, qy=tz*ux-tx*uz, qz=tx*uy-ty*ux;
            const v=(dx*qx+dy*qy+dz*qz)/det;
            if(v<0 || u+v>1) continue;
            const t=(vx*qx+vy*qy+vz*qz)/det;
            if(t<=0 || t>=closest) continue;
            closest=t;
            const face=unit([uy*vz-uz*vy,uz*vx-ux*vz,ux*vy-uy*vx]);
            hit={name,entry:add(ray.source,scale(ray.dir,t)),normal:dot(face,ray.dir)>0?face:scale(face,-1)};
        }
    }
    return hit;
}

function outline(points) {
    const sorted=points.slice().sort((a,b)=>a[0]-b[0] || a[1]-b[1]);
    function half(list){
        const chain=[];
        for(const p of list){
            while(chain.length>=2){
                const a=chain.at(-2),b=chain.at(-1);
                if((b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0])>0) break;
                chain.pop();
            }
            chain.push(p);
        }
        chain.pop();
        return chain;
    }
    return half(sorted).concat(half(sorted.reverse()));
}

function polygon(ctx,points){
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for(const p of points.slice(1)) ctx.lineTo(...p);
    ctx.closePath();
}

const decimal = value => String(value).replace(".",",");

export function createTunnelEditor(meshes,cameraFor,sliceImage,hooks={}) {
    const length=$("t-length"), turn=$("t-turn"), tilt=$("t-tilt"), diameter=$("t-diameter"), screwBox=$("t-screw");
    const info=$("tunnel-info"), pick=$("pick-entry"), topPick=$("top-pick-entry"), moveEntry=$("move-entry");
    const depth=$("mpr-depth"), offset=$("mpr-offset"), field=$("mpr-field");
    const axialCanvas=$("mpr-axial"), longCanvas=$("mpr-long");
    const tunnels=[];
    let active=null, picking=null, drag=null, created=0, listKey="", removed=null;
    const overlays=new Map();
    for(const id of ["model","rx"]){
        const layer=document.createElement("canvas");
        layer.className="tunnel-overlay";
        layer.setAttribute("aria-hidden","true");
        $(id).after(layer);
        overlays.set($(id),layer);
    }
    const geometry = tunnel => tunnelShape(tunnel.entry,tunnel.normal,tunnel.length,tunnel.turn,tunnel.tilt,tunnel.diameter);
    let boneInside=null;
    const analyses=new WeakMap();
    function analysis(tunnel){
        const shape=geometry(tunnel);
        const parts=tunnel.screw?screwShape(shape,tunnel.diameter):null;
        const bodyEnd=Math.max(1,parts?shape.length-parts.cone:shape.length);
        const key=[...tunnel.entry,...tunnel.normal,tunnel.length,tunnel.turn,tunnel.tilt,tunnel.diameter,tunnel.screw].join(",")+"|"+bodyEnd;
        const cached=analyses.get(tunnel);
        if(cached?.key===key) return cached;
        boneInside ??= boneIndex(meshes);
        const bands=tunnelBands(shape,boneInside,bodyEnd);
        const outsideTip=parts?!boneInside(shape.tip):false;
        const result={key,...bands,outsideTip,outside:bands.outside||outsideTip};
        analyses.set(tunnel,result);
        return result;
    }

    function drawTunnel(ctx,camera,tunnel,focused){
        const shape=geometry(tunnel), parts=tunnel.screw?screwShape(shape,tunnel.diameter):null;
        const bands=analysis(tunnel);
        const {project}=camera;
        const at=s=>add(shape.entry,scale(shape.axis,s));
        const section=s=>ring(at(s),shape.radial,shape.radius).map(project);
        polygon(ctx,outline(section(0).concat(section(bands.end))));
        ctx.fillStyle=parts?STEEL_FILL:tunnel.color.fill;
        ctx.fill();
        ctx.strokeStyle=tunnel.color.line;ctx.lineWidth=focused?1.6:1;ctx.stroke();
        ctx.lineWidth=1;
        for(const s of [0,bands.end]){polygon(ctx,section(s));ctx.stroke();}
        if(bands.intervals.length){
            ctx.strokeStyle=OUTSIDE_LINE;
            for(const [a,b] of bands.intervals){
                ctx.lineWidth=2.1;polygon(ctx,outline(section(a).concat(section(b))));ctx.stroke();
                ctx.lineWidth=1;
                for(const s of [a,b]){polygon(ctx,section(s));ctx.stroke();}
            }
        }
        if(parts){
            ctx.strokeStyle=tunnel.color.line;ctx.lineWidth=focused?1.6:1;
            polygon(ctx,outline(parts.head.map(project)));
            ctx.fillStyle=STEEL_FILL;ctx.fill();ctx.stroke();
            const usable=Math.max(shape.length-parts.cone,1);
            const thread=parts.thread.map(project);
            ctx.lineWidth=1;
            for(let i=1;i<thread.length;i++){
                ctx.strokeStyle=bands.outsideAt(usable*(i-0.5)/(thread.length-1))?OUTSIDE_LINE:tunnel.color.line;
                ctx.beginPath();ctx.moveTo(...thread[i-1]);ctx.lineTo(...thread[i]);ctx.stroke();
            }
            const tip=project(shape.tip);
            ctx.strokeStyle=bands.outsideTip?OUTSIDE_LINE:tunnel.color.line;
            for(const p of parts.coneRing.filter((_,i)=>i%12===0).map(project)){
                ctx.beginPath();ctx.moveTo(...p);ctx.lineTo(...tip);ctx.stroke();
            }
        }
        ctx.strokeStyle=tunnel.color.line;ctx.lineWidth=1;
        const entry=project(shape.entry),tip=project(shape.tip);
        ctx.beginPath();ctx.moveTo(...entry);ctx.lineTo(...tip);
        ctx.setLineDash([4,3]);ctx.stroke();ctx.setLineDash([]);
        if(focused){
            ctx.fillStyle="#0e141a";ctx.strokeStyle="#fff";ctx.lineWidth=1.6;
            ctx.beginPath();ctx.arc(...entry,4.2,0,2*Math.PI);ctx.fill();ctx.stroke();
            ctx.fillStyle="#2dd4bf";ctx.strokeStyle="#062220";
            ctx.fillRect(tip[0]-4.5,tip[1]-4.5,9,9);ctx.strokeRect(tip[0]-4.5,tip[1]-4.5,9,9);
        }else{
            ctx.fillStyle=tunnel.color.line;
            ctx.beginPath();ctx.arc(...entry,3,0,2*Math.PI);ctx.fill();
            ctx.beginPath();ctx.arc(...tip,2.5,0,2*Math.PI);ctx.fill();
        }
    }

    function render(){
        const ordered=tunnels.filter(t=>t!==active).concat(tunnels.filter(t=>t===active));
        for(const [canvas,layer] of overlays){
            const w=canvas.clientWidth,h=canvas.clientHeight;
            if(!w || !h) continue;
            const ratio=window.devicePixelRatio || 1;
            const cw=Math.round(w*ratio),ch=Math.round(h*ratio);
            if(layer.width!==cw || layer.height!==ch){layer.width=cw;layer.height=ch;}
            const ctx=layer.getContext("2d");
            ctx.setTransform(cw/w,0,0,ch/h,0,0);
            ctx.clearRect(0,0,w,h);
            if(!ordered.length) continue;
            const camera=cameraFor(canvas);
            for(const tunnel of ordered) drawTunnel(ctx,camera,tunnel,tunnel===active);
        }
        if(active && sliceImage){mprAxial(active);mprLongitudinal(active);}
    }

    const sliceCache=new Map();
    function drawSlice(canvas,key,plane,paint){
        if(sliceCache.get(canvas)===key) return;
        sliceCache.set(canvas,key);
        const ctx=canvas.getContext("2d");
        ctx.putImageData(sliceImage(plane),0,0);
        paint(ctx,canvas.width);
    }
    function scaleBar(ctx,size,halfField,color){
        const px=size/(2*halfField)*10;
        ctx.strokeStyle=color;ctx.lineWidth=2.5;
        ctx.beginPath();ctx.moveTo(14,size-16);ctx.lineTo(14+px,size-16);ctx.stroke();
        ctx.fillStyle=color;ctx.font="600 12px Consolas,monospace";
        ctx.fillText("10 mm",14,size-24);
    }
    function mprAxial(tunnel){
        const shape=geometry(tunnel);
        const half=+field.value/2;
        const nivel=Math.min(Math.max(+depth.value,0),shape.length);
        const plane={origin:add(shape.entry,scale(shape.axis,nivel)),right:shape.radial.horizontal,up:shape.radial.vertical,halfField:half};
        const key=["a",tunnel.entry.join(),tunnel.turn,tunnel.tilt,nivel,half,tunnel.diameter,tunnel.color.line].join("|");
        drawSlice(axialCanvas,key,plane,(ctx,size)=>{
            const center=size/2,px=size/(2*half),radio=Math.max(2,shape.radius*px);
            ctx.strokeStyle="rgba(255,255,255,0.28)";ctx.lineWidth=1;
            ctx.beginPath();
            ctx.moveTo(center-24,center);ctx.lineTo(center+24,center);
            ctx.moveTo(center,center-24);ctx.lineTo(center,center+24);
            ctx.stroke();
            ctx.beginPath();ctx.arc(center,center,radio,0,2*Math.PI);
            ctx.fillStyle=tunnel.color.fill;ctx.fill();
            ctx.strokeStyle=tunnel.color.line;ctx.lineWidth=1.8;ctx.stroke();
            scaleBar(ctx,size,half,tunnel.color.line);
        });
    }
    function mprLongitudinal(tunnel){
        const shape=geometry(tunnel);
        const half=+field.value/2;
        const off=+offset.value;
        const nivel=Math.min(Math.max(+depth.value,0),shape.length);
        const ref=Math.abs(shape.axis[2])<0.9?[0,0,1]:[0,1,0];
        const across=unit(sub(ref,scale(shape.axis,dot(ref,shape.axis))));
        const origin=add(add(shape.entry,scale(shape.axis,shape.length/2)),scale(across,off));
        const plane={origin,right:shape.axis,up:across,halfField:half};
        const key=["l",tunnel.entry.join(),tunnel.turn,tunnel.tilt,tunnel.length,off,nivel,half,tunnel.diameter,tunnel.screw,tunnel.color.line].join("|");
        drawSlice(longCanvas,key,plane,(ctx,size)=>{
            const parts=tunnel.screw?screwShape(shape,tunnel.diameter):null;
            const mid=size/2,px=size/(2*half);
            const y=mid+off*px, alto=Math.max(1.5,shape.radius*px);
            const x0=mid-(shape.length/2)*px, x1=mid+(shape.length/2)*px;
            if(parts){
                const cabeza=HEAD_LENGTH*px;
                ctx.fillStyle="rgba(228,236,241,0.34)";ctx.strokeStyle=tunnel.color.line;ctx.lineWidth=1.6;
                ctx.beginPath();ctx.rect(x0-cabeza,y-alto*1.9,cabeza,alto*3.8);ctx.fill();ctx.stroke();
            }
            ctx.fillStyle=parts?"rgba(228,236,241,0.30)":tunnel.color.fill;
            ctx.strokeStyle=tunnel.color.line;ctx.lineWidth=1.8;
            ctx.beginPath();ctx.rect(x0,y-alto,x1-x0,alto*2);ctx.fill();ctx.stroke();
            const xi=mid+(nivel-shape.length/2)*px;
            if(xi>=0 && xi<=size){
                ctx.setLineDash([5,4]);ctx.strokeStyle="rgba(255,255,255,0.65)";ctx.lineWidth=1.2;
                ctx.beginPath();ctx.moveTo(xi,0);ctx.lineTo(xi,size);ctx.stroke();ctx.setLineDash([]);
            }
            scaleBar(ctx,size,half,tunnel.color.line);
        });
    }

    function renderList(){
        const key=tunnels.map(t=>`${t.name}:${t.diameter}:${t.length}:${t===active}:${analysis(t).outside}`).join("|");
        if(key===listKey) return;
        listKey=key;
        $("tunnel-list").replaceChildren(...tunnels.map((tunnel,index)=>{
            const out=analysis(tunnel).outside;
            const button=document.createElement("button");
            button.type="button";
            button.className="tunnel-card";
            button.setAttribute("aria-pressed",String(tunnel===active));

            const left=document.createElement("div");
            left.className="tunnel-card-left";

            const swatch=document.createElement("span");
            swatch.className="tunnel-swatch";
            swatch.style.background=tunnel.color.line;

            const textWrap=document.createElement("div");
            textWrap.className="tunnel-card-info";

            const title=document.createElement("div");
            title.className="tunnel-card-title";
            title.textContent=`#${index+1} · ${names[tunnel.name]}`;

            const sub=document.createElement("div");
            sub.className="tunnel-card-sub";
            sub.textContent=`Ø ${decimal(tunnel.diameter.toFixed(1))} mm · ${decimal(tunnel.length.toFixed(1).replace(/\.0$/,""))} mm`;

            textWrap.append(title,sub);
            left.append(swatch,textWrap);

            const badge=document.createElement("span");
            badge.className="badge-state "+(out?"out":"ok");
            badge.textContent=out?"Salida ósea":"Contenido";

            button.append(left,badge);
            button.onclick=()=>{active=tunnel;syncControls();update();};
            return button;
        }));
    }

    function syncControls(){
        if(!active) return;
        length.value=active.length;turn.value=active.turn;tilt.value=active.tilt;
        diameter.value=active.diameter;screwBox.checked=active.screw;
    }

    function apply(){
        if(!active) return;
        active.length=+length.value;active.turn=+turn.value;active.tilt=+tilt.value;
        active.diameter=+diameter.value;active.screw=screwBox.checked;
        update();
    }

    function syncPickButtons(){
        const isNew=picking==="new";
        for(const btn of [pick,topPick]){
            if(!btn) continue;
            btn.setAttribute("aria-pressed",String(isNew));
            const label=btn.querySelector("span");
            if(label) label.textContent=isNew?"Cancelar":"Añadir túnel";
        }
        const banner=$("picking-banner");
        if(banner){
            banner.hidden=!picking;
            $("picking-banner-text").textContent=picking==="move"
                ?"Modo reubicación: haz clic sobre el hueso en 3D o Rx para mover la entrada"
                :"Modo selección: haz clic sobre el hueso en 3D o Rx para fijar la entrada";
        }
    }

    function update(message){
        document.body.classList.toggle("picking",Boolean(picking));
        syncPickButtons();
        moveEntry.hidden=!active;
        moveEntry.setAttribute("aria-pressed",String(picking==="move"));
        moveEntry.querySelector("span").textContent=picking==="move"?"Cancelar":"Mover entrada";
        $("remove-tunnel").hidden=!active;
        $("tunnel-controls").hidden=!active;
        $("tunnel-list").hidden=!tunnels.length;
        $("tunnel-legend").hidden=!tunnels.length;
        $("empty-guide").hidden=Boolean(tunnels.length);
        const countBadge=$("tunnel-count-badge");
        if(countBadge){
            countBadge.hidden=!tunnels.length;
            countBadge.textContent=String(tunnels.length);
        }
        $("mpr-empty-axial").hidden=Boolean(active);
        $("mpr-empty-long").hidden=Boolean(active);
        for(const b of document.querySelectorAll("[data-mobile-pane='pane-mpr-axial'],[data-mobile-pane='pane-mpr-long']")){
            b.disabled=!active;
        }
        $("t-length-out").textContent=decimal(length.value)+" mm";
        $("t-diameter-out").textContent=decimal(diameter.value)+" mm";
        $("t-turn-out").textContent=decimal(turn.value)+"°";
        $("t-tilt-out").textContent=decimal(tilt.value)+"°";
        length.setAttribute("aria-valuetext",decimal(length.value)+" milímetros");
        diameter.setAttribute("aria-valuetext",decimal(diameter.value)+" milímetros");
        turn.setAttribute("aria-valuetext",decimal(turn.value)+" grados");
        tilt.setAttribute("aria-valuetext",decimal(tilt.value)+" grados");
        $("undo-remove").hidden=!removed;
        if(active){
            depth.max=active.length;
            if(+depth.value>active.length) depth.value=active.length;
            $("tunnel-legend").style.setProperty("--tunnel-color",active.color.line);
        }
        $("mpr-depth-out").textContent=decimal(depth.value)+" mm";
        $("mpr-offset-out").textContent=decimal(offset.value)+" mm";
        $("mpr-depth-value").textContent=decimal(depth.value)+" mm";
        $("mpr-offset-value").textContent=decimal(offset.value)+" mm";
        $("mpr-field-value").textContent=decimal(field.value)+" mm";
        depth.setAttribute("aria-valuetext",decimal(depth.value)+" milímetros");
        offset.setAttribute("aria-valuetext",decimal(offset.value)+" milímetros");
        field.setAttribute("aria-valuetext",decimal(field.value)+" milímetros");
        renderList();
        const isWarn=Boolean(active && analysis(active).outside && !message && !picking);
        info.classList.toggle("warn",isWarn);
        if(message){
            info.textContent=message;
        }else if(picking){
            info.textContent="Pulsa el hueso en 3D o Rx. Se toma la primera superficie con su capa 3D visible.";
        }else if(active){
            info.textContent=isWarn
                ?`Alerta: el túnel #${tunnels.indexOf(active)+1} (${names[active.name]}) tiene tramos fuera del hueso segmentado.`
                :`Túnel #${tunnels.indexOf(active)+1} contenido en ${names[active.name]}. Arrastra la punta cuadrada o usa los controles.`;
        }else{
            info.textContent="Elige una proyección, pulsa Añadir túnel y marca el punto de entrada sobre el hueso.";
        }
        render();
        hooks.onStateChange?.({count:tunnels.length, active:Boolean(active)});
    }

    function toggleNewPicking(){
        picking=picking==="new"?null:"new";
        update();
    }

    pick.disabled=false;
    if(topPick){
        topPick.disabled=false;
        topPick.onclick=toggleNewPicking;
    }
    pick.onclick=toggleNewPicking;
    $("cancel-pick")?.addEventListener("click",()=>{picking=null;update();});
    moveEntry.onclick=()=>{picking=picking==="move"?null:"move";update();};

    $("remove-tunnel").onclick=()=>{
        const index=tunnels.indexOf(active);
        if(index<0) return;
        removed={tunnel:active,index};
        tunnels.splice(index,1);
        active=tunnels.at(-1) ?? null;
        picking=null;drag=null;syncControls();update();
    };
    $("undo-remove").onclick=()=>{
        if(!removed) return;
        tunnels.splice(removed.index,0,removed.tunnel);
        active=removed.tunnel;
        removed=null;syncControls();update();
    };
    $("t-alinear").onclick=()=>{
        if(!active) return;
        const canvas=$("rx");
        const {dir}=cameraFor(canvas).ray(canvas.clientWidth/2,canvas.clientHeight/2);
        const {horizontal,vertical}=localFrame(active.normal);
        const giro=Math.atan2(dot(dir,horizontal),dot(dir,active.normal))/radians;
        const elevacion=Math.asin(Math.max(-1,Math.min(1,dot(dir,vertical))))/radians;
        turn.value=Math.max(-89,Math.min(89,Math.round(2*giro)/2));
        tilt.value=Math.max(-89,Math.min(89,Math.round(2*elevacion)/2));
        apply();
    };
    for(const input of [length,turn,tilt,diameter]) input.oninput=apply;
    for(const input of [depth,offset,field]) input.oninput=()=>update();
    screwBox.onchange=apply;

    // Rueda del ratón sobre cortes MPR para desplazar planos como en PACS.
    axialCanvas.addEventListener("wheel",ev=>{
        if(!active) return;
        ev.preventDefault();
        const next=Math.max(+depth.min,Math.min(+depth.max,+depth.value-Math.sign(ev.deltaY)*1));
        depth.value=Math.round(next*2)/2;
        update();
    },{passive:false});
    longCanvas.addEventListener("wheel",ev=>{
        if(!active) return;
        ev.preventDefault();
        const next=Math.max(+offset.min,Math.min(+offset.max,+offset.value-Math.sign(ev.deltaY)*1));
        offset.value=Math.round(next*2)/2;
        update();
    },{passive:false});

    function createTunnel(selected,axis){
        return {
            entry:selected.entry, normal:axis, name:selected.name,
            length:+length.value, turn:0, tilt:0,
            diameter:+diameter.value, screw:screwBox.checked,
            color:COLORS[created++%COLORS.length]
        };
    }

    function down(canvas,x,y){
        if(picking){
            if(canvas.id==="model" && $("transparency").value==="100"){
                update("Reduce la transparencia para seleccionar el hueso en 3D o pulsa la entrada sobre la Rx.");
                return true;
            }
            const visible=[...document.querySelectorAll("[data-mesh]:checked")].map(b=>[b.dataset.mesh,meshes[b.dataset.mesh]]);
            const camera=cameraFor(canvas);
            const selected=pickSurface(camera.ray(x,y),visible);
            if(!selected){update("Ese punto no intersecta un hueso visible. Selecciona otro punto o cambia la proyección.");return true;}
            const {dir}=camera.ray(canvas.clientWidth/2,canvas.clientHeight/2);
            const wasEmpty=tunnels.length===0;
            if(picking==="new"){
                active=createTunnel(selected,dir);
                tunnels.push(active);
            }else if(active){
                active.entry=selected.entry;active.name=selected.name;
            }
            picking=null;syncControls();update();
            if(wasEmpty) hooks.onFirstTunnel?.();
            return true;
        }
        if(!active) return false;
        const camera=cameraFor(canvas),tip=geometry(active).tip;
        const [tx,ty]=camera.project(tip);
        if(Math.hypot(x-tx,y-ty)>12) return false;
        drag={canvas,tip,offsetX:tx-x,offsetY:ty-y};
        return true;
    }
    function move(canvas,x,y){
        if(drag?.canvas!==canvas || !active) return false;
        const target=cameraFor(canvas).atDepth(x+drag.offsetX,y+drag.offsetY,drag.tip);
        const direction=sub(target,active.entry),dist=Math.hypot(...direction);
        if(dist<0.1) return true;
        const {horizontal,vertical}=localFrame(active.normal);
        turn.value=Math.round(2*Math.atan2(dot(direction,horizontal),dot(direction,active.normal))/radians)/2;
        tilt.value=Math.round(2*Math.asin(Math.max(-1,Math.min(1,dot(direction,vertical)/dist)))/radians)/2;
        length.value=Math.round(2*dist)/2;
        apply();
        return true;
    }
    update();
    return {
        down,move,release(){drag=null;},render,
        cancelPick(){if(picking){picking=null;update();return true;}return false;},
        togglePick:toggleNewPicking,
        exportLayer:()=>overlays.get($("rx")),
        active:()=>Boolean(active),
        count:()=>tunnels.length,
        summary:()=>tunnels.map(t=>"Ø "+decimal(t.diameter.toFixed(1))).join(" · ")
    };
}
