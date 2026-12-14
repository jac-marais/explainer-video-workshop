#version 300 es
// Provenance: gokayfem/glsl-studies@fbd8580b (MIT), deformation/lib/10_miura_ori_origami_tessellation.glsl
precision highp float;
precision highp int;

uniform vec2 uResolution;
uniform float uTime;
uniform float uOpen;
uniform int uLightMode;
uniform int uCamMode;

out vec4 fragColor;

// Miura-ori | duplex cotton paper on blue-black slate
// Narkowicz filmic curve, see THIRD_PARTY_NOTICES.txt
const float a=.46, cg=.3746065934, sg=.9271838546;
float dx,dz,h,shear,thick,ny;
void setup(){
    float phase=6.28318530718*fract(uTime/3.);
    float angle=mix(1.012+.235*cos(phase-1.08),.51+.145*cos(phase-1.08),clamp(uOpen,0.,1.));
    h=a*sg*sin(angle);
    dx=sqrt(a*a-h*h);
    shear=a*a*cg/dx;
    dz=sqrt(a*a-shear*shear);
    ny=cos(angle);
    thick=.0036/ny;
}
float zig(float q){return abs(mod(q+1.,2.)-1.);}
float sat(float q){return clamp(q,0.,1.);}
float hash21(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
}

float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

