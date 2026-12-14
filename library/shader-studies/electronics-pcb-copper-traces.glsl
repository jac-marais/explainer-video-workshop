#version 300 es
// Provenance: gokayfem/glsl-studies@fbd8580b (MIT), electronics/lib/03_pcb_solder_mask_and_copper_traces.glsl
precision highp float;
precision highp int;

uniform vec2 uResolution;
uniform float uTime;
uniform float uOpen;
uniform int uLightMode;
uniform int uCamMode;

out vec4 fragColor;
float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float sdBox2(vec2 p, vec2 b) {
    vec2 d = abs(p) - b;
    return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}

float sdRoundBox2(vec2 p, vec2 b, float r) {
    return sdBox2(p, b - r) - r;
}

float seg(vec2 p,vec2 a,vec2 b){
    vec2 pa = p - a;
    vec2 ba = b - a;
    float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    return length(pa - ba * h);
}

// PCB solder mask and copper traces | dimensions in mm
// Tetrahedral normal (Inigo Quilez), filmic fit (Krzysztof Narkowicz).
const vec2 A=vec2(-4.6,0), B=vec2(4.85,.55);
float aa,travel;
float sq(float x){return x*x;}
float cover(float d){return 1.-smoothstep(-aa,aa,d);}
float side(float t){return t<0.?-1.:1.;}
vec2 side(vec2 t){return vec2(side(t.x),side(t.y));}
float pins(float u,float n){return u-.5*clamp(floor(2.*u)+.5,-n,n);}
vec2 fold(vec2 q){q=abs(q);return vec2(max(q.x,q.y),min(q.x,q.y));}
float lands(vec2 p,float n,float r,float halfLen){
    vec2 s=fold(p);
    return sdRoundBox2(vec2(s.x-r,pins(s.y,n)),vec2(halfLen,.129),.046);
}
// A family of independent 45-degree escapes, each ending in its own drill.
void fan(vec2 q,int count,float root,inout float tr,inout vec2 via){
    vec2 orient=side(q);q=abs(q);
    for(int i=0;i<count;i++){
        float k=float(i), x=.25+.5*k, y=root+.38*(4.-k);
        vec2 a=vec2(x,y), b=a+(.19+.36*k), end=vec2(b.x,6.18);
        tr=min(tr,min(seg(q,vec2(x,root-.75),a),min(seg(q,a,b),seg(q,b,end)))-.085);
        if(length(q-end)<length(via))via=(q-end)*orient;
    }
}
void drill(vec2 v,inout vec2 via){if(dot(v,v)<dot(via,via))via=v;}
struct Art{float gold,trace,hole,cut;vec2 radial;};
Art artwork(vec2 q){
    vec2 a=q-A,b=q-B;
    float pad=min(lands(a,3.5,2.65,.49),lands(b,4.5,3.12,.54));
    pad=min(pad,sdRoundBox2(b,vec2(1.84),.13));
    vec2 via=b-clamp(round(b/.98),-1.,1.)*.98;
    float t=100.;
    fan(a,4,3.53,t,via);
    fan(b,5,4.01,t,via);
    for(int j=0;j<8;j++){
        float k=float(j)-3.5, y=k*.5;
        vec2 s=vec2(-.34-.208*k,y),e=s+.55;
        t=min(t,min(seg(q,vec2(-1.95,y),s),min(seg(q,s,e),seg(q,e,vec2(1.73,y+.55))))-.086);
    }
    // Ten right-hand breakout tracks and four passive footprints to the left.
    vec2 r=vec2(b.x,abs(b.y));
    for(int i=0;i<5;i++){
        float k=float(i), y=.25+.5*k;
        vec2 s=vec2(5.43-.32*k,y),e=s+.19+.36*k;
        vec2 end=vec2(6.76,e.y);
        t=min(t,min(seg(r,vec2(3.12,y),s),min(seg(r,s,e),seg(r,e,end)))-.085);
        drill((r-end)*vec2(1,side(b.y)),via);
    }
    vec2 l=vec2(-a.x,abs(a.y));
    for(int i=0;i<2;i++){
        float k=float(i),y=.75+k*1.75;
        vec2 c=l-vec2(5.32,y);
        pad=min(pad,sdRoundBox2(vec2(abs(c.x)-.7,c.y),vec2(.39,.435),.068));
        t=min(t,seg(l,vec2(6.02,y),vec2(7.05,y))-.15);
        drill((l-vec2(7.05,y))*vec2(-1,side(a.y)),via);
        vec2 s=vec2(3.74-.37*k,.25+k);
        t=min(t,min(seg(l,vec2(2.65,s.y),s),seg(l,s,s+y-s.y))-.092);
        t=min(t,seg(l,s+y-s.y,vec2(4.62,y))-.092);
    }
    drill(vec2(q.x-clamp(round(q.x/1.5),-6.,6.)*1.5,q.y-side(q.y)*8.),via);
    drill(vec2(q.x-side(q.x)*13.1,q.y-clamp(round(q.y/1.45),-3.,3.)*1.45),via);
    vec2 m=abs(q)-vec2(11.65,6.75);
    float fid=min(length(q-vec2(-9.21,4.92)),length(q-vec2(9.69,-4.73)));
    float gold=min(min(pad,fid-.35),min(length(via)-.294,length(m)-1.51));
    float hole=min(length(via)-.137,length(m)-.94);
    vec2 radial=length(via)-.137<length(m)-.94?via:m*side(q);
    // Perimeter copper pour joins stitching vias, clears the two fan-outs.
    float clearance=min(min(pad,fid-.35),length(m)-1.51);
    float pour=max(sdRoundBox2(q,vec2(13.62,8.63),.85),-sdRoundBox2(q,vec2(12.34,7.34),1.7));
    t=min(t,max(pour,.25-clearance));
    float cut=q.x-mix(16.,-.2,smoothstep(0.,1.,uOpen))-.14*q.y-.09*sin(2.8*q.y)-.13*sin(q.y);
    return Art(gold,t,hole,max(cut,.74-fid),radial);
}
float relief(Art a){
    float w=max(.046,aa);
    return .038*(1.-smoothstep(-w,w,min(a.gold,a.trace)))
        +.021*(1.-smoothstep(-w,w,a.cut))*smoothstep(-w,w,a.gold+.04)
        -.032*(1.-smoothstep(-w,w,a.hole));
}
float silk(vec2 q){
    vec2 a=q-A,b=q-B;
    float d=max(abs(sdBox2(a,vec2(3.32)))-.062,2.14-min(abs(a.x),abs(a.y)));
    d=min(d,max(abs(sdBox2(b,vec2(3.83)))-.062,2.61-min(abs(b.x),abs(b.y))));
    d=min(d,min(length(a+3.02),length(b+3.48))-.164);
    d=min(d,abs(length(abs(q)-vec2(11.65,6.75))-1.79)-.053);
    vec2 p=q.x<0.?q-vec2(-1.58,-4.18):q-vec2(.57,-4.16);
    d=min(d,max(abs(sdRoundBox2(p,vec2(.20,.33),.15))-.059,-p.y-.25));
    p.x-=.64;
    if(q.x<0.){
        d=min(d,min(seg(p,vec2(0,-.29),vec2(0,.33)),seg(p,vec2(-.16,-.13),vec2(0,-.29)))-.062);
    }else{
        d=min(d,min(min(seg(p,vec2(-.18,-.29),vec2(.18,-.29)),seg(p,vec2(.18,-.29),vec2(.18,-.09))),
            min(seg(p,vec2(.18,-.09),vec2(-.18,.33)),seg(p,vec2(-.18,.33),vec2(.18,.33))))-.06);
    }
    vec2 c=vec2(q.x+9.92,abs(abs(q.y)-1.625)-.875);
    return min(d,max(abs(sdBox2(c,vec2(1.29,.62)))-.053,abs(c.x)-.93));
}
// Molded QFN with a concave pin-one index and solder rising at wettable ends.
vec2 chip(vec3 p){
    vec2 s=fold(p.xz);
    float body=max(sdRoundBox2(p.xz,vec2(2.5),.086),abs(p.y-.561)-.429);
    body=max(body,(s.x+p.y-3.417)*.7071);
    body=max(body,.27-length(p-vec3(-1.81,1.167,-1.81)));
    float fillet=max(sdRoundBox2(vec2(pins(s.y,3.5),s.x-2.58),vec2(.115,.394),.044),abs(p.y-.168)-.130);
    fillet=max(fillet,.412-length(vec2(s.x-2.89,p.y-.492)));
    return vec2(body,fillet);
}
float packageDist(vec3 p){vec2 v=chip(p);return min(v.x,v.y);}
vec3 normalChip(vec3 p){
    vec2 k=vec2(1,-1);
    return normalize(k.xyy*packageDist(p+k.xyy*.012)+k.yyx*packageDist(p+k.yyx*.012)
       +k.yxy*packageDist(p+k.yxy*.012)+k.xxx*packageDist(p+k.xxx*.012));
}
float code(vec2 p){float d=8.;
{ vec2 v=p/0.088+vec2(17.5,7); int idx=int(floor(v.x/6.));int mask=0;
if(idx==0)mask=18536305;
if(idx==1)mask=18157905;
if(idx==2)mask=31502431;
if(idx==3)mask=33044542;
if(idx==4)mask=17332767;
if(idx==5)mask=2195026;
v.x-=float(idx)*6.;ivec2 cell=ivec2(clamp(floor(v),vec2(0),vec2(4))); if(((mask>>(cell.y*5+4-cell.x))&1)==1)d=min(d,sdBox2(v-vec2(cell)-.5,vec2(.48))*0.088);}
{ vec2 v=p/0.059+vec2(17.5,-11); int idx=int(floor(v.x/6.));int mask=0;
if(idx==0)mask=18415150;
if(idx==1)mask=0;
if(idx==2)mask=33044542;
if(idx==3)mask=2195026;
if(idx==4)mask=15255086;
if(idx==5)mask=8654943;
v.x-=float(idx)*6.;ivec2 cell=ivec2(clamp(floor(v),vec2(0),vec2(4))); if(((mask>>(cell.y*5+4-cell.x))&1)==1)d=min(d,sdBox2(v-vec2(cell)-.5,vec2(.48))*0.059);}
return d;}
// Reflected inspection strip intersects the light tent above the board.
vec3 tent(vec3 p,vec3 n,vec3 v,float blur){
    vec3 r=reflect(-v,n);
    vec2 uv=r.xz+p.xz*.054;
    float s=uv.x+.56*uv.y-travel;
    float strip=exp(-sq(s/(.105+blur)))*(.13/(.13+blur));
    float fill=exp(-sq((uv.y+.98-.22*uv.x)/(.18+blur)));
    if(uLightMode==3)fill+=1.1*exp(-sq((uv.y+1.06)/.21));
    float rim=exp(-sq((uv.x-.81)/(.09+blur)));
    float front=exp(-sq((uv.y-.68)/(.16+blur)));
    return vec3(.11,.124,.148)+vec3(1.,.95,.83)*(strip*3.95+front*1.25)
        +vec3(.71,.88,1.)*(fill*.56+rim*2.25)+.18*smoothstep(-.15,.58,uv.x);
}
float board(vec3 p){
    return max(sdRoundBox2(p.xz,vec2(14.,9.),.96),abs(p.y+.8)-.8);
}
vec3 scene(vec2 uv){
    bool macro=uCamMode==1;
    vec3 target=macro?vec3(.26,.2,.15):vec3(0,-.42,1.39);
    vec3 eye=normalize(vec3(-.365,1.08,1.05));
    vec3 right=normalize(cross(vec3(0,1,0),eye)),up=cross(eye,right);
    vec3 v=normalize(eye*2.6-right*uv.x-up*uv.y);
    vec3 ro=target+eye*(macro?23.:69.);
    vec3 p=ro-v*(ro.y/v.y);
    vec2 q=p.xz;
    vec3 light=normalize(vec3(-.48+.65*travel,1.,-.7));
    if(uLightMode==2)light=normalize(vec3(-1,.23,.18));
    if(uLightMode==3)light=normalize(vec3(.22,.41,-1));
    float incident=.48+.72*light.y;
    if(uLightMode==3) incident*=1.-.44*clamp(q.y/9.,-1.,1.);

    vec3 cp=p+v*(1./v.y)-vec3(A.x,0,A.y);
    if(max(abs(cp.x),abs(cp.z))<4.7){
        for(int i=0;i<36;i++){
            float h=packageDist(cp);
            if(h<.0015){
                vec3 n=normalChip(cp);
                float grain=noise2(cp.xz*34.+cp.y*30.)-.5;
                vec3 world=cp+vec3(A.x,0,A.y);
                vec2 mat=chip(cp);
                if(mat.y<mat.x)return tent(world,n,v,.085)*vec3(.54,.59,.60)*(.32+1.38*cp.y);
                float etch=cover(code(cp.xz))*step(.96,cp.y);
                vec3 resin=vec3(.008,.009,.011)*(1.+.63*grain)+etch*.155;
                return (resin*(.54+max(0.,dot(n,light)))+tent(world,n,v,.34)*.021*(1.+grain*.65))
                    *(.55+.45*smoothstep(.12,.52,cp.y));
            }
            cp-=h*v;
            if(cp.y<.039)break;
        }
    }
    if(board(p+vec3(0,-.01,0))>0.){
        vec3 h=p;
        for(int j=0;j<48;j++){
            float d=board(h);
            if(d<.001){
                float fiber=noise2(vec2((h.x+h.z)*26.,h.y*49.));
                float ply=.5+.5*sin(h.y*28.+fiber*.8);
                return vec3(.163,.145,.084)*(.42+.36*fiber+.18*ply)*(.45+.55*smoothstep(-1.6,0.,h.y));
            }
            h-=d*v;
            if(h.y< -1.6)break;
        }
        vec2 floorPt=q-1.6*v.xz/v.y;
        float dist=sdRoundBox2(floorPt,vec2(14,9),.96);
        float sh=sdRoundBox2(floorPt+1.6*light.xz/light.y,vec2(14,9),.96);
        return vec3(.028,.036,.047)*(.66+.44*noise2(floorPt*.09)+.15*noise2(floorPt*17.))
              *(.24+.76*smoothstep(-1.1,1.4,sh))*(.28+.72*smoothstep(0.,2.,dist));
    }
    Art a=artwork(q);
    vec2 e=vec2(.018,0);
    Art x=artwork(q+e),y=artwork(q+e.yx);
    vec2 gradient=(vec2(relief(x),relief(y))-relief(a))/e.x;
    float grit=noise2(q*33.)-.5;
    float roll=noise2(q*vec2(7,48))-.5;
    float rough=noise2(q*2.2)-.5;
    float weave=cos(q.x*20.)*cos(q.y*22.);
    vec3 n=normalize(vec3(-gradient.x+.033*grit+.008*rough,1.,-gradient.y+.026*roll));
    float metal=cover(a.gold), mask=cover(a.cut), copper=cover(a.trace);
    float ink=cover(silk(q))*mask;
    float sh=1.,ao=1.-.73*exp(-max(0.,sdBox2(q-A,vec2(2.5)))*3.);
    for(int j=1;j<=8;j++){
        float f=float(j)/8.;
        sh=min(sh,smoothstep(-.39*f,.39*f,sdBox2(q-A+light.xz*f/light.y,vec2(2.5))));
    }
    float power=(.52+.48*sh)*(.52+.63*max(0.,dot(n,light)))*incident;
    vec3 reflection=tent(p,n,v,.115);
    vec3 base=mix(vec3(.30,.201,.073)*(1.+.14*weave),vec3(.002,.044,.029)*(1.+.057*weave),mask);
    vec3 track=mix(vec3(.83,.219,.082)*reflection*.79,vec3(.011,.163,.074),mask);
    vec3 resin=mix(base,track,copper)*(1.+.11*rough+.07*grit);
    vec3 col=resin*power+reflection*(.013+.017*mask)*(1.+.25*roll)*(.38+.62*sh);
    col=mix(col,vec3(.78,.81,.72)*power*(1.+grit*.24),ink);
    vec3 gold=vec3(.89,.395,.062)*tent(p,n,v,.049)*(1.+.30*roll+.22*grit+.16*rough);
    col=mix(col,gold*(.62+.38*sh),metal);
    if(a.hole<aa){
        vec2 dir=-normalize(v.xz);
        float radius=length(abs(q)-vec2(11.65,6.75))<1.1?.94:.137;
        float proj=dot(a.radial,dir);
        float run=max(0.,sqrt(max(0.,proj*proj+sq(radius)-dot(a.radial,a.radial)))-proj);
        vec2 inward=-(a.radial+dir*run)/radius;
        float depth=run*v.y/length(v.xz);
        float glint=exp(-sq((inward.x+.32)/.17))+.45*exp(-sq((inward.x-.66)/.29));
        vec3 wall=vec3(.82,.38,.092)*(.19+1.65*glint)*exp(-depth*2.4)*(1.+.34*roll);
        col=mix(col,vec3(.007)+wall*(1.-smoothstep(1.58,1.62,depth)),cover(a.hole));
    }
    return col*ao;
}
void main(){
    float phase=6.28318530718*fract(uTime/3.);
    travel=.04+.72*cos(phase-.86);
    aa=(uCamMode==1?6.3:17.)/uResolution.y;
    vec3 c=vec3(0);
    for(int i=0;i<4;i++){
        vec2 offset=vec2(i<2?-.125:.125,i%2==0?-.125:.125);
        offset=mat2(1.,2.,-2.,1.)*offset;
        c+=scene((gl_FragCoord.xy+offset-.5*uResolution)/uResolution.y)*.25;
    }
    c=max(c,vec3(0));
    c=pow(.933*clamp(c*(2.51*c+.03)/(c*(2.43*c+.59)+.14),0.,1.),vec3(.454545));
    if(uLightMode==1)c=vec3(dot(c,vec3(.2126,.7152,.0722)));
    fragColor=vec4(c,1.);
}
