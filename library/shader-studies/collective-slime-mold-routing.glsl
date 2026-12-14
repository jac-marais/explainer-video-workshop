#version 300 es
// Provenance: gokayfem/glsl-studies@fbd8580b (MIT), collective/lib/10_slime_mold_route_selection.glsl
precision highp float;
precision highp int;
uniform vec2 uResolution;
uniform float uTime,uOpen;
uniform int uLightMode,uCamMode;
out vec4 fragColor;
vec2 hash(vec2 p){
 uvec2 q=uvec2(ivec2(p));
 q=q*1664525u+1013904223u;
 q.x+=q.y*2246822519u;q.y+=q.x*3266489917u;
 q^=q>>16u;q*=2246822519u;q^=q>>13u;
 return vec2(q)/4294967296.;
}
vec2 n(vec2 p){
 vec2 i=floor(p),f=p-i;f=f*f*(3.-2.*f);
 return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y)-.5;
}
// Split one scrambled lattice index into a pair of jitter coordinates.
vec2 site(vec2 b){
 uvec2 k=uvec2(ivec2(b));
 uint x=k.x*2891336453u+k.y*747796405u+15731u;
 x=(x^(x>>16u))*2246822519u;
 return vec2(x&65535u,x>>16u)*(1./65536.);
}
float mesh(vec2 p){
 vec2 b=floor(p),f=p-b;float a=9.,c=9.;
 for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){
 vec2 o=vec2(i,j),r=o+.11+.78*site(b+o)-f;
 float d=dot(r,r);c=min(c,max(d,a));a=min(a,d);
 }
 return sqrt(c)-sqrt(a);
}
float sq(float x){return x*x;}
float path(vec2 p,vec2 a,vec2 b,float w,float v){
 vec2 d=b-a;float t=clamp(dot(p-a,d)/dot(d,d),0.,1.);
 return mix(w,v,t)-length(p-a-t*d);
}
vec3 oat(vec2 p,vec2 a,vec2 rot){
 vec2 q=mat2(rot, -rot.y,rot.x)*(p-a);
 return vec3(q,length(q*vec2(1.,1.57)));
}
vec3 film(vec3 x){return clamp(x*(2.51*x+.03)/(x*(2.43*x+.59)+.14),0.,1.);}
void main(){
 float time=6.2831853*fract(uTime/3.);
 vec2 p=(2.*gl_FragCoord.xy-uResolution)/uResolution.y;
 if(uCamMode==1)p=p*.4+vec2(-.23,-.06);
 float px=(uCamMode==1?.8:2.)/uResolution.y;
 float m=uOpen==0.? .5+.5*sin(time-.8):uOpen;
 vec2 A=vec2(.72+.17*m,.36+.29*m),B=vec2(.92-.24*m,-.42-.27*m);
 vec2 l=n(p*3.4),s=n(p*10.7+2.),f=n(p*38.),g=n(p*137.),gr=n(p*351.);
 vec2 q=p+.136*l+.039*s+.007*f+.0011*g;
 vec2 root=vec2(-.91,-.32),fork=vec2(-.27,.02),top=vec2(.15,.42),bot=vec2(.26,-.29);
 float wave=sin(19.*q.x-2.*time+q.y*7.);
 // Delayed hydraulic response. Keep the manual endpoints stable.
 float flow=uOpen==0.?.5+.5*sin(time-1.17+.29*q.x):m;
 float w=.002+.045*flow,v=.002+.045*(1.-flow);
 float d=max(path(q,vec2(-1.5,-.8),root,.075,.063),path(q,root,fork,.063,.042));
 d=max(d,max(path(q,fork,top,w,w*.8),path(q,top,A,w*.8,w)));
 d=max(d,max(path(q,fork,bot,v,v*.8),path(q,bot,B,v*.8,v)));
 d=max(d,path(q,top,bot,.012,.016));
 d=max(d,path(q,root,vec2(-.72,.62),.037,.006));
 d+=.003*wave+.003*f.x+.009*s.y+.0009*g.x;
 float da=length(q-A),db=length(q-B);
 float fan=max(.36-length(q-root),max(.15+.19*m-da,.34-.19*m-db));
 fan+=.12*s.y+.093*f.y+.031*g.y+.017*sin(time+q.x*22.);
 float vigor=mix(1.-m,m,smoothstep(-.16,.18,q.y));
 float region=max(fan+.076,d+.19+.153*s.x+.11*l.y+.12*(vigor-.6)*smoothstep(-.29,.08,q.x));
 // Outside the occupied band all three ridges are clipped by region.
 float net=1.,lace=1.,fine=1.;
 if(region>-.012){
   net=mesh(q*4.2);
   lace=mesh(q*11.7);
   fine=mesh(q*29.);
 }
 float grow=smoothstep(-.04,.32,region);
 float veins=max((.145*grow-net)*.132,(.15*grow-lace)*.039);
 veins=max(veins,(.23*grow-fine)*.012);
 veins=min(veins,region);
 float flesh=max(d,max(veins,min(fan,.008+.047*fan-.023*lace+.003*g.y)));
 float mask=smoothstep(-px*.68,px*.68,flesh);
 float arc=max(0.,d);
 float tube=sqrt(arc*max(.002,.147-arc));
 float z=max(tube*.57,sqrt(max(0.,flesh))*.123);
 z+=mask*(.00064*g.x+.0004*gr.y+.0016*f.y);
 vec3 kernel=p.y>0.?oat(p,A,vec2(.81,-.59)):oat(p,B,vec2(1.06,.54));
 vec2 uv=kernel.xy;
 float food=kernel.z+.017*f.y+.007*g.x+.003*gr.y;
 float seed=1.-smoothstep(.133-px,.133+px,food);
 float line=uv.y+.009*sin(uv.x*33.)+.005*f.x;
 float split=exp(-sq(line/.008)-sq((uv.x+.021)/.099));
 float fiber=0.; if(food<.15)fiber=n(uv*vec2(29.,303.)+3.*line).x;
 float wood=n(p*vec2(12.,2.)+l).x+.5*n(p*vec2(48.,7.)+s).x+.29*f.x+.12*g.x+.08*gr.x;
 // Water beads sit on the wood, pinned inside their own patches.
 vec2 patchUV=p*8.2+1.13*l+.41*s;
 vec2 rnd=hash(floor(patchUV));
 vec2 rel=fract(patchUV)-.5-.57*(rnd-.5);
 float radius=.023+.18*sq(rnd.x)*smoothstep(.19,.6,rnd.y+.6*l.y);
 float bead=max(0.,1.-dot(rel,rel)/(radius*radius));
 float wet=smoothstep(.0,.33,bead)*(1.-mask);
 float ground=.015*wood+.012*s.y+.081*radius*sqrt(bead);
 float h=ground*(1.-.92*mask)+z;
 h=mix(h,.068*sqrt(max(0.,1.-sq(food/.134)))+.005*f.x+.002*g.x+.001*gr.y-.012*split+.003*fiber,seed);
 vec3 N=normalize(vec3(-dFdx(h),-dFdy(h),px));
 vec3 L=normalize(uLightMode==2?vec3(1.,.27,.13):uLightMode==3?vec3(.1,1.,-.32):vec3(-.6,.82,.73));
 float diff=max(dot(N,L),0.),spec=max(dot(N,normalize(L+vec3(0,0,1))),0.);
 float sun=exp(-.77*sq(p.y-.39*p.x))*(.84+.55*l.x);
 vec3 bark=vec3(.027,.056,.059)*exp2(2.7*wood+1.2*l.y);
 bark*=.26+.74*smoothstep(-.005,.049,-max(flesh,d+.022));
 bark*=1.-.44*wet;
 // Advection reverses over the cycle, like shuttle streaming.
 float granules=0.;
 if(d>-.005)granules=n(q*vec2(146.,193.)-vec2(8.,mix(-4.,4.,smoothstep(-.26,.12,q.y)))*sin(time)).x;
 float lumen=smoothstep(.001,.023,d);
 vec3 gold=mix(vec3(.93,.245,.008),vec3(1.,.78,.066),clamp(.32+.52*s.y+.17*g.x+4.*z+.13*wave+.36*granules*lumen,0.,1.));
 gold*=.7+.3*smoothstep(-.001,.011,flesh)+.21*granules*lumen;
 vec3 base=mix(bark,gold,mask);
 base*=.21+.79*smoothstep(.124,.201,food-.023*dot(uv,vec2(.3,-.95))/.14);
 base=mix(base,vec3(.89,.57,.285)*((.85+.24*g.y+.25*f.x+.22*gr.x+.44*fiber)*(1.-.66*split)),seed);
 vec3 col=base*(.13+diff*.79+.097*N.z);
 col+=vec3(1.,.94,.78)*(.065*pow(spec,9.)+.93*pow(spec,83.))*(.07+.93*mask+1.65*wet)*(1.-seed*.89);
 if(uLightMode==3)col+=base*vec3(1.,.65,.23)*(.66+.64*(1.-N.z))*mask;
 col*=sun*(1.-.19*dot(p,p));
 col=pow(film(max(col,vec3(.0035))),vec3(.4545));
 if(uLightMode==1)col=vec3(dot(col,vec3(.2126,.7152,.0722)));
 fragColor=vec4(col,1.);
}
