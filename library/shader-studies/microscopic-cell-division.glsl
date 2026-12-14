#version 300 es
// Provenance: gokayfem/glsl-studies@fbd8580b (MIT), microscopic/lib/06_one_cell_becomes_two.glsl
precision highp float;
precision highp int;
uniform vec2 uResolution;
uniform float uTime,uOpen;
uniform int uCamMode,uLightMode;
out vec4 fragColor;
const float TAU=6.283185307;
float sq(float x){return x*x;}
float bell(float x){return exp(-x*x);}
mat2 rot(float a){return mat2(cos(a),sin(a),-sin(a),cos(a));}
vec3 rand3(vec2 i){
 uvec3 v=uvec3(ivec3(i,13))*uvec3(17041,37199,69997);
 v=(v^v.yzx)*2654435761u;
 v=(v^(v>>16u))*2246822519u;
 v=(v^v.zxy^(v>>13u))*3266489917u;
 return vec3(v)/4294967296.;
}
float n(vec2 p){
 vec2 i=floor(p),u=fract(p); u=u*u*(3.-2.*u);
 // Evaluate the four lattice corners in one integer vector.
 uvec2 a=uvec2(ivec2(i));
 uvec4 k=a.x*1597334677u+a.y*3812015801u+uvec4(0u,1597334677u,3812015801u,1114383182u);
 k=(k^(k>>16u))*2246822519u;
 k=(k^(k>>13u))*3266489917u;
 vec4 f=vec4(k)/4294967296.;
 return mix(mix(f.x,f.y,u.x),mix(f.z,f.w,u.x),u.y);
}
float cloud(vec2 p){
 mat2 m=mat2(1.64,1.29,-1.29,1.64);
 return .53*n(p)+.27*n(m*p)+.135*n(m*m*p)+.065*n(m*m*m*p);
}
// Defocus, internal scattering and a crescent on the illuminated side.
vec3 beads(vec2 p,float blur,float abundance){
 vec2 f=fract(p)-.5;
 vec3 h=rand3(floor(p));
 vec2 d=f+(h.xy-.5)*.54;
 float r=.025+.167*h.z*h.z;
 float x=length(d);
 float b=blur+.012+.046*h.x;
 float disk=1.-smoothstep(r-b,r+b,x);
 float ring=bell((x-r)/b);
 float key=clamp(.48+dot(d,vec2(-.3,.8))/r,0.,1.);
 return vec3(disk,ring*(key+.1),bell(length(d-vec2(-.24,.46)*r)/(.32*r+b)))*(1.-smoothstep(.204,.269,x))*smoothstep(1.-abundance,1.04,h.y)*r/(r+b);
}
vec3 film(vec3 c){
 c=max(c,vec3(0));
 return sqrt(clamp((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),0.,1.));
}
void main(){
 float t=TAU*fract(uTime/3.);
 float s=.5-.5*cos(t-.34);
 float a=.855*s;
 float h=.16*sin(3.14159265*s);
 float r=.588+.153*exp(-5.*s);
 vec2 uv=(gl_FragCoord.xy*2.-uResolution)/uResolution.y;
 float zoom=uCamMode==1?.4:1.;
 float scale=(.94+.2*s)*zoom;
 float px=scale*2./uResolution.y;
 vec2 drift=vec2(cos(t),sin(t));
 vec2 p=rot(-.42-.055*sin(t))*uv*scale-.025*drift;
 if(uCamMode==1)p+=vec2(-a-.13,.19);
 vec2 w=p+.035*drift;
 // Distant, out-of-focus membranes at the edge of the focal field.
 float farD=min(length(w-vec2(-1.24,1.34))-.79,length(w-vec2(1.34,-1.39))-.81);

 float haze=cloud(w*2.7+6.);
 vec3 bg=vec3(.005,.015,.03)+vec3(.012,.086,.114)*sq(haze+.2*w.y);
 bg+=vec3(.017,.082,.092)*(bell(farD/.083)+.41*bell((farD+.18)/.19))*(haze+.19);
 for(int j=0;j<3;j++){
  float k=float(j);
  vec3 b=beads(rot(k)*w*(1.15+k*k*1.96)+k+drift*.14,.146-.057*k,.54);
  bg+=vec3(.041,.134,.155)*(b.x+b.y+b.z)*(.5+.18*k);
 }
 bg*=1.-.26*dot(uv,uv);
 // Inverse advection through the cleavage plane.
 vec2 q=p;
 q.x-=.51*a*p.x/sqrt(p.x*p.x+.245);
 q+=.02*vec2(sin(6.*q.y+t),cos(6.*q.x-t));
 float fold=cloud(q*6.+1.);
 float fine=cloud(q*48.);
 vec2 v=p;
 v.y+=.028*sin(5.*p.x+t)+.016*sin(9.*q.x-t);
 float X=sqrt(v.x*v.x+h*h+.00001);
 float R=r+.066*(fold-.5)+.014*(fine-.5)+.002*(n(q*174.)-.5);
 vec2 radial=vec2(X-a,v.y);
 float body=length(radial)-R;
 // A thin intercellular bridge outlasts the furrow, then recoils.
 float cut=smoothstep(.837,.899,s);
 float bridgeR=.029+.026*(1.-smoothstep(.74,.82,s))+.012*(fine-.5);
 float bridge=abs(v.y+.008*sin(v.x*17.+t))-bridgeR+cut*.34*exp(-sq(v.x/.16));
 float joinWidth=.072;
 float join=clamp(.5+.5*(body-bridge)/joinWidth,0.,1.)*smoothstep(.57,.71,s)*(1.-smoothstep(.27,.45,abs(v.x)));
 float d=mix(body,bridge,join)-joinWidth*join*(1.-join);
 vec2 grad=vec2(radial.x*v.x/X,v.y)/max(.001,length(radial));
 grad=mix(grad,vec2(0.,v.y/.036),join);
 float z=sqrt(max(0.,-d*(2.*R+d)));
 vec3 N=normalize(vec3(grad,z/R)+vec3(.0001));
 vec3 L=normalize(uLightMode==2?vec3(.9,.15,.08):uLightMode==3?vec3(.12,-.9,-.45):vec3(-.34,1.,.52));
 float key=.5+.5*dot(N,L);
 float edge=1.-N.z;
 vec3 ice=vec3(.19,.89,1.);
 vec3 gold=vec3(1.,.35,.075);
 vec3 col=bg+ice*.063*exp(-abs(d)*15.)*key;
 if(d<.078){
  vec2 u=q+.035*z*grad+.04*vec2(fold,fine);
  float pulp=cloud(u*15.+fold*2.);
  float strands=abs(fract(pulp*4.+fine*.44)-.5);
  float reticulum=bell(strands/.085)*smoothstep(.2,.66,fold);
  float grain=n(u*205.);
  vec3 inner=bg*.34+vec3(.012,.088,.126)*(.24+2.8*sq(pulp))*(.24+key);
  inner*=.61+.67*grain;
  inner+=vec3(.037,.089,.084)*reticulum*(.45+grain);
  inner*=.64+.65*smoothstep(.07,.51,z);
  for(int i=0;i<5;i++){
    float k=float(i);
    vec3 b=beads(rot(k*1.7)*u*(7.+k*k*3.)+k*6.+.053*drift*k,.016+abs(k-2.)*.035,1.);
    inner*=1.-.57*b.x;
    inner+=mix(ice,gold,.68*step(3.5,k))*(b.y*.39+b.z*.31)*(.22+key);
  }
  // Two chromatin masses, enveloped by a softer perinuclear halo.
  float split=.092+.758*s;
  vec2 g=vec2(sqrt(v.x*v.x+.004)-split,v.y-.051*sin(5.*v.x+t));
  g.y*=.84+.2*s;
  float nc=length(g)-.171;
  if(nc<.235){
    vec2 tissue=vec2(p.x-split*p.x/sqrt(.05+p.x*p.x),g.y)+vec2(3.,2.)+.032*drift;
    float chrom=cloud(tissue*24.+cloud(tissue*13.)*2.4);
    nc=length(g)-(.171+.073*(chrom-.5)+.056*(pulp-.5));
    float chromatin=cloud(tissue*69.+chrom*3.);
    vec3 fleck=beads(tissue*29.,.025,1.);
    vec3 core=mix(vec3(.15,.018,.032),gold,chromatin*chromatin)*(.31+2.1*chrom*chrom);
    core+=vec3(1.,.57,.15)*(.49*fleck.y+fleck.z+.21*grain*grain);
    // Dense nucleolar condensates within the chromatin.
    vec2 loc=g+vec2(.044*sin(p.x*6.+.5),.048*cos(p.x*5.-.6));
    float knot=length(loc)-.035+.045*(chromatin-.5)+.015*(chrom-.5);
    core*=1.-.52*(1.-smoothstep(-.019,.009,knot));
    core+=vec3(1.,.42,.08)*bell(knot/.011)*(.27+.61*chrom);
    core+=vec3(.95,.49,.17)*.28*bell((nc+.026)/.005)*chrom;
    inner=mix(inner,core,.86*(1.-smoothstep(-.028,.015,nc)));
    inner+=gold*(.32*bell(nc/.016)+.17*bell(nc/.077))*(.29+1.4*chrom);
  }
  // Lipid vesicles seen in a shallow focal section.
  vec2 field=rot(.81)*((q*.71+p*.29)+.022*vec2(pulp,fold))*3.88;
  vec3 seed=rand3(floor(field)+53.);
  vec2 delta=fract(field)-.5+.47*(seed.xy-.5);
  float rad=.055+.147*seed.z;
  float dist=length(delta)-rad;
  float focus=.015+.048*sq(seed.x);
  float cover=smoothstep(.012,.12,nc)*smoothstep(.03,.13,-d)*smoothstep(.08,.39,seed.z);
  float glint=clamp(.53+dot(delta,rot(.81)*L.xy)*.57/rad,0.,1.);
  vec3 lens=inner*(.32+.53*glint)+ice*(.012+.09*sq(1.-glint));
  inner=mix(inner,lens,cover*(1.-smoothstep(-focus,focus,dist)));
  inner+=cover*ice*(bell(dist/focus)*(.051+.41*sq(glint))+
    .65*bell(length(delta-.64*rad*rot(.81)*L.xy)/(.019+focus)));
  // Spindle remnants follow the narrowing channel.
  float waist=bell(v.x/.24)*smoothstep(.58,.79,s)*(1.-cut);
  vec2 bundle=vec2(v.x*6.,(v.y+.009*sin(14.*v.x+t)+.014*(fold-.5))*173.);
  float threads=sq(n(bundle))+.36*n(bundle*2.31);
  inner+=waist*mix(ice,gold,bell(v.x/.021))*(.045+.57*threads)*bell(v.y/.054);
  inner+=ice*(.5*sq(fine)*sq(edge)+.22*sq(key)*pulp)* (1.-uOpen*.6);
  inner+=vec3(.6,.91,1.)*pow(max(dot(N,normalize(L+vec3(0,0,1))),0.),35.)*.26*sq(fine+.35);
  float width=.003+px*.62;
  float rim=bell(d/width)+.42*bell((d+.016+.009*(fine-.5))/(width*.75));
  float fringe=.29*bell((d+.014)/.024)+.055*bell(d/.044);
  vec3 tint=mix(ice,vec3(.87,1.,.93),key*key);
  tint=mix(tint,vec3(1.,.55,.2),waist*bell(v.x/.043));
  float strength=(.19+1.95*key*key)*(.23+2.8*sq(fine))*(.72+.63*grain);
  col=mix(col,inner,1.-smoothstep(-px,px,d));
  col+=tint*strength*(rim+fringe)*(uLightMode==1?.48:1.)*(1.-smoothstep(.044,.11,d));
 }
 col=film(col);
 if(uLightMode==1)col=vec3(dot(col,vec3(.2126,.7152,.0722)));
 fragColor=vec4(col,1.);
}
