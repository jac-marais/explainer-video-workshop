#version 300 es
// Provenance: gokayfem/glsl-studies@fbd8580b (MIT), mechanical/lib/02_involute_gear_pair.glsl
// Hash adapted from David Hoskins, Hash without Sine. See THIRD_PARTY_NOTICES.txt.
// Filmic curve by Krzysztof Narkowicz. See THIRD_PARTY_NOTICES.txt.
// Involute gear pair | 28-tooth wheel and 18-tooth pinion
// WebGL2: fullscreen triangle; set uResolution to the framebuffer dimensions.
precision highp float;
precision highp int;
uniform vec2 uResolution;
// Three second mechanical cycle. Reference pose at 1.2 s.
uniform float uTime;
float wheelAngle, pinionAngle;
out vec4 fragColor;
const float PI=3.14159265, TAU=6.28318531;
const float STEEL=1., BRASS=2., OXIDE=3., ALLOY=4., RUBBER=5., ENAMEL=6., GROUND=7., POLISHED=8.;
float pixel;
mat2 turn(float a){return mat2(cos(a),sin(a),-sin(a),cos(a));}
float azimuth(vec2 p){return atan(p.y,p.x+1.e-8);}
float squared(float v){return v*v;}
float extrude(float shape,float ends){
    vec2 d=vec2(shape,ends);return min(max(d.x,d.y),0.)+length(max(d,0.));
}
float box2(vec2 p,vec2 b){vec2 v=abs(p)-b;return length(max(v,0.))+min(max(v.x,v.y),0.);}
float segment(vec2 p,vec2 a,vec2 b){
    vec2 axis=b-a;return length(p-a-axis*clamp(dot(p-a,axis)/dot(axis,axis),0.,1.));
}
float roundDisk(vec3 p,float radius,float halfWidth,float bevel){
    return extrude(length(p.xy)-(radius-bevel),abs(p.z)-(halfWidth-bevel))-bevel;
}
vec2 unite(vec2 a,vec2 b){return a.x<b.x?a:b;}
vec2 foldSector(vec2 p,float count){
    float a=mod(azimuth(p)+PI/count,TAU/count)-PI/count;
    return length(p)*vec2(cos(a),sin(a));
}
const float ROLL=-0.030;
const vec3 CAMERA=vec3(.75,-2.7,2.75),TARGET=vec3(-.12,0.,.27);
const vec3 BOUNDS_MIN=vec3(-2.03,-1.22,0.),BOUNDS_MAX=vec3(1.83,1.22,.89);
const vec2 FRAME=vec2(4.33,2.90);
float invAngle(float alpha){return tan(alpha)-alpha;}
vec2 gear(vec3 p,float pitch,float count,float phase,float mat){
    p.xy=turn(mat==BRASS?-pinionAngle:-wheelAngle)*p.xy;
    vec2 sector=foldSector(turn(-phase)*p.xy,count);
    float m=2.*pitch/count,r=length(sector),base=pitch*cos(.349066);
    float pressure=acos(clamp(base/max(r,.001),0.,1.));
    float halfAngle=1.535/count+invAngle(.349066)-invAngle(pressure);
    float flank=(abs(azimuth(sector))-halfAngle)*r*cos(pressure);
    float boundary=min(r-(pitch-1.25*m),max(r-pitch-m,flank));
    float tooth=extrude(boundary+.016,abs(p.z-.306)-.181)-.016;
    // Back and front faces are relieved, leaving a solid tooth rim and boss.
    float pocket=max(r-pitch*.74,pitch*.37-r);
    float wheel=max(tooth,-max(pocket,.436-p.z));
    wheel=max(wheel,-max(pocket,p.z-.163));
    vec2 hole=foldSector(turn(.23)*p.xy,5.);
    float window=segment(hole,vec2(pitch*.48,-.047),vec2(pitch*.60,.050))-.095*pitch;
    // Break the freshly cut edges at the mouths of the milled windows.
    float mouth=clamp(p.z-.419,0.,.013);
    wheel=max(wheel,-window+mouth);
    float boss=roundDisk(vec3(p.xy,p.z-.326),pitch*.305,.306,.029);
    float bore=min(r-.145,box2(p.xy-vec2(.135,0),vec2(.053,.044)));
    bore-=clamp(p.z-.609,0.,.015);
    // A small turned shoulder on the hub catches the strip lights.
    float shoulder=roundDisk(vec3(p.xy,p.z-.490),pitch*.343,.036,.009);
    vec2 body=vec2(max(min(min(wheel,boss),shoulder),-bore),mat);
    return body;
}
vec2 scene(vec3 p){
    // Equal module, 28:18, 20-degree pressure angle, centre distance 1.794.
    // Put the working flanks at the pitch point; keep backlash on their trailing sides.
    vec2 a=gear(p-vec3(-.72,0,0),1.092,28.,-1.535/28.,STEEL);
    vec2 b=gear(p-vec3(1.074,0,0),.702,18.,PI-1.535/18.,BRASS);
    return unite(a,b);
}
// The studio is evaluated in reflection space. Large rectangular cards give
// polished curved surfaces continuous bands and distinguish adjacent facets.
float card(vec3 r,vec3 direction,vec2 halfSize,float blur){
    vec3 w=normalize(direction),u=normalize(cross(vec3(0,0,1),w)),v=cross(w,u);
    float forward=dot(r,w);
    vec2 q=vec2(dot(r,u),dot(r,v))/max(forward,.01);
    return (1.-smoothstep(-blur,blur,box2(q,halfSize)))*smoothstep(.05,.25,forward);
}
// Grain is evaluated on the part so it remains in place as the camera moves.
float grit(vec2 uv) {
    vec3 h=fract(uv.xyx * vec3(.1361,.1823,.1217));
    h+=dot(h,h.yzx+17.63);
    return fract(h.x*h.y+h.z);
}
float mills(vec2 uv){
    vec2 a=floor(uv),x=fract(uv);
    x=x*x*(3.-2.*x);
    return mix(mix(grit(a),grit(a+vec2(1,0)),x.x),
               mix(grit(a+vec2(0,1)),grit(a+1.),x.x),x.y);
}
float scratch(vec2 p,float frequency) {
    vec2 v=p*vec2(3.,frequency);
    float row=floor(v.y);
    float w=.085+.47*min(1.,pixel*frequency);
    float line=(1.-smoothstep(.0,w,abs(fract(v.y)-.5)))*.085/w;
    return line*smoothstep(.68,.98,mills(vec2(v.x,row)));
}
vec3 studio(vec3 r,float rough){
    float b=.024+rough*rough*1.55;
    vec3 c=mix(vec3(.020,.039,.046),vec3(.158,.172,.195),smoothstep(-.28,1.,r.z));
    c+=vec3(.21,.26,.28)*exp(-squared((r.z+.095)/(.08+b)));
    c*=1.-.86*card(r,vec3(-.28,.94,.84),vec2(.22,1.1),b);
    c+=vec3(3.9,3.63,3.41)*card(r,vec3(-.68,-.54,1.05),vec2(.91,.34),b);
    c+=vec3(1.96,2.24,2.51)*card(r,vec3(.65,.76,.68),vec2(.20,1.04),b);
    c+=vec3(1.17,1.21,1.32)*card(r,vec3(-.84,.64,.31),vec2(.08,.94),b);
    c+=vec3(2.5,2.26,1.84)*card(r,vec3(.45,-1.,.15),vec2(.66,.055),b);
    c+=vec3(1.09,1.22,1.31)*card(r,vec3(-.06,.9,.99),vec2(.068,.62),b);
    return c;
}
vec3 normalAt(vec3 p){
    const vec2 e=vec2(.0011,0.);
    return normalize(vec3(scene(p+e.xyy).x-scene(p-e.xyy).x,
        scene(p+e.yxy).x-scene(p-e.yxy).x,scene(p+e.yyx).x-scene(p-e.yyx).x));
}
float visibility(vec3 p){
    vec3 light=normalize(vec3(-.64,-.51,1.2));
    float shadow=1.,t=.024;
    for(int j=0;j<38;j++){
        float d=scene(p+t*light).x;
        shadow=min(shadow,3.1*d/t);
        if(d<.0008 || t>4.)break;
        t+=clamp(d,.012,.32);
    }
    return smoothstep(-.06,1.,shadow);
}
vec3 nearbyReflection(vec3 p,vec3 ray,vec3 environment){
    float t=.015;
    for(int k=0;k<32;k++){
        vec3 q=p+ray*t;
        vec2 h=scene(q);
        if(h.x<.0013){
            vec3 n=normalAt(q);
            vec3 albedo=vec3(.50,.57,.64);
            if(h.y==BRASS || h.y==GROUND)albedo=vec3(.68,.35,.11);
            if(h.y==OXIDE || h.y==RUBBER)albedo=vec3(.079,.097,.105);
            if(h.y==ENAMEL)albedo=vec3(.046,.15,.14);
            float key=max(dot(n,normalize(vec3(-.64,-.51,1.2))),0.);
            vec3 bounce=albedo*(.16+.35*key+.45*studio(reflect(ray,n),.38));
            return mix(environment,bounce,.78*(1.-smoothstep(.35,1.35,t)));
        }
        t+=max(.004,h.x*.87);
        if(t>1.35)break;
    }
    return environment;
}
vec3 exposure(vec3 c){
    return pow(clamp(c*(2.51*c+.03)/(c*(2.43*c+.59)+.14),0.,1.),vec3(.454545));
}
vec3 render(vec2 samplePos){
    vec3 eye=normalize(CAMERA),right=normalize(cross(vec3(0,0,1),eye));
    vec3 up=cross(eye,right);
    vec2 uv=turn(-ROLL)*(samplePos-uResolution*.5)*pixel;
    vec3 origin=TARGET+eye*6.5+right*uv.x+up*uv.y;
    vec3 ray=-eye;
    float floorT=-origin.z/ray.z;
    // Slab intersection bounds both the primary march and the empty background.
    vec3 a=(BOUNDS_MIN-origin)/ray,b=(BOUNDS_MAX-origin)/ray;
    vec3 enter=min(a,b),leave=max(a,b);
    float t=max(0.,max(enter.x,max(enter.y,enter.z)));
    float stop=min(floorT,min(leave.x,min(leave.y,leave.z)));
    vec2 hit=vec2(1.,0.);
    for(int k=0;k<140;k++){
        if(t>stop)break;
        hit=scene(origin+ray*t);
        if(hit.x<.00065)break;
        t+=max(hit.x*.85,.0003);
    }
    bool object=t<=stop && hit.x<.00065;
    vec3 p=origin+ray*(object?t:floorT);
    vec3 n=object?normalAt(p):vec3(0,0,1);
    float shadow=visibility(p+n*.004);
    float ao=1.;
    for(int j=1;j<=3;j++){
        float s=.055*float(j*j);
        ao-=max(0.,s-scene(p+n*s).x)/s*(.22/float(j));
    }
    ao=clamp(ao,.32,1.);
    float key=max(0.,dot(n,normalize(vec3(-.64,-.51,1.2))));
    if(!object){
        vec2 pool=p.xy-vec2(-1.50,-.60);
        float falloff=exp(-.071*dot(pool,pool));
        float mottling=mills(p.xy*3.)*.54+mills(p.xy*21.)*.28+mills(p.xy*70.)*.18;
        float dust=mills(p.xy*239.);
        float mark=scratch(turn(.29)*p.xy,35.)+scratch(turn(-1.17)*p.xy,55.);
        float lamp=.12+.77*falloff+.11*exp(-squared(p.x+1.7));
        float contact=min(length(p.xy+vec2(.72,0.))-1.092,length(p.xy-vec2(1.074,0.))-.702);
        float shade=mix(.31,1.,smoothstep(-.15,.35,contact));
        vec3 tile=vec3(.039,.056,.062)*(.61+.67*mottling+.22*(dust-.5)+mark);
        return exposure(tile*lamp*(.28+.72*shadow)*ao*shade);
    }
    vec3 tint=vec3(.56,.61,.65);float rough=.20,metal=.94;
    if(hit.y==BRASS){tint=vec3(.76,.365,.116);rough=.24;}
    if(hit.y==OXIDE){tint=vec3(.090,.119,.139);rough=.32;}
    if(hit.y==ALLOY){tint=vec3(.72,.75,.76);rough=.29;}
    if(hit.y==RUBBER){tint=vec3(.034,.038,.041);rough=.64;metal=.03;}
    if(hit.y==ENAMEL){tint=vec3(.044,.146,.14);rough=.40;metal=.2;}
    if(hit.y==GROUND){tint=vec3(.82,.65,.40);rough=.40;}
    if(hit.y==POLISHED){tint=vec3(.69,.73,.76);rough=.065;}
    vec2 local=p.xy-vec2(hit.y==BRASS?1.074:-.72,0.);
    float radius=length(local);
    vec3 radial=vec3(local/max(.0001,radius),0.);
    vec3 tangent=vec3(-radial.y,radial.x,0.);
    vec2 stock=turn(hit.y==BRASS?-pinionAngle:-wheelAngle)*local;
    vec2 surfUV=stock+vec2(.318,.782)*p.z;
    float pits=mills(surfUV*173.)-.5;
    float stain=.58*mills(surfUV*5.)+.26*mills(surfUV*21.)+.16*mills(surfUV*72.);
    float wear=smoothstep(.55,.79,stain+pits*.08);
    float scuffs=scratch(turn(-.45)*surfUV,55.)+scratch(turn(1.02)*surfUV,37.)
                 +scratch(turn(.15)*surfUV,43.);
    // Aperiodic tool marks. Integrate fine bands down to their mean at distance.
    float axial=smoothstep(.58,.97,abs(n.z));
    float cut=mix(p.z,radius,axial);
    float lathe=(mills(vec2(cut*116.,.3))-.5)*.72
               +(mills(vec2(cut*261.,stock.y*.75))-.5)*(1.-smoothstep(.55,1.9,pixel*261.))
               +.17*sin(cut*480.)*(1.-smoothstep(.84,3.0,pixel*480.));
    float clean=smoothstep(.03,.75,1.-abs(2.*n.z*n.z-1.));
    rough=clamp(rough+.11*wear+.09*lathe+.05*pits-.09*clean+.12*scuffs,.07,.43);
    vec3 slope=mix(vec3(0,0,1),radial,axial)*(.086*lathe+.02*pits);
    slope+=vec3(pits,mills(surfUV*257.+21.)-.5,0.)*(.022+.055*wear);
    vec3 ns=normalize(n+slope-dot(slope,n)*n);
    float facing=clamp(dot(ns,eye),.0,1.);
    vec3 reflection=reflect(ray,ns);
    vec3 lookup=normalize(reflection+vec3(.42*p.xy,.16*(p.z-.4)));
    vec3 reflected=studio(lookup,rough);
    // Spreading reflection along the cut normal produces the moving fan highlight.
    vec3 la=normalize(vec3(-.86,-.17,1.04)-.20*p);
    vec3 bLight=normalize(vec3(.74,.35,1.18)-.27*p);
    vec3 ha=normalize(eye+la),hb=normalize(eye+bLight);
    float spread=.045+.42*rough;
    float fanA=exp(-squared(dot(ha,tangent)/spread)-squared(dot(ha,radial)/.74));
    float fanB=exp(-squared(dot(hb,tangent)/(.72*spread))-squared(dot(hb,radial)/.68));
    float facingA=max(0.,dot(ns,la)),facingB=max(0.,dot(ns,bLight));
    vec3 brushing=vec3(.99,.93,.79)*fanA*facingA*1.85+vec3(.65,.80,.98)*fanB*facingB*2.;
    reflected=mix(reflected,reflected*.57+brushing,axial*.86);
    float blocked=1.;
    for(int j=1;j<=3;j++){
        float distanceAlong=.064*float(j*j);
        float clearance=scene(p+n*.005+reflection*distanceAlong).x;
        blocked=min(blocked,smoothstep(-.04,.32,clearance/distanceAlong));
    }
    if(blocked<.97 || axial<.99){
        reflected=nearbyReflection(p+n*.008,reflection,reflected);
    }
    reflected*=.28+.72*blocked;
    if(hit.y==BRASS)tint=vec3(.83,.383,.095);
    tint=mix(tint,vec3(.38,.29,.19),.31*wear);
    vec3 f0=mix(vec3(.042),tint,metal);
    vec3 spec=reflected*mix(f0,vec3(.97),pow(1.-facing,5.));
    float groove=(1.+.27*lathe+.09*pits+.28*scuffs-.24*wear+.41*clean);
    vec3 diffuse=tint*.044*(.4+key*shadow);
    vec3 c=(diffuse+spec*(.42+.58*shadow))*ao*ao*groove;
    return exposure(c*1.08);
}
void main(){
    float cycle=fract(uTime/3.0);
    wheelAngle=1.48*sin(TAU*(cycle-.4)); pinionAngle=-wheelAngle*28./18.;
    vec2 resolution=max(uResolution,vec2(1.));
    pixel=max(FRAME.x/resolution.x,FRAME.y/resolution.y);
    vec3 a=render(gl_FragCoord.xy+vec2(-.24,.19));
    vec3 b=render(gl_FragCoord.xy+vec2(.24,-.19));
    fragColor=vec4((a+b)*.5,1.);
}
