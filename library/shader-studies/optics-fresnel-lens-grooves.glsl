#version 300 es
// Provenance: gokayfem/glsl-studies@fbd8580b (MIT), optics/lib/01_fresnel_lens_grooves.glsl
// Fresnel lens grooves
precision highp float;
precision highp int;
uniform vec2 uResolution;
uniform float uOpen;
out vec4 fragColor;

float hashCell(ivec2 p) {
    uint h = uint(p.x)*2246822519u + uint(p.y)*3266489917u + 1597334677u;
    h ^= h >> 16u;
    h *= 2246822519u;
    return float(h ^ (h >> 13u)) / 4294967295.;
}

float noise2(vec2 p) {
    ivec2 i=ivec2(floor(p));
    vec2 f=fract(p);
    f *= f*(3.-2.*f);
    return mix(mix(hashCell(i),hashCell(i+ivec2(1,0)),f.x),
               mix(hashCell(i+ivec2(0,1)),hashCell(i+ivec2(1)),f.x),f.y);
}


vec2 coord() {
    return (gl_FragCoord.xy-.5*uResolution)/min(uResolution.x,uResolution.y);
}

mat2 rotate(float a) {
    return mat2(cos(a),sin(a),-sin(a),cos(a));
}

vec3 cameraRay(vec2 p,vec3 eye,vec3 aim,float focal) {
    vec3 forward=normalize(aim-eye);
    vec3 right=normalize(cross(forward,vec3(0.,0.,1.)));
    return normalize(forward*focal+right*p.x+cross(right,forward)*p.y);
}

