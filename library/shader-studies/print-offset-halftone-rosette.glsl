#version 300 es
// Provenance: gokayfem/glsl-studies@fbd8580b (MIT), print/lib/05_offset_halftone_rosette.glsl
// Offset halftone rosette
precision highp float;
precision highp int;
uniform vec2 uResolution;
uniform float uOpen;
uniform float uTime;
uniform int uCamMode, uLightMode;
out vec4 fragColor;

float hash2(vec2 cell) {
    uvec2 v = uvec2(ivec2(floor(cell)));
    uint n = (v.x * 1597334677u) ^ (v.y * 3812015801u);
    n = (n ^ (n >> 16u)) * 2246822519u;
    return float(n ^ (n >> 13u)) / 4294967296.;
}

float noise2(vec2 p) {
    vec2 cell = floor(p), f = fract(p);
    f = f*f*(3.-2.*f);
    return mix(mix(hash2(cell),hash2(cell+vec2(1,0)),f.x),
               mix(hash2(cell+vec2(0,1)),hash2(cell+1.),f.x), f.y);
}

float cloud(vec2 p) {
    return .52*noise2(p)+.27*noise2(p*2.13+5.)+.14*noise2(p*4.37-9.)+.07*noise2(p*9.17);
}

mat2 rot(float a) { return mat2(cos(a),sin(a),-sin(a),cos(a)); }

vec2 pulpMat(vec2 uv){
    float height=0.,occlusion=0.;
    for(int sheet=0;sheet<3;sheet++){
        vec2 q=rot(.29+1.08*float(sheet))*(uv+.0019*vec2(noise2(uv*73.),noise2(uv*96.+9.)))*vec2(54.,116.)+float(sheet)*15.37;
        vec2 cell=floor(q),f=fract(q)-.5;
        for(int j=-1;j<=1;j++){
            vec2 id=cell+vec2(j,0);
            float seed=hash2(id+vec2(19.,37.));
            vec2 offset=vec2(.37*(seed-.5),.70*(hash2(id+81.)-.5));
            vec2 t=f-vec2(j,0)-offset;
            float s=clamp(t.x/(.33+.53*seed),-1.,1.);
            float dy=t.y-s*(hash2(id+9.)-.5)*.45-.075*sin(3.*s+seed*5.);
            float radius=(.08+.11*seed)*sqrt(max(0.,1.-s*s));
            float ribbon=clamp(1.-abs(dy)/max(.005,radius),0.,1.);
            float taper=1.-smoothstep(.37,.5,abs(f.y));
            height+=taper*ribbon*(.15+.20*seed);
            occlusion+=taper*exp(-pow(abs((dy+.13)/.085),2.))*(1.-s*s)*.14;
        }
    }
    return vec2(height,occlusion);
}

vec2 frame() {
    return (2.*gl_FragCoord.xy-uResolution.xy)/min(uResolution.y,uResolution.x*.9);
}