vec3 acesToneMap(vec3 x) {
    const float a = 2.51;
    const float b = 0.03;
    const float c = 2.43;
    const float d = 0.59;
    const float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
// Closed, vertically mitered skin. Intersect the sawtooth in each sheared row.
// Parallel translations of the two skins give constant normal gauge at all angles.
struct Hit {float t;vec2 uv;vec3 n;float face;};
Hit trace(vec3 ro,vec3 rd){
    Hit hit=Hit(-ro.y/rd.y,vec2(0),vec3(0,1,0),0.);
    float z0=ro.z/dz+3.,rz=rd.z/dz;
    for(int j=0;j<6;j++){
        float sj=1.-2.*float(j&1);
        float y0=z0-float(j);
        float x0=3.+(ro.x-sj*(y0-.5)*shear)/dx;
        float rx=(rd.x-sj*rz*shear)/dx;
        for(int i=0;i<6;i++){
            float si=1.-2.*float(i&1);
            float x=x0-float(i);
            vec3 n=vec3(-si*h/dx,1.,si*sj*h*shear/(dx*dz))*ny;
            float den=rd.y-si*h*rx;
            float f=den<0.?1.:-1.;
            float t=(h*(.5+si*(x-.5))+(f>0.?thick:0.)-ro.y)/(abs(den)<1e-7?1e-7:den);
            vec2 q=vec2(x,y0)+vec2(rx,rz)*t;
            if(t>0. && t<hit.t && max(abs(q.x-.5),abs(q.y-.5))<=.500001)
                hit=Hit(t,q+vec2(i,j),n*f,f);
        }
        float end=rx>0.?0.:6.;
        float t=(end-x0)/(abs(rx)<1e-7?1e-7:rx);
        float v=y0+rz*t;
        float height=ro.y+rd.y*t;
        if(t>0. && t<hit.t && v>=0. && v<=1. && height>=0. && height<=thick)
            hit=Hit(t,vec2(end,v+float(j)),normalize(vec3(1,0,-sj*shear/dz))*sign(end-3.),2.);
    }
    float t=(6.-z0)/rz;
    float u=3.+(ro.x+rd.x*t+.5*shear)/dx;
    float height=ro.y+rd.y*t-h*zig(u);
    if(t>0. && t<hit.t && u>=0. && u<=6. && height>=0. && height<=thick)
        hit=Hit(t,vec2(u,6.),vec3(0,0,1),2.);
    return hit;
}
// The infinite folded height field has slope tan(theta). Clip the bound
// to the footprint and height interval to skip space beyond the cut edges.
float clearance(vec3 p){
    float z=p.z/dz+3.;
    float x=p.x-(zig(z)-.5)*shear;
    float y=h*zig(x/dx+3.);
    float plane=(abs(p.y-y-.5*thick)-.5*thick)*ny;
    return max(max(plane,(abs(x)-3.*dx)*dz/a),max(abs(p.z)-3.*dz,p.y-h-thick));
}
float visibility(vec3 p,vec3 l){
    float t=.002,occ=100.,bestT=.002;
    for(int i=0;i<96;i++){
        vec3 q=p+t*l;
        if(q.y>h+thick+.28*t)break;
        float d=clearance(q);
        if(3.7*d<occ*t){bestT=t;occ=3.7*d/t;}
        if(occ<.001)break;
        t+=clamp(.47*d,.001,.021+.041*t);
    }
    float stepSize=.014+.032*bestT;
    for(int i=0;i<6;i++){
        float lT=max(.0001,bestT-stepSize),rT=bestT+stepSize;
        float left=3.7*clearance(p+l*lT)/lT,right=3.7*clearance(p+l*rT)/rT;
        if(min(left,right)<occ){bestT=left<right?lT:rT;occ=min(left,right);}
        stepSize*=.5;
    }
    return smoothstep(0.,1.,occ);
}
vec3 sampleScene(vec2 screen){
    bool close=uCamMode==1;
    vec3 eye=normalize(close?vec3(.29,.49,1.):vec3(.61,.94,1.));
    vec3 right=normalize(cross(vec3(0,1,0),eye)),up=cross(eye,right);
    vec3 focus=close?vec3(-.5*shear,.50*h,2.68*dz):vec3(0,.45*h,0);
    float scale=close?1.03:mix(2.77,3.14,sat(uOpen));
    vec3 ro=focus+eye*5.+scale*(right*screen.x+up*screen.y);
    Hit hit=trace(ro,-eye);
    vec3 p=ro-eye*hit.t;
    vec3 L=normalize(vec3(.83,.89,-.65)-.24*p);
    if(uLightMode==2)L=normalize(vec3(.97,.29,.26)-.08*p);
    if(uLightMode==3)L=normalize(vec3(.42,.63,-1.)-.12*p);
    vec3 n=hit.n;
    float nl=dot(n,L);
    float sh=nl>0.?visibility(p+n*.00048,L):0.;
    vec3 rgb;
    float fall=exp(-.19*dot(p.xz+vec2(.72,.54),p.xz+vec2(.72,.54)));
    vec3 lamp=vec3(1.28,1.09,.86)*(.32+.74*fall);
    if(hit.face==0.){
        vec2 s=mat2(.8,.6,-.6,.8)*p.xz;
        float grit=.55*vnoise(s*vec2(4,12))+.28*vnoise(s*vec2(34,90))+.17*vnoise(s*204.);
        float ao=1.-.89*exp(-9.*max(0.,clearance(p)));
        rgb=vec3(.046,.071,.091)*(.84+.32*grit)*(lamp*sh*nl+vec3(.22,.31,.43)*ao)*(.54+.58*fall);
    }else{
        // Develop the tessellation to a flat sheet for material sampling.
        vec2 q=vec2(hit.uv.x+cg*zig(hit.uv.y),sg*hit.uv.y);
        vec2 local=fract(hit.uv);
        vec2 edge=min(hit.uv,6.-hit.uv);
        vec2 crease=min(local,1.-local);
        if(edge.x<.5)crease.x=1.-edge.x;
        if(edge.y<.5)crease.y=1.-edge.y;
        float tooth=vnoise(q*99.)-.5;
        float fiber=vnoise(q*vec2(29,161))-.5;
        float fleck=vnoise(mat2(.6,.8,-.8,.6)*q*vec2(170,28))-.5;
        float pulp=vnoise(mat2(.93,-.37,.37,.93)*q*vec2(38,412));
        float grain=.095*(pulp-.5)+.13*tooth+.095*fiber+.075*fleck+.07*(vnoise(q*7.)-.5);
        float d=min(crease.x,crease.y);
        float score=exp(-d*108.);
        float ridge=zig(hit.uv.x);
        float valley=1.-ridge;
        float ao=1.-.73*valley*sin(acos(ny))*smoothstep(0.,.64,edge.x);
        ao*=1.-.56*exp(-crease.y*8.)*(1.-smoothstep(.34,.5,crease.y))*step(.5,abs(zig(floor(hit.uv.x))-zig(floor(hit.uv.y+.5))));
        vec3 base=vec3(.86,.755,.57)*(1.+grain);
        vec3 ambient=vec3(.145,.201,.295)*(.68+.32*ny)*ao;
        ambient+=vec3(.24,.133,.047)*valley*ao;
        if(hit.face<0.){
            base=vec3(.17,.32,.44)*(1.+grain);
            ambient=vec3(.23,.32,.41)*(.13+.87*ridge);
        }
        if(hit.face==2.){
            base=vec3(.83,.68,.46)*(1.+grain*2.);
            ambient=vec3(.45,.47,.49);
        }
        float direct=max(nl+.047*tooth+.032*fiber+.053*(pulp-.5),0.)*sh;
        float fuzz=pow(1.-sat(dot(n,eye)),4.);
        vec3 transmit=vec3(1.,.59,.25)*max(-nl,0.)*(uLightMode==3?.33:.065);
        rgb=base*(ambient+lamp*direct+transmit+.055*fuzz);
        rgb*=1.-.37*score;
        rgb+=score*ridge*vec3(.37,.30,.21);
    }
    if(uLightMode==1)rgb=vec3(dot(rgb,vec3(.2126,.7152,.0722)));
    return pow(acesToneMap(rgb*.87),vec3(1./2.2));
}
void main(){
    vec2 p=gl_FragCoord.xy-.5*uResolution;
    float size=min(.75*uResolution.x,uResolution.y);
    setup();
    vec2 a=vec2(.375,.125),b=vec2(-.125,.375);
    fragColor=vec4(.25*(sampleScene((p+a)/size)+sampleScene((p-a)/size)+sampleScene((p+b)/size)+sampleScene((p-b)/size)),1.);
}
