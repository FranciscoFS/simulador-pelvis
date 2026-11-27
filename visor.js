import {createTunnelEditor,viewportCamera} from "./tunel.js";

const $ = id => document.getElementById(id);
const controls = Object.fromEntries(["az", "el", "zoom", "contrast"].map(id => [id, $(id)]));
const srcIso = 850;
const colors = {hip_left: [0.65, 0.81, 0.77], hip_right: [0.87, 0.78, 0.62], sacro_completo: [0.83, 0.60, 0.47]};
const basis = `
uniform vec3 center, rightDir, upDir, toSource;
uniform vec2 halfField;
uniform float sid;
`;
const meshVertex = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
out vec3 nrm;
${basis}
void main(){
    vec3 p = position - center;
    float d = sid - dot(p, toSource);
    vec2 xy = vec2(dot(p,rightDir), dot(p,upDir)) * sid / halfField;
    gl_Position = vec4(xy, (1700.0*d-465000.0)/1400.0, d);
    nrm = vec3(dot(normal,rightDir),dot(normal,upDir),dot(normal,toSource));
}`;
const meshFragment = `#version 300 es
precision highp float;
in vec3 nrm; uniform vec3 tint; out vec4 color;
void main(){
    vec3 n = normalize(nrm);
    float key = max(0., dot(n,normalize(vec3(-0.45,0.65,0.8))));
    float fill = max(0., dot(n,normalize(vec3(0.8,-0.3,0.4))));
    color = vec4(tint*(0.40+0.56*key+0.16*fill),1.);
}`;
const quadVertex = `#version 300 es
out vec2 plane;
void main(){
    plane = vec2((gl_VertexID == 1) ? 3. : -1., (gl_VertexID == 2) ? 3. : -1.);
    gl_Position = vec4(plane,0.,1.);
}`;
const boneComposite = `#version 300 es
precision highp float;
precision highp sampler2DArray;
uniform sampler2DArray boneColor, boneDepth;
uniform int layerCount;
uniform float transmission;
out vec4 color;
void main(){
    ivec2 p=ivec2(gl_FragCoord.xy);
    float depths[3];
    for(int i=0;i<layerCount;i++) depths[i]=texelFetch(boneDepth,ivec3(p,i),0).r;
    color=vec4(0.);
    for(int i=0;i<layerCount;i++){
        if(depths[i]>=1.) continue;
        float weight=1.-transmission;
        for(int j=0;j<layerCount;j++){
            if(depths[j]<depths[i] || (j<i && depths[j]==depths[i])) weight*=transmission;
        }
        color+=weight*texelFetch(boneColor,ivec3(p,i),0);
    }
}`;

function boneLayers(gl) {
    const composite=program(gl,quadVertex,boneComposite);
    const framebuffer=gl.createFramebuffer();
    const color=gl.createTexture(), depth=gl.createTexture();
    let width=0, height=0;
    function allocate(texture,format,type,component) {
        gl.bindTexture(gl.TEXTURE_2D_ARRAY,texture);
        gl.texImage3D(gl.TEXTURE_2D_ARRAY,0,format,width,height,3,0,component,type,null);
        for(const key of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])
            gl.texParameteri(gl.TEXTURE_2D_ARRAY,key,gl.NEAREST);
    }
    return function draw(names,drawBone,transmission) {
        if(width!==gl.canvas.width || height!==gl.canvas.height) {
            width=gl.canvas.width; height=gl.canvas.height;
            allocate(color,gl.RGBA8,gl.UNSIGNED_BYTE,gl.RGBA);
            allocate(depth,gl.DEPTH_COMPONENT24,gl.UNSIGNED_INT,gl.DEPTH_COMPONENT);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer);
        names.forEach((name,i)=>{
            gl.framebufferTextureLayer(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,color,0,i);
            gl.framebufferTextureLayer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,depth,0,i);
            gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
            drawBone(name);
        });
        gl.bindFramebuffer(gl.FRAMEBUFFER,null);
        gl.disable(gl.DEPTH_TEST);
        gl.useProgram(composite.p);
        gl.bindVertexArray(null);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY,color);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY,depth);
        gl.uniform1i(composite.uniforms.boneColor,0);
        gl.uniform1i(composite.uniforms.boneDepth,1);
        gl.uniform1i(composite.uniforms.layerCount,names.length);
        gl.uniform1f(composite.uniforms.transmission,transmission);
        gl.drawArrays(gl.TRIANGLES,0,3);
        gl.enable(gl.DEPTH_TEST);
    };
}

const rxFragment = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 plane; out vec4 color;
uniform sampler3D density;
uniform vec3 boxLow, boxSize;
uniform float stepMM;
${basis}
void main(){
    vec3 source = center + sid*toSource;
    vec3 ray = normalize(-sid*toSource + plane.x*halfField.x*rightDir + plane.y*halfField.y*upDir);
    vec3 safeRay = mix(vec3(1.e-8), ray, greaterThan(abs(ray),vec3(1.e-8)));
    vec3 a = (boxLow-source)/safeRay, b=(boxLow+boxSize-source)/safeRay;
    vec3 lo = min(a,b), hi = max(a,b);
    float t0 = max(0.,max(lo.x,max(lo.y,lo.z))), t1 = min(hi.x,min(hi.y,hi.z));
    float path = max(0., t1-t0);
    int steps = int(ceil(path/stepMM));
    float ds = path/float(max(steps,1));
    vec3 delta = ds*ray/boxSize;
    vec3 tex = (source+(t0+0.5*ds)*ray-boxLow)/boxSize;
    float sum = 0.;
    for(int i=0; i<1024; ++i){
        if(i>=steps) break;
        sum += texture(density, tex).r;
        tex += delta;
    }
    float attenuation = 0.020*ds*sum;
    float raw = round(clamp(attenuation/16.,0.,1.)*65535.);
    color = vec4(floor(raw/256.)/255., mod(raw,256.)/255.,0.,1.);
}`;
const mprFragment = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 plane; out vec4 color;
uniform sampler3D density;
uniform vec3 boxLow, boxSize, sliceOrigin, sliceRight, sliceUp;
uniform float sliceHalf;
void main(){
    vec3 p = sliceOrigin + sliceHalf*(plane.x*sliceRight + plane.y*sliceUp);
    vec3 tex = (p - boxLow)/boxSize;
    float value = 0.;
    if(all(greaterThanEqual(tex, vec3(0.))) && all(lessThanEqual(tex, vec3(1.)))) value = texture(density, tex).r;
    float hu = (value - 1.0)*1000.0;
    color = vec4(vec3(clamp((hu + 800.0)/2400.0, 0.0, 1.0)), 1.);
}`;
const displayFragment = `#version 300 es
precision highp float;
in vec2 plane; out vec4 color;
uniform sampler2D exposure;
uniform float contrast, enhance;
uniform vec2 radiusUV;
float signal(vec2 uv){
    vec2 rg=texture(exposure,uv).rg;
    return dot(rg,vec2(256.,1.))*(255./65535.)*(16./7.4);
}
void main(){
    vec2 uv=0.5*(plane+1.);
    float value=signal(uv);
    if(enhance>0.5){
        float sum=0., weight=0.;
        for(int i=-3;i<=3;i++) for(int j=-3;j<=3;j++){
            vec2 offset=vec2(float(i),float(j));
            float w=exp(-dot(offset,offset)/4.);
            sum+=w*signal(uv+offset*radiusUV); weight+=w;
        }
        value+=2.3*(value-sum/weight);
    }
    float shown=clamp((value-0.52)*contrast+0.52,0.,1.);
    color=vec4(vec3(shown),1.);
}`;

function program(gl, vert, frag) {
    const p = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]]) {
        const s = gl.createShader(type);
        gl.shaderSource(s, source);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
        gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
    const uniforms = {};
    for (let i=0; i<gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS); i++) {
        const name = gl.getActiveUniform(p,i).name;
        uniforms[name] = gl.getUniformLocation(p,name);
    }
    return {p, uniforms};
}

async function load(path, json=false, onProgress) {
    const response = await fetch("datos/"+path);
    if (!response.ok) throw Error("No se pudo cargar "+path+" ("+response.status+").");
    if (json) return response.json();
    let buffer;
    if (onProgress && response.body) {
        const reader = response.body.getReader();
        const parts = [];
        let received = 0;
        const total = Number(response.headers.get("Content-Length")) || 0;
        for (;;) {
            const {done, value} = await reader.read();
            if (done) break;
            parts.push(value);
            received += value.length;
            onProgress(received, total);
        }
        buffer = await new Blob(parts).arrayBuffer();
    } else {
        buffer = await response.arrayBuffer();
    }
    return inflate(buffer);
}

async function inflate(buffer) {
    const head = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
    if (head[0] !== 0x1f || head[1] !== 0x8b) return buffer;
    if (typeof DecompressionStream !== "function") throw Error("Este navegador no puede descomprimir los recursos del estudio.");
    const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Response(stream).arrayBuffer();
}

function meshBuffer(gl, data) {
    const [points, count] = new Uint32Array(data,0,2);
    if (8+points*24+count*4 !== data.byteLength) throw Error("Malla incompleta");
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    for (let i=0; i<2; i++) {
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data,8+i*12*points,3*points),gl.STATIC_DRAW);
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i,3,gl.FLOAT,false,0,0);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
    const indices=new Uint32Array(data,8+points*24,count);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,indices,gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return {vao,count,indices,positions:new Float32Array(data,8,points*3)};
}

function view() {
    const base = multiply(tare ?? identity, viewMatrix(Number(controls.az.value), Number(controls.el.value)));
    return {right: column(base,0), up: column(base,1), source: column(base,2)};
}

function viewMatrix(az, el) {
    const a = az*Math.PI/180, e = el*Math.PI/180;
    return [
        [Math.cos(a), -Math.sin(a)*Math.sin(e), Math.sin(a)*Math.cos(e)],
        [Math.sin(a),  Math.cos(a)*Math.sin(e), -Math.cos(a)*Math.cos(e)],
        [0,            Math.cos(e),              Math.sin(e)]
    ];
}
const identity = [[1,0,0],[0,1,0],[0,0,1]];
const multiply = (left, right) => left.map(row => right[0].map((_, j) => row.reduce((sum, v, k) => sum + v*right[k][j], 0)));
const transpose = matrix => matrix[0].map((_, j) => matrix.map(row => row[j]));
const column = (matrix, j) => matrix.map(row => row[j]);
let tare = null;
const tarar = () => multiply(multiply(tare ?? identity, viewMatrix(Number(controls.az.value), Number(controls.el.value))), transpose(viewMatrix(0,0)));

function halfFieldMM() { return 175*100/Number(controls.zoom.value); }

function orient(gl, prog, meta, camera, maxPixels) {
    const c = gl.canvas;
    const scale = Math.min(window.devicePixelRatio || 1.0, maxPixels/Math.max(1,c.clientWidth,c.clientHeight));
    const w = Math.max(1,Math.round(c.clientWidth*scale)), h = Math.max(1,Math.round(c.clientHeight*scale));
    if (c.width!==w || c.height!==h) { c.width=w; c.height=h; }
    gl.viewport(0,0,w,h);
    gl.useProgram(prog.p);
    const u = prog.uniforms;
    gl.uniform3fv(u.center,meta.center);
    gl.uniform3fv(u.rightDir,camera.right);
    gl.uniform3fv(u.upDir,camera.up);
    gl.uniform3fv(u.toSource,camera.source);
    gl.uniform1f(u.sid,srcIso);
    const field = halfFieldMM();
    gl.uniform2f(u.halfField,field*w/Math.min(w,h),field*h/Math.min(w,h));
}

function initWorkstationUI(onResizeNeeded) {
    // 1. Inspector tabs
    const tabs = [...document.querySelectorAll('[role="tab"]')];
    const panels = [...document.querySelectorAll('[role="tabpanel"]')];
    function selectTab(tabId) {
        tabs.forEach(t => t.setAttribute("aria-selected", String(t.id === tabId)));
        panels.forEach(p => { p.hidden = p.getAttribute("aria-labelledby") !== tabId; });
    }
    tabs.forEach(t => t.addEventListener("click", () => selectTab(t.id)));

    // 2. 2-view vs 4-view layout toggle
    const btn2 = $("layout-2-btn"), btn4 = $("layout-4-btn"), grid = $("views-grid");
    function setLayout(mode) {
        const is4 = mode === 4;
        document.body.classList.toggle("layout-4", is4);
        document.body.classList.toggle("layout-2", !is4);
        btn2.setAttribute("aria-pressed", String(!is4));
        btn4.setAttribute("aria-pressed", String(is4));
        clearMaximize();
        requestAnimationFrame(() => onResizeNeeded());
    }
    btn2.addEventListener("click", () => setLayout(2));
    btn4.addEventListener("click", () => setLayout(4));
    $("show-cuts")?.addEventListener("click", () => setLayout(4));

    // 3. Maximize single viewport
    function clearMaximize() {
        grid.classList.remove("has-maximized");
        document.querySelectorAll(".pane.maximized").forEach(p => p.classList.remove("maximized"));
    }
    document.querySelectorAll(".pane-max").forEach(btn => {
        btn.addEventListener("click", () => {
            const pane = $(btn.dataset.max);
            const already = pane.classList.contains("maximized");
            clearMaximize();
            if (!already) {
                pane.classList.add("maximized");
                grid.classList.add("has-maximized");
            }
            requestAnimationFrame(() => onResizeNeeded());
        });
    });

    // 4. Mobile single-pane switcher
    const mobileBtns = [...document.querySelectorAll("[data-mobile-pane]")];
    mobileBtns.forEach(btn => {
        btn.addEventListener("click", () => {
            const targetId = btn.dataset.mobilePane;
            mobileBtns.forEach(b => b.setAttribute("aria-pressed", String(b === btn)));
            document.querySelectorAll(".pane").forEach(p => p.classList.toggle("active-mobile", p.id === targetId));
            requestAnimationFrame(() => onResizeNeeded());
        });
    });

    // 5. Precision +/- steppers & double-click reset
    document.querySelectorAll(".step-btn").forEach(btn => {
        btn.addEventListener("click", () => {
            const input = $(btn.dataset.for);
            if (!input || input.disabled) return;
            const step = Number(input.step) || 1;
            const mult = Number(btn.dataset.dir) || 1;
            const delta = Math.abs(mult) > 1 ? mult : mult * step;
            const min = Number(input.min), max = Number(input.max);
            const next = Math.max(min, Math.min(max, Number(input.value) + delta));
            input.value = String(Math.round(next * 100) / 100);
            input.dispatchEvent(new Event("input", {bubbles: true}));
            input.dispatchEvent(new Event("change", {bubbles: true}));
        });
    });

    document.querySelectorAll(".control-row[data-reset]").forEach(row => {
        const input = row.querySelector('input[type="range"]');
        const triggers = [row.querySelector("label"), row.querySelector("output")].filter(Boolean);
        triggers.forEach(el => {
            el.addEventListener("dblclick", () => {
                if (!input) return;
                input.value = row.dataset.reset;
                input.dispatchEvent(new Event("input", {bubbles: true}));
                input.dispatchEvent(new Event("change", {bubbles: true}));
            });
        });
    });

    return { selectTab, setLayout, clearMaximize, isMaximized: () => grid.classList.contains("has-maximized") };
}

function labels() {
    const a = Number(controls.az.value), e = Number(controls.el.value);
    const conComa = value => String(value).replace(".", ",");
    const azTexto = conComa(a)+"°";
    const elTexto = e ? conComa(Math.abs(e))+"° "+(e>0?"caudal":"craneal") : "0°";
    $("az-out").textContent = azTexto;
    $("el-out").textContent = elTexto;
    $("zoom-out").textContent = controls.zoom.value+" %";
    $("contrast-out").textContent = controls.contrast.value+" %";
    controls.az.setAttribute("aria-valuetext",azTexto);
    controls.el.setAttribute("aria-valuetext",elTexto);
    controls.zoom.setAttribute("aria-valuetext",controls.zoom.value+" por ciento");
    controls.contrast.setAttribute("aria-valuetext",controls.contrast.value+" por ciento");
    $("transparency").setAttribute("aria-valuetext",$("transparency").value+" por ciento");
    let name = "Oblicua";
    for (const b of document.querySelectorAll("#presets button")) {
        const active = a===Number(b.dataset.a) && e===Number(b.dataset.e);
        b.setAttribute("aria-pressed",String(active));
        if (active) name=b.textContent;
    }
    $("untare").hidden = !tare;
    $("tare-note").hidden = !tare;
    $("rx-label").textContent = name+(tare?" tarada":"")+" · "+$("az-out").textContent+" / "+$("el-out").textContent;
    const [l,p] = view().right;
    const dominant = Math.abs(l)>=Math.abs(p);
    for (const s of document.querySelectorAll(".side")) {
        const sign = s.classList.contains("right") ? 1 : -1;
        s.textContent = dominant ? (l*sign>0?"I":"D") : (p*sign>0?"P":"A");
    }
}

async function init() {
    let redrawPending = () => {};
    const ui = initWorkstationUI(() => redrawPending());

    const gl = $("model").getContext("webgl2",{alpha:true, antialias:true});
    const rx = $("rx").getContext("webgl2",{alpha:false, depth:false, antialias:false,preserveDrawingBuffer:true});
    if (!gl || !rx) throw Error("Activa la aceleración gráfica WebGL 2 en Chrome o Edge y vuelve a abrir el visor.");
    const meta = await load("estudio.json",true);
    if (Math.max(...meta.shape)>rx.getParameter(rx.MAX_3D_TEXTURE_SIZE)) throw Error("La GPU no admite el tamaño de textura 3D de esta TC.");
    const surface = program(gl,meshVertex,meshFragment), projection=program(rx,quadVertex,rxFragment);
    const display=program(rx,quadVertex,displayFragment);
    const radiograph=rx.createTexture(), target=rx.createFramebuffer();
    let imageWidth=0, imageHeight=0;
    const meshes = {};
    for (const name of meta.meshes) meshes[name]=meshBuffer(gl,await load(name+".mesh.gz"));
    gl.enable(gl.DEPTH_TEST);
    const transparency=$("transparency");
    const drawLayers=boneLayers(gl);
    function drawBone(name) {
        gl.uniform3fv(surface.uniforms.tint,colors[name]);
        gl.bindVertexArray(meshes[name].vao);
        gl.drawElements(gl.TRIANGLES,meshes[name].count,gl.UNSIGNED_INT,0);
    }
    function drawSurface(cam) {
        orient(gl,surface,meta,cam,1400);
        gl.clearColor(0,0,0,0);
        gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
        const fraction=Number(transparency.value)/100;
        $("transparency-out").textContent=transparency.value+" %";
        const names=Array.from(document.querySelectorAll("[data-mesh]:checked"),box=>box.dataset.mesh);
        if(fraction===1 || !names.length) return;
        if(fraction===0) names.forEach(drawBone);
        else drawLayers(names,drawBone,fraction);
    }
    transparency.oninput=()=>drawSurface(view());
    drawSurface(view());

    $("status").textContent="Descargando volumen TC…";
    $("study-pill-text").textContent="Descargando TC…";
    const texture = rx.createTexture();
    rx.bindTexture(rx.TEXTURE_3D,texture);
    for (const key of [rx.TEXTURE_WRAP_S,rx.TEXTURE_WRAP_T,rx.TEXTURE_WRAP_R]) rx.texParameteri(rx.TEXTURE_3D,key,rx.CLAMP_TO_EDGE);
    for (const key of [rx.TEXTURE_MIN_FILTER,rx.TEXTURE_MAG_FILTER]) rx.texParameteri(rx.TEXTURE_3D,key,rx.LINEAR);
    let ultimoHito=-1;
    const density = new Uint16Array(await load("tc.f16.gz",false,(received,total)=>{
        const mb = value => Math.round(value/1048576);
        const percent = total ? Math.round(received*100/total) : null;
        if (percent !== null) $("progress-fill").style.width = Math.max(8, percent) + "%";
        const hito = percent===null ? Math.floor(mb(received)/10) : Math.floor(percent/5);
        if(hito===ultimoHito && percent!==100) return;
        ultimoHito=hito;
        const msg = "Descargando la TC… "+mb(received)+" MB" + (percent===null ? "" : " de "+mb(total)+" MB ("+percent+" %)");
        $("status").textContent = msg;
        $("study-pill-text").textContent = percent===null ? mb(received)+" MB" : "TC "+percent+" %";
    }));
    if (density.length!==meta.shape.reduce((a,b)=>a*b)) throw Error("Volumen incompleto");
    rx.pixelStorei(rx.UNPACK_ALIGNMENT,1);
    $("status").textContent="Subiendo volumen a la GPU…";
    $("progress-fill").style.width="100%";
    rx.texImage3D(rx.TEXTURE_3D,0,rx.R16F,...meta.shape,0,rx.RED,rx.HALF_FLOAT,density);
    if (rx.getError()!==rx.NO_ERROR) throw Error("La GPU no pudo cargar el volumen.");

    // MPR 384x384 para nitidez en la estación 2x2 y vista maximizada.
    const mpr=program(rx,quadVertex,mprFragment);
    const sliceSize=384;
    const sliceTarget=rx.createFramebuffer(), sliceTexture=rx.createTexture();
    rx.activeTexture(rx.TEXTURE2);
    rx.bindTexture(rx.TEXTURE_2D,sliceTexture);
    rx.texImage2D(rx.TEXTURE_2D,0,rx.RGBA8,sliceSize,sliceSize,0,rx.RGBA,rx.UNSIGNED_BYTE,null);
    for(const p of [rx.TEXTURE_MIN_FILTER,rx.TEXTURE_MAG_FILTER]) rx.texParameteri(rx.TEXTURE_2D,p,rx.NEAREST);
    rx.bindFramebuffer(rx.FRAMEBUFFER,sliceTarget);
    rx.framebufferTexture2D(rx.FRAMEBUFFER,rx.COLOR_ATTACHMENT0,rx.TEXTURE_2D,sliceTexture,0);
    if(rx.checkFramebufferStatus(rx.FRAMEBUFFER)!==rx.FRAMEBUFFER_COMPLETE) throw Error("No se pudo preparar el corte reformateado.");
    rx.bindFramebuffer(rx.FRAMEBUFFER,null);
    rx.activeTexture(rx.TEXTURE0);
    rx.bindTexture(rx.TEXTURE_3D,texture);
    const slicePixels=new Uint8Array(sliceSize*sliceSize*4);
    function sliceImage({origin,right,up,halfField}) {
        rx.bindFramebuffer(rx.FRAMEBUFFER,sliceTarget);
        rx.viewport(0,0,sliceSize,sliceSize);
        rx.disable(rx.DITHER);
        rx.useProgram(mpr.p);
        const u=mpr.uniforms;
        rx.activeTexture(rx.TEXTURE0);
        rx.bindTexture(rx.TEXTURE_3D,texture);
        rx.uniform1i(u.density,0);
        rx.uniform3fv(u.boxLow,meta.low);
        rx.uniform3fv(u.boxSize,meta.size);
        rx.uniform3fv(u.sliceOrigin,origin);
        rx.uniform3fv(u.sliceRight,right);
        rx.uniform3fv(u.sliceUp,up);
        rx.uniform1f(u.sliceHalf,halfField);
        rx.drawArrays(rx.TRIANGLES,0,3);
        rx.readPixels(0,0,sliceSize,sliceSize,rx.RGBA,rx.UNSIGNED_BYTE,slicePixels);
        rx.bindFramebuffer(rx.FRAMEBUFFER,null);
        const image=new ImageData(sliceSize,sliceSize);
        const stride=sliceSize*4;
        for(let y=0;y<sliceSize;y++) image.data.set(slicePixels.subarray((sliceSize-1-y)*stride,(sliceSize-y)*stride),y*stride);
        return image;
    }

    function drawRx(cam,preview) {
        orient(rx,projection,meta,cam,preview?340:1000);
        const {width,height}=rx.canvas;
        rx.activeTexture(rx.TEXTURE1);
        rx.bindTexture(rx.TEXTURE_2D,radiograph);
        rx.bindFramebuffer(rx.FRAMEBUFFER,target);
        if(width!==imageWidth || height!==imageHeight) {
            rx.texImage2D(rx.TEXTURE_2D,0,rx.RGBA8,width,height,0,rx.RGBA,rx.UNSIGNED_BYTE,null);
            for(const p of [rx.TEXTURE_MIN_FILTER,rx.TEXTURE_MAG_FILTER]) rx.texParameteri(rx.TEXTURE_2D,p,rx.NEAREST);
            for(const p of [rx.TEXTURE_WRAP_S,rx.TEXTURE_WRAP_T]) rx.texParameteri(rx.TEXTURE_2D,p,rx.CLAMP_TO_EDGE);
            rx.framebufferTexture2D(rx.FRAMEBUFFER,rx.COLOR_ATTACHMENT0,rx.TEXTURE_2D,radiograph,0);
            if(rx.checkFramebufferStatus(rx.FRAMEBUFFER)!==rx.FRAMEBUFFER_COMPLETE) throw Error("No se pudo preparar la imagen radiográfica.");
            imageWidth=width; imageHeight=height;
        }
        rx.disable(rx.DITHER);
        rx.activeTexture(rx.TEXTURE0);
        const u = projection.uniforms;
        rx.uniform3fv(u.boxLow,meta.low);
        rx.uniform3fv(u.boxSize,meta.size);
        rx.uniform1i(u.density,0);
        rx.uniform1f(u.stepMM,preview?2.5:0.8);
        rx.drawArrays(rx.TRIANGLES,0,3);
        rx.bindFramebuffer(rx.FRAMEBUFFER,null);
        rx.useProgram(display.p);
        rx.uniform1i(display.uniforms.exposure,1);
        rx.uniform1f(display.uniforms.enhance,$("enhance").checked?1:0);
        rx.uniform1f(display.uniforms.contrast,Number(controls.contrast.value)/100);
        const radius=4.5*Math.min(width,height)*Number(controls.zoom.value)/35000;
        rx.uniform2f(display.uniforms.radiusUV,radius/width,radius/height);
        rx.drawArrays(rx.TRIANGLES,0,3);
    }

    const tunnel=createTunnelEditor(
        meshes,
        canvas=>viewportCamera(view(),meta.center,srcIso,halfFieldMM(),canvas.clientWidth,canvas.clientHeight),
        sliceImage,
        {
            onFirstTunnel: () => {
                ui.selectTab("tab-tunnels");
                ui.setLayout(4);
            }
        }
    );

    function draw(preview=false) {
        labels();
        const cam = view();
        drawSurface(cam);
        drawRx(cam,preview);
        tunnel.render();
    }
    let frame, settle;
    function schedule(preview) {
        cancelAnimationFrame(frame);
        clearTimeout(settle);
        frame=requestAnimationFrame(()=>draw(preview));
        if(preview) settle=setTimeout(()=>schedule(false),150);
    }
    redrawPending = () => schedule(false);

    for (const control of Object.values(controls)) {
        control.addEventListener("input",()=>schedule(true));
        control.addEventListener("change",()=>schedule(false));
    }
    const presetButtons = [...document.querySelectorAll("#presets button")];
    for (const b of presetButtons) b.onclick=()=>{
        controls.az.value=b.dataset.a;
        controls.el.value=b.dataset.e;
        schedule(false);
    };
    $("tare").onclick=()=>{
        tare=tarar();
        controls.az.value=0;
        controls.el.value=0;
        schedule(false);
    };
    $("untare").onclick=()=>{
        tare=null;
        controls.az.value=0;
        controls.el.value=0;
        schedule(false);
    };
    for (const box of document.querySelectorAll("[data-mesh]")) box.onchange=()=>drawSurface(view());
    $("enhance").onchange=()=>schedule(false);

    for (const canvas of [$("model"),$("rx")]) {
        let start;
        canvas.onpointerdown=ev=>{
            if(ev.button!==0 || !ev.isPrimary) return;
            if(tunnel.down(canvas,ev.offsetX,ev.offsetY)){
                canvas.setPointerCapture(ev.pointerId);
                return;
            }
            start=[ev.clientX,ev.clientY,+controls.az.value,+controls.el.value];
            canvas.setPointerCapture(ev.pointerId);
        };
        canvas.onpointermove=ev=>{
            if(!ev.isPrimary || tunnel.move(canvas,ev.offsetX,ev.offsetY)) return;
            if(!start) return;
            controls.az.value=((start[2]-(ev.clientX-start[0])*0.42+540)%360)-180;
            controls.el.value=start[3]+(ev.clientY-start[1])*0.32;
            schedule(true);
        };
        canvas.onlostpointercapture=()=>{start=null;tunnel.release();schedule(false);};
        canvas.addEventListener("wheel",ev=>{
            ev.preventDefault(); controls.zoom.value=+controls.zoom.value-Math.sign(ev.deltaY)*5; schedule(true);
        },{passive:false});
        canvas.addEventListener("webglcontextlost",ev=>{
            ev.preventDefault();
            $("download").disabled=true;
            $("rx-loader").hidden=false;
            $("status").textContent="Se perdió el contexto gráfico. Recarga la página.";
        });
    }

    $("reset").onclick=()=>{
        tare=null;
        transparency.value=transparency.defaultValue;
        for (const c of Object.values(controls)) c.value=c.defaultValue;
        $("enhance").checked=true;
        schedule(false);
    };

    $("download").onclick=()=>{
        draw(false);
        const c=document.createElement("canvas"), raw=$("rx");
        c.width=raw.width; c.height=raw.height+36;
        const ctx=c.getContext("2d");
        ctx.fillStyle="#0e141a";ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(raw,0,0);
        if(tunnel.count()) ctx.drawImage(tunnel.exportLayer(),0,0,raw.width,raw.height);
        ctx.fillStyle="white";ctx.font="13px sans-serif";
        const total=tunnel.count();
        const tunnelLabel=total?" · "+total+" túnel"+(total===1?"":"es")+" · "+tunnel.summary():"";
        ctx.fillText("Rx virtual · "+$("rx-label").textContent+tunnelLabel,12,raw.height+23);
        ctx.fillText(document.querySelector(".xray .left").textContent,8,raw.height/2);
        ctx.fillText(document.querySelector(".xray .right").textContent,raw.width-18,raw.height/2);
        c.toBlob(blob=>{
            if(!blob) return;
            const a=document.createElement("a");a.href=URL.createObjectURL(blob);
            a.download="Rx_pelvis_ax"+controls.az.value+"_inc"+controls.el.value+".png";
            a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
        });
    };

    // Atajos de teclado de estación clínica.
    document.addEventListener("keydown", ev => {
        if (ev.target && ["INPUT", "TEXTAREA", "SELECT"].includes(ev.target.tagName)) return;
        if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
        const k = ev.key.toLowerCase();
        if (k === "escape") {
            if (!tunnel.cancelPick() && ui.isMaximized()) {
                ui.clearMaximize();
                schedule(false);
            }
        } else if (k === "1" || k === "2" || k === "3" || k === "4") {
            presetButtons[Number(k) - 1]?.click();
        } else if (k === "n") {
            tunnel.togglePick();
        } else if (k === "r") {
            $("reset").click();
        } else if (k === "m") {
            ui.setLayout(document.body.classList.contains("layout-4") ? 2 : 4);
        }
    });

    new ResizeObserver(()=>schedule(false)).observe($("views-grid"));
    draw();
    $("download").disabled=false;
    $("rx-loader").hidden=true;
    $("status").textContent="";
    $("status-dot").classList.remove("loading");
    $("study-pill-text").textContent="Estudio listo";
}

labels();
init().catch(err=>{
    console.error(err);
    const ayuda = /descomprimir|DecompressionStream/i.test(err.message) ? " Prueba con Chrome o Edge actualizados." : "";
    $("status").textContent="Error al abrir el estudio. "+err.message+ayuda;
    $("status-dot").classList.remove("loading");
    $("status-dot").classList.add("error");
    $("study-pill-text").textContent="Error";
});
