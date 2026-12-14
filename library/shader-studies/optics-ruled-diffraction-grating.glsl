#version 300 es
// Provenance: gokayfem/glsl-studies@fbd8580b (MIT), optics/lib/03_ruled_diffraction_grating.glsl
// Ruled diffraction grating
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

uniform float uTime;
uniform int uLightMode,uCamMode;
// Rounded distance primitives after Inigo Quilez. ACES fit by K. Narkowicz.
float sq(float x){return x*x;}
float g(float x){return exp(-x*x);}
float rect(vec2 p,vec2 b,float r){
    vec2 q=abs(p)-b+r;
    return length(max(q,0.))+min(max(q.x,q.y),0.)-r;
}
float joinD(float a,float b,float r){
    vec2 q=vec2(a,b)+r;
    return length(max(q,0.))+min(max(q.x,q.y),0.)-r;
}
vec2 addPart(vec2 a,float d,float mat){return d<a.x?vec2(d,mat):a;}
float hexagon(vec2 p){
    p=abs(p);
    return max(p.y,dot(p,vec2(.8660254,.5)));
}
vec2 assembly(vec3 p){
    float base=rect(p.xy,vec2(.498,.354),.029);
    vec2 h=vec2(joinD(base+.008,abs(p.z-.012)-.012,.004),1);
    h=addPart(h,joinD(base,abs(p.z-.052)-.028,.005),2.);
    h=addPart(h,joinD(rect(p.xy,vec2(.410,.296),.005),abs(p.z-.118)-.038,.0035),3.);
    if(abs(p.x)>.315){
        vec2 q=p.xy*sign(p.x)-vec2(.453,.132);
        h=addPart(h,joinD(rect(q,vec2(.031,.048),.009),abs(p.z-.118)-.038,.003),2.);
        h=addPart(h,joinD(rect(q+vec2(.019,0),vec2(.051,.043),.009),abs(p.z-.163)-.007,.002),4.);
        float cap=joinD(length(q)-.024,abs(p.z-.177)-.007,.003);
        h=addPart(h,max(cap,-max(hexagon(q)-.010,.175-p.z)),5.);
    }
    return h;
}
vec3 normalAt(vec3 p){
    vec2 k=vec2(1,-1);
    const float e=.000045;
    return normalize(k.xyy*assembly(p+k.xyy*e).x+k.yyx*assembly(p+k.yyx*e).x+
                     k.yxy*assembly(p+k.yxy*e).x+k.xxx*assembly(p+k.xxx*e).x);
}
vec3 env(vec3 r){
    float a=r.x+.36*r.y;
    return vec3(.017,.023,.036)+vec3(.16,.21,.28)*smoothstep(-.35,.85,r.z)
        +vec3(1.,.89,.72)*1.8*g((a+.63)/.22)
        +vec3(.69,.86,1.)*1.6*g((r.y-.28*r.x-.47)/.115)
        +vec3(.9,.97,1.)*2.1*g((a-.82)/.085);
}
// Angular aperture in direction cosines. Groove-parallel momentum is conserved.
// 4240 nm pitch. Approximate tristimulus sensitivities and three source lines.
vec3 orderColor(float nm){
    vec3 t=(nm-vec3(612,542,458))/vec3(38,32,25);
    vec3 s=exp(-.5*t*t)+vec3(.14,0,.34)*g((nm-418.)/20.);
    return s*(.44+1.35*g((nm-618.)/9.)+1.15*g((nm-548.)/8.)+1.65*g((nm-448.)/9.))
        *smoothstep(380.,415.,nm)*(1.-smoothstep(660.,714.,nm));
}
vec3 optics(vec3 p,vec3 d){
    float phi=6.2831853*fract(uTime/3.);
    // Slit in a plane 5.5 units above the grating. Recover the source
    // direction from its lateral coordinate and conserved groove component.
    float k=.49/1.444+.046*sin(phi-2.513274)+.143*uOpen-p.x/5.5;
    float sz=sqrt(max(0.,1.-d.y*d.y)/(1.+k*k));
    float y=p.y+5.5*d.y/sz-4.84;
    float aperture=(1.-smoothstep(.65,.73,abs(y)))*(1.-.97*g((y-.29)/.029));
    float a=d.x-k*sz;
    vec3 beam=vec3(3.7,3.48,3.08)*(g(a/.0024)+.034*g(a/.008)+.008*g(a/.038));
    beam+=(orderColor(abs(a)*4240.)+.19*orderColor(abs(a)*2120.))*(1.12+.19*tanh(50.*a));
    float edge=rect(p.xy,vec2(.380,.276),.003);
    float milling=noise2(p.xy*vec2(670,4))-.5;
    vec3 r=reflect(d,vec3(0,0,1));
    float line=r.y+.22*r.x+.19*p.y;
    if(uLightMode==2)line+=.18;
    if(uLightMode==3)line+=.08;
    vec3 c=vec3(.017,.023,.036)+vec3(.10,.135,.18)*g((line-.841)/.038)
           +vec3(.09,.079,.068)*g((r.x+.31*p.x-.006)/.09);
    c*=1.+.13*milling;
    c+=beam*aperture*(1.+.04*milling);
    return mix(c,(.21*env(r)+.026)*(1.+.08*milling)+.27*g((edge-.001)/.0008),smoothstep(-.0007,.0007,edge));
}
vec3 shade(vec3 p,vec3 n,vec3 d,float id){
    vec3 L=normalize(uLightMode==2?vec3(-1,.3,.17):uLightMode==3?vec3(.2,1,.46):vec3(-.6,.46,1));
    float grain=noise2((p.xy+p.z)*780.)-.5;
    if(id==0.){
        float sd=rect(p.xy,vec2(.498,.354),.029);
        float shadowDist=rect(p.xy+L.xy*.096,vec2(.502,.36),.029);
        float light=(.24+.76*smoothstep(-.08,.11,shadowDist))*(.22+.78*smoothstep(-.01,.044,sd));
        return vec3(.023,.029,.041)*light*(1.+.37*grain+.23*noise2(p.xy*47.))*
               (.55+1.35*g(length(p.xy+.43*L.xy)/.57));
    }
    vec2 q=p.xy*sign(p.x)-vec2(.453,.132);
    float clip=rect(q+vec2(.019,0),vec2(.051,.043),.009);
    float glass=rect(p.xy,vec2(.410,.296),.005);
    float ao=1.-.76*exp(-max(0.,glass)*76.)*(1.-smoothstep(.08,.13,p.z));
    if(id==2. && p.z<.081){
        float foot=rect(q,vec2(.031,.048),.009);
        ao*=.15+.85*smoothstep(-.002,.017,foot);
        ao*=.42+.58*smoothstep(-.008,.036,rect(q+L.xy*.054,vec2(.041,.053),.013));
    }
    if(id==3.)ao=(.26+.74*smoothstep(.08,.108,p.z))*(.22+.78*smoothstep(-.002,.016,clip));
    if(id==4.)ao=.26+.74*smoothstep(.022,.031,length(q));
    vec3 r=reflect(d,n);
    vec3 light=env(normalize(r+.54*p))*(.53+.47*max(0.,dot(n,L)));
    float brush=noise2(vec2(p.x*11.+p.y*7.,(p.y+p.z)*950.))-.5;
    vec3 c=(vec3(.014,.018,.026)+light*.073)*(1.+.43*grain+.22*brush);
    if(id==1.) c*=.43;
    if(id==3.){
        c=vec3(.021,.079,.071)*(.51+.22*grain)+light*vec3(.11,.22,.19);
        c+=vec3(.09,.25,.19)*g((p.z-.148)/.0017);
        if(p.z>.1559 && n.z>.99)c=optics(p,d);
    }
    if(id==2. && n.z>.99 && p.z<.081){
        float rim=rect(p.xy,vec2(.487,.343),.022);
        c*=1.-.72*g(rim/.0018);
        c+=.069*g((rim-.002)/.0009);
    }
    if(id==4.)c=(light+.04)*vec3(.40,.365,.312)*(1.+.42*brush+.13*grain);
    if(id==5.)c=(light+.025)*.43*(1.+.12*cos(length(q)*3900.))*(.032+.968*smoothstep(.0098,.0103,hexagon(q)));
    return c*ao;
}
vec3 render(vec2 uv){
    vec3 eye=vec3(-.49,-1.31,1.60),aim=vec3(0,0,.039);
    if(uCamMode==1)aim=vec3(-.245,-.073,.155);
    vec3 f=normalize(aim-eye),right=normalize(cross(f,vec3(0,0,1)));
    vec3 d=normalize(f*(uCamMode==1?4.3:1.84)+uv.x*right+uv.y*cross(right,f));
    float t=(.185-eye.z)/d.z;
    for(int i=0;i<66;i++){
        vec3 p=eye+t*d;
        if(p.z<.0001)break;
        vec2 h=assembly(p);
        if(h.x<.000065)return shade(p,normalAt(p),d,h.y);
        t+=h.x;
    }
    return shade(eye-d*eye.z/d.z,vec3(0,0,1),d,0.);
}
void main(){
    vec3 c=vec3(0);
    for(int i=0;i<4;i++){
        vec2 offset=vec2(i%2,i/2)*.5-.25;
        c+=.25*render((gl_FragCoord.xy+offset-.5*uResolution)/min(uResolution.x,uResolution.y));
    }
    c=c*(2.51*c+.03)/(c*(2.43*c+.59)+.14);
    if(uLightMode==1)c=vec3(dot(c,vec3(.2126,.7152,.0722)));
    fragColor=vec4(pow(clamp(c,.00065,1.),vec3(.45455)),1);
}