// Illustration coordinates are fixed to the stock, independent of plate angle.
float sq(float x){return x*x;}
float widthAt(float t){
    return sqrt(max(0.,1.-t*t))*(.524-.225*t-.144*exp(-sq((t-.46)/.31)));
}
vec4 separation(vec2 p){
    vec2 q=rot(.32)*(p-vec2(-.012,-.018));
    float t=(q.y+.06)/.80;
    q.x+=.016*sin(6.*t)+.006*sin(16.*t);
    float w=widthAt(t);
    float edge=max(abs(q.x)-w,abs(t)-1.);
    float z=sqrt(max(0.,w*w-q.x*q.x));
    float slope=(widthAt(t+.003)-widthAt(t-.003))/.0048;
    vec3 n=normalize(vec3(q.x,-slope*w,z)+vec3(0,0,.00001));
    float light=max(0.,dot(n,normalize(vec3(-.66,.58,.55))));
    float mottling=cloud(q*15.);
    float shade=clamp(.96-.84*light-.16*n.z+.25*(mottling-.5),0.,1.);
    float blush=smoothstep(-.19,.32,q.x+.32*t+.39*(mottling-.5));
    vec4 skin=mix(vec4(.04,.09,.90,0.),vec4(.52,.49,.99,.51),shade*shade);
    skin=mix(skin,mix(vec4(.0,.65,.91,.01),vec4(.33,.98,.88,.47),shade*shade),blush);
    skin+=vec4(.06,.19,.02,.11)*smoothstep(.68,.92,noise2(q*62.));
    skin*=1.-.74*exp(-sq((q.x+.269)/.125)-sq((q.y+.012)/.18));
    float socket=exp(-sq(q.x/.079)-sq((q.y-.681)/.034));
    skin+=socket*vec4(.35,.28,.08,.54);
    // Projected footprint and tight occlusion just under the low point.
    vec2 d=p-vec2(-.0763,-.8673);
    float shadowTone=.59*exp(-sq((d.x-.34)/.49)-sq((d.y-.102*d.x)/.069))
             +.96*exp(-sq(d.x/.205)-sq(d.y/.029));
    vec4 ink=mix(vec4(.52,.46,.42,.64)*shadowTone,skin,1.-smoothstep(-.004,.004,edge));
    float s=clamp((q.y-.68)/.31,0.,1.);
    vec2 root=vec2(.004+.046*s+.111*s*s,.68+.31*s);
    float branch=length(q-root)-(.026-.011*s+.009*smoothstep(.88,1.,s));
    ink=mix(ink,vec4(.39,.68,.91,.69),1.-smoothstep(-.002,.003,branch));
    // Petiole joins stem at s=.43, then widens into a folded blade.
    vec2 a=q-vec2(.044,.8133);
    float u=clamp(a.x/.69,0.,1.);
    float mid=.122*sin(3.41*u)+.084*u;
    float v=a.y-mid;
    float b=clamp((u-.095)/.905,0.,1.);
    float halfW=.145*pow(max(.00001,sin(3.14159*b)),.86)*(1.16-.4*b);
    halfW*=1.+.041*sin(99.*b)+.03*sin(32.*b);
    float rim=max(abs(v)-max(.014*(1.-u),halfW),max(-a.x,a.x-.69));
    float ribs=abs(fract(6.*b-4.7*abs(v)-4.2*v*v)-.5);
    vec4 green=mix(vec4(.87,.38,.86,.37),vec4(.66,.13,.92,.07),smoothstep(-.015,.01,v)+.12*sin(11.*b));
    green*=1.-.44*exp(-sq(ribs/.089))-.74*exp(-sq(v/.011))*smoothstep(.08,.2,u);
    return clamp(mix(ink,green,1.-smoothstep(-.002,.003,rim)),0.,1.);
}
float pixelPitch;
vec2 plate(vec2 p,float angle,float freq,int channel,vec2 registerOffset,vec2 paper,vec4 target){
    mat2 axes=rot(angle);
    vec2 st=(axes*p)*freq+registerOffset;
    vec2 cell=floor(st+.5);
    vec2 center=transpose(axes)*(cell-registerOffset)/freq;
    float cov=mix(separation(center)[channel],target[channel],.72);
    vec2 delta=st-cell;
    float v=cos(6.2831853*delta.x)+cos(6.2831853*delta.y);
    const float cut[9]=float[9](2.,1.627,1.289,.994,.733,.505,.305,.133,0.);
    float area=clamp(min(cov,1.-cov)*16.,0.,7.9999);
    int i=int(area);
    float limit=mix(cut[i],cut[i+1],fract(area))*sign(.5-cov);
    float tooth=paper.x-.16;
    float edge=v-limit+.138*tooth+.091*(noise2(p*340.+float(channel)*21.)-.5);
    // Analytic spot gradient avoids differentiating a derivative in relief.
    float pitch=pixelPitch*freq;
    float aa=clamp(3.55*pitch*length(sin(6.2831853*delta)),.034,1.35);
    float weight=smoothstep(-aa,aa,edge)*smoothstep(.00025,.012,cov);
    weight=mix(weight,cov,smoothstep(.34,.78,pitch));
    float ridge=weight*exp(-edge*edge/.060);
    return vec2(weight,ridge);
}
vec3 spot(vec2 p){
    vec2 relief=pulpMat(p*.94);
    vec4 target=separation(p);
    vec2 c=plate(p,.261799,44.,0,vec2(.04,.15),relief,target);
    vec2 m=plate(p,1.308997,44.,1,vec2(.13,-.06),relief,target);
    vec2 y=plate(p,0.,44.,2,vec2(.23,.13),relief,target);
    vec2 k=plate(p,.785398,44.,3,vec2(-.03,.09),relief,target);
    // Progressive proof: show the key, then Y, M and C on the same sheet.
    float phase=6.2831853*fract(uTime/3.);
    float front=.42-1.72*cos(phase-2.513274+3.141593);
    float x=p.x+.17*p.y;
    y*=smoothstep(x-.065,x+.065,front+.39);
    m*=smoothstep(x-.065,x+.065,front);
    c*=smoothstep(x-.065,x+.065,front-.39);
    float fibers=.00049*relief.x+.00051*cloud(p*82.);
    float h=fibers+.00021*c.x+.00022*m.x+.00017*y.x+.00024*k.x+
            .00028*(c.y+m.y+y.y+k.y);
    vec2 dx=dFdx(p),dy=dFdy(p);
    float det=dx.x*dy.y-dx.y*dy.x;
    vec2 grad=vec2(dFdx(h)*dy.y-dFdy(h)*dx.y,dx.x*dFdy(h)-dy.x*dFdx(h))/max(.0000001,det);
    vec3 n=normalize(vec3(-grad,1.));
    float pores=.90+.22*noise2(p*280.)-.06*relief.y;
    vec3 density=c.x*vec3(2.80,.52,.24)+m.x*vec3(.09,2.74,1.22)
           +y.x*vec3(.013,.118,3.16)+k.x*vec3(2.45,2.42,2.31);
    vec3 paperColor=vec3(.91,.838,.690)*(.96+.043*cloud(p*11.));
    vec3 body=paperColor*exp(-density*pores);
    float stacked=c.x+m.x+y.x+k.x;
    float spec=.012*stacked*pow(max(0.,dot(n,normalize(vec3(-.26,.16,1.)))),32.);
    vec3 light=normalize(vec3(-.73,.46,.73));
    if(uLightMode==2) light=normalize(vec3(.98,.24,.17));
    if(uLightMode==3) light=normalize(vec3(.1,1.,.45));
    float illumination=.45+.79*max(0.,dot(n,light));
    if(uLightMode==3) illumination+=.24+.17*(cloud(p*21.)-.5);
    return body*illumination+spec;
}
void main(){
    vec2 screen=frame();
    float zoom=max(1.+2.6*max(0.,uOpen),uCamMode==1?2.5:1.);
    vec2 p=(screen*1.115+vec2(.044,-.003))/zoom+vec2(.012,-.30)*(1.-1./zoom);
    pixelPitch=length(dFdx(p));
    vec3 color=spot(p);
    color=pow(max(color/(.94+.18*color),vec3(0.)),vec3(.4545));
    if(uLightMode==1) color=vec3(dot(color,vec3(.2126,.7152,.0722)));
    fragColor=vec4(color,1.);
}