uniform float uTime;
uniform int uLightMode,uCamMode;
const float TAU=6.283185307;
const float pitch=.014, aperture=.448, top=.105, base=.075;
float px;
float sq(float x){return x*x;}
float ink(float d){return 1.-smoothstep(-.46*px,.46*px,d);}
float box(vec2 p,vec2 h){return max(abs(p.x)-h.x,abs(p.y)-h.y);}
float repeatD(float p,float period){return abs(mod(p+.5*period,period)-.5*period);}
vec3 chart(vec2 x){
    vec2 p=rotate(-.18)*x;
    float d=box(p,vec2(.843,.616));
    float fibre=noise2(p*588.)-.5;
    float pool=exp(-1.45*dot(p+vec2(.26,-.18),p+vec2(.26,-.18)));
    vec3 mat=vec3(.021,.034,.052)*(.35+.65*pool)*(.5+.6*noise2(p*7.)+.37*noise2(p*64.)+.36*fibre);
    mat*=.52+.48*smoothstep(0.,.01,d);
    if(d>px)return mat;
    vec3 paper=vec3(.73,.677,.55), black=vec3(.006,.009,.013), red=vec3(.88,.105,.022);
    vec2 q=p+vec2(.085,.024);
    float r=length(q);
    float a=atan(q.y,q.x+1.e-8);
    float star=smoothstep(-1.,1.,sin(24.*a)*r/(14.*px));
    float mask=star*ink(r-.202)*ink(.009-r);
    mask=max(mask,ink(abs(r-.209)-.002));
    mask=max(mask,ink(abs(r-.225)-.0008));
    mask=max(mask,ink(max(abs(r-.217)-.004,abs(sin(48.*a))*.0045-.0008)));
    mask=max(mask,ink(max(abs(r-.241)-.011,min(abs(q.x),abs(q.y))-.0014)));
    // Triplets of decreasing spatial period, in both print directions.
    vec2 b=p-vec2(.294,0.);
    for(int i=0;i<4;i++){
        float w=.012-.0025*float(i);
        vec2 v=vec2(abs(b.x)-.054,b.y+.132-float(i)*.09);
        if(b.x<0.)v=v.yx;
        mask=max(mask,ink(max(abs(v.y)-3.*w,min(abs(v.x),abs(abs(v.x)-2.*w))-.5*w)));
    }
    vec2 edges=abs(p);
    mask=max(mask,ink(abs(box(p,vec2(.761,.54)))-.0012));
    vec2 reg=edges-vec2(.691,.463);
    mask=max(mask,ink(min(abs(length(reg)-.023)-.001, min(box(reg,vec2(.037,.001)),box(reg,vec2(.001,.037))))));
    float major=step(repeatD(p.x,.1),.005);
    float tick=ink(repeatD(p.x,.01)-(.00058+.00048*major));
    mask=max(mask,tick*ink(max(edges.x-.601,abs(edges.y-.449)-.011-major*.012)));
    mask=max(mask,ink(max(edges.x-.601,abs(edges.y-.48)-.0012)));
    vec3 c=mix(paper,black,mask);
    c=mix(c,red,ink(box(p+vec2(0,.325),vec2(.76,.012))));
    for(int j=0;j<2;j++){
        vec2 k=vec2(edges.x-.572,p.y-.006);
        if(j==1)k=vec2(p.x-.02,p.y-.313).yx;
        float n=floor(k.y/.047+.5);
        float val=(n+5.)/10.;
        vec3 sw=mix(black,paper*.85,val*val);
        if(p.x<0. && j==0)sw=mix(vec3(.009,.055,.115),vec3(.06,.58,.72),val);
        if(j==1 && n>2.)sw=red;
        c=mix(c,sw,ink(box(vec2(k.x,k.y-.047*n),vec2(.029,.022)))*step(abs(n),5.));
    }
    float rad=length(x);
    float contact=smoothstep(.0,.038,abs(rad-.465));
    float shade=smoothstep(.417,.565,length(x-vec2(.084,-.061)));
    float lamp=.22+.79*pool;
    if(uLightMode==2)lamp=.25+.87*pool*pool;
    if(uLightMode==3)lamp=.73+.51*smoothstep(-.3,.6,x.y);
    c*=lamp*(.075+.925*contact)*(.28+.72*shade)*(.99+.14*fibre+.04*(noise2(x*93.)-.5));
    return mix(mat,c,ink(d));
}
vec3 studio(vec3 v){
    v.xy=rotate(uLightMode==2?1.15:uLightMode==3?-.79:0.)*v.xy;
    float sky=smoothstep(-.28,.84,v.z);
    vec3 c=mix(vec3(.015,.019,.024),vec3(.075,.115,.17),sky);
    float key=abs(v.x-.04*v.z+.17*v.y);
    float cut=smoothstep(.04,.33,v.z)*smoothstep(-.98,-.78,v.y);
    c+=vec3(.69,.86,1.)*cut*(1.6*exp(-sq(key/.12))+7.*exp(-sq((key-.184)/.025)));
    c+=vec3(1.,.83,.58)*smoothstep(.24,.58,v.x)*2.8*exp(-sq((v.y+.31)/.092));
    c+=vec3(.65,.86,1.)*smoothstep(.14,.45,v.y)*3.4*exp(-sq((v.z-.3)/.13));
    return c;
}
float cylinder(vec3 p,vec3 d,float R,float s){
    float a=dot(d.xy,d.xy),b=dot(p.xy,d.xy);
    float det=b*b-a*(dot(p.xy,p.xy)-R*R);
    return det<0.?100.:(-b+s*sqrt(det))/max(a,1.e-9);
}
vec3 mount(vec3 p,vec3 d,vec3 n){
    vec2 radial=normalize(p.xy);
    float a=atan(p.y,p.x+1.e-8);
    float r=length(p.xy);
    float h=p.z;
    float grip=smoothstep(.014,.018,h)*(1.-smoothstep(.063,.067,h))*(1.-abs(n.z));
    float tooth=sin(240.*a);
    float turned=noise2(vec2(950.*(h+r),a*3.))-.5;
    vec3 tangent=vec3(-radial.y,radial.x,0);
    n=normalize(n+grip*.41*tooth*tangent+.022*turned);
    vec3 v=reflect(d,n);
    vec3 light=studio(v);
    float broad=sq(max(0.,dot(radial,vec2(-.82,-.57))));
    vec3 metal=vec3(.017,.024,.034)*(.46+2.3*broad+turned*.24)+.056*light;
    metal*=1.-.39*grip*(.5+.5*cos(240.*a));
    if(abs(h-.072)<.0017||abs(h-.008)<.0012||abs(r-.461)<.0015)
        metal=(.13+light*.38)*vec3(.95,.76,.48);
    if(abs(n.z)>.9){
        metal*=.27;
        metal+=.009*(1.+turned)*(.65+.35*cos(10.*a));
        metal+=vec3(.58,.71,.83)*exp(-sq((r-.472)/.0016))*(.19+broad+3.*pow(max(0.,dot(radial,vec2(.84,.54))),14.));
    }
    return metal*(.31+.69*smoothstep(0.,.02,h));
}
vec3 trace(vec3 eye,vec3 d){
    vec3 p=eye+d*((top-eye.z)/d.z);
    float r=length(p.xy);
    if(r>=.474){
        float t=cylinder(p,d,.474,-1.);
        vec3 wall=p+t*d;
        if(t>=0.&&wall.z>0.)return mount(wall,d,vec3(normalize(wall.xy),0));
        return chart(p.xy-p.z*d.xy/d.z);
    }
    if(r>=aperture)return mount(p,d,vec3(0,0,1));
    // At the crest plane, a ray can reach either the local conical face
    // or its outer reset wall first. Solve depth = slope*(radius-ri).
    float ri=floor(r/pitch)*pitch;
    float m=ri+.5*pitch;
    float sn=m/sqrt(1.25*1.25+m*m);
    float slope=sn/(sqrt(1.49*1.49-sn*sn)-1.);
    vec2 k=d.xy/(-d.z);
    float b=ri-slope*dot(p.xy,k);
    // Test the base of this groove before solving the cone. At grazing
    // incidence the infinite cone can have no forward root.
    bool reset=length(p.xy+k*(slope*pitch))>=ri+pitch;
    float u=pitch;
    if(!reset){
        float c0=max(0.,r*r-ri*ri);
        u=c0/max(1.e-10,sqrt(max(0.,b*b+(1.-slope*slope*dot(k,k))*c0))+b);
    }
    vec3 hit=p+vec3(k,-1.)*(u*slope);

    if(reset)hit=p+d*cylinder(p,d,ri+pitch,1.);
    vec2 radial=hit.xy/max(length(hit.xy),.000001);
    if(reset&&ri+pitch>=aperture-.00001)return mount(hit,d,vec3(-radial,0));
    vec3 n=reset?vec3(-radial,0):normalize(vec3(radial*slope,1));
    vec3 v=reflect(d,n);
    vec3 reflected=studio(v);
    float F=.039+.961*pow(1.-clamp(dot(-d,n),0.,1.),5.);
    vec3 g=refract(d,n,1./1.49);
    vec2 back=hit.xy+g.xy*((base-hit.z)/min(-.0001,g.z));
    vec3 outDir=refract(g,vec3(0,0,1),1.49);
    // A return from the planar back takes a second pass through the facets.
    vec3 bounce=reflect(g,vec3(0,0,1));
    vec2 exitXY=back+bounce.xy*(top-base)/max(.001,bounce.z);
    vec3 exitN=normalize(vec3(-exitXY*.85,-1));
    vec3 skyRay=refract(bounce,exitN,1.49);
    float escape=smoothstep(0.,.56,-dot(skyRay,exitN));
    vec3 ghost=mix(vec3(.025,.053,.085),studio(skyRay),escape);
    vec3 c=vec3(.007,.021,.038)+.18*ghost;
    if(length(back)>.448)c=vec3(.012,.019,.023);
    if(outDir.z<-.0001 && length(back)<.443){
        vec2 target=back-base*outDir.xy/outDir.z;
        if(length(target)<.443){
            // Resolve a small red/blue separation across high-contrast printed edges.
            vec3 blue=refract(d,n,1./1.496);
            vec3 ob=refract(blue,vec3(0,0,1),1.496);
            vec2 shift=hit.xy+blue.xy*((base-hit.z)/blue.z)-base*ob.xy/min(-.001,ob.z)-target;
            shift*=min(1.,.003/max(1.e-6,length(shift)));
            c=vec3(chart(target-.59*shift).r,chart(target).g,chart(target+shift).b)*vec3(.84,.95,.98);
            c=mix(c,ghost,.039+.96*pow(max(0.,1.+outDir.z),5.));
        }else{
            // Stop at the blackened bore before the chart, including grazing exits.
            vec3 start=vec3(back,base);
            vec3 wall=start+outDir*cylinder(start,outDir,.443,1.);
            float fill=smoothstep(0.,base,wall.z);
            c=vec3(.009,.013,.019)*(.32+.85*fill);
        }
    }else if(!reset)c=vec3(.009,.014,.019);
    float edge=exp(-sq(u/.00076))+exp(-sq((pitch-u)/.00042));
    if(reset)edge=.17;
    vec3 scatter=vec3(.26,.42,.53)*(.24+1.3*sq(dot(radial,vec2(-.89,.456))));
    float cut=noise2(vec2(ri*531.,length(hit.xy)*1300.));
    return mix(c,reflected,F)+edge*scatter*(.71+.57*cut);
}
// ACES fit by Krzysztof Narkowicz
vec3 film(vec3 x){
    x=max(x,.002);
    return pow(clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.),vec3(.45455));
}
void main(){
    float phase=TAU*fract(uTime/3.);
    float az=.42+.21*sin(phase)+.43*uOpen;
    float tilt=.636+.119*cos(phase-2.12)+.11*uOpen;
    vec3 eye=vec3(2.35*sin(tilt)*vec2(sin(az),-cos(az)),.057+2.35*cos(tilt));
    vec3 aim=uCamMode==1?vec3(-.235,-.188,.098):vec3(0,0,.031);
    float size=min(uResolution.x,uResolution.y);
    float focal=uCamMode==1?4.85:2.05;
    px=2.35/(size*focal);
    vec3 c=vec3(0);
    for(int i=0;i<9;i++){
        vec2 offset=vec2(float(i%3),float(i/3))-1.;
        vec2 uv=coord()+rotate(.31)*offset/(3.*size);
        c+=film(trace(eye,cameraRay(uv,eye,aim,focal)));
    }
    c/=9.;
    if(uLightMode==1)c=vec3(dot(c,vec3(.2126,.7152,.0722)));
    fragColor=vec4(c,1.);
}
