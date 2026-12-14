#version 300 es
// Provenance: gokayfem/glsl-studies@fbd8580b (MIT), resonance/lib/03_chladni_plate.glsl
precision highp float;
precision highp int;
uniform vec2 uResolution;
uniform float uTime,uOpen;
uniform int uLightMode,uCamMode;
out vec4 fragColor;
const float tau=6.283185307;
float sat(float x){return clamp(x,0.,1.);}
float bell(float x){return exp2(-x*x);}
vec3 rnd(vec2 p){
 vec3 a=fract(p.xyx*vec3(.1031,.1030,.0973));
 a+=dot(a,a.yxz+33.33);
 return fract((a.xxy+a.yxx)*a.zyx);
}
float noise(vec2 p){
 vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
 return mix(mix(rnd(i).x,rnd(i+vec2(1,0)).x,f.x),mix(rnd(i+vec2(0,1)).x,rnd(i+1.).x,f.x),f.y);
}
vec2 spin(vec2 v){return vec2(v.x*v.x-v.y*v.y,2.*v.x*v.y);}
// Standing waves and their radial/tangential derivatives in the plate frame.
vec3 mode(vec2 u,float r,float f){
 vec2 two=spin(u),four=spin(two);
 vec2 six=vec2(dot(four,two*vec2(1.,-1.)),dot(four,two.yx));
 float blend=smoothstep(.12,.71,f);
 float angular=mix(four.x,six.x,blend);
 float k=(1.44+f*1.18)*tau;
 float phase=k*r-1.71,subphase=k*.62*r+.4;
 float wave=sin(phase);
 float dr=k*(cos(phase)*angular-.2108*sin(subphase));
 float da=(wave*mix(-4.*four.y,-6.*six.y,blend)+.28*four.x)/r;
 return vec3(wave*angular+.34*cos(subphase)+.07*four.y,dr*u+da*vec2(-u.y,u.x));
}
vec3 film(vec3 x){
 return sqrt(clamp(x*(2.51*x+.03)/(x*(2.43*x+.59)+.14),0.,1.));
}
void main(){
 vec2 uv=(gl_FragCoord.xy-.5*uResolution)/uResolution.y;
 float t=tau*fract(uTime/3.);
 float drive=cos(t);
 float f=uOpen>0.?uOpen:.5-.49*drive;
 float agitation=uOpen>0.?0.:1.-drive*drive;
 vec2 q=uCamMode==1?uv*.4+vec2(.138,-.075):uv;
 q.y-=.055;
 vec2 p=q*vec2(1.81,2.30)/(1.-.25*q.y);
 float r=length(p),px=(uCamMode==1?.8:2.)/uResolution.y;
 vec2 L=uLightMode==2?vec2(.99,.14):uLightMode==3?vec2(.05,1.):vec2(-.82,.572);
 float h=dot(p,L),b=dot(p,vec2(-L.y,L.x));
 float key=bell((h-.58)*1.65);
 float shine=bell((b-.38)*3.4)+.4*bell((b+.38)*6.);
 vec3 warm=vec3(1.,.56,.24),cool=vec3(.32,.63,.89);
 vec3 col=vec3(.012,.019,.025)*(.55+noise(p*4.))+
 cool*.08*bell((h-1.1)*4.)+warm*.04*bell((b+.76)*6.)*key;
 if(r<1.005){
  float n=noise(p*64.),m=noise(p*184.),dust=rnd(floor(p*550.)).z;
  float brush=noise(vec2(28.*p.x,800.*(p.y+.18*p.x)));
  float light=.23+1.3*key+.57*shine;
  float throwLength=uLightMode==2?1.52:uLightMode==3?1.23:.92;
  float lathe=noise(vec2(r*1260.,dot(p,vec2(.72,.61))*12.));
  col=(vec3(.009,.017,.025)+cool*(.009+.092*shine)*key+warm*.026*bell((h+.82)*5.))*
  (.45+.24*n+.2*m+.46*brush+.15*dust);
  col*=.68+.56*lathe;
  col+=cool*key*shine*(.035*bell((lathe-.83)*24.)+.014*bell((brush-.91)*40.));
  if(r>.064 && r<.989){
   vec3 field=mode(p/r,r,f);
   float inverseSlope=inversesqrt(34.+dot(field.yz,field.yz));
   vec2 normal=field.yz*inverseSlope;
   float d=(field.x+.029*(n-.5)+.009*(m-.5))*inverseSlope;
   float slope=dot(L,normal);
   float width=1.+.28*agitation+.22*(n-.5);
   float z=d/width;
   float ridge=bell(z*82.);
   float pile=bell(z*105.)*(.31+.93*n+.56*m);
   // The pile shades its lee side and casts a separate penumbra.
   float flank=slope*z*125.*ridge;
   light*=max(.15,1.+1.68*throwLength*flank);
   col*=1.-.85*bell((d+.012*throwLength*slope)*65.);
   col+=warm*.43*pile*light*(.24+dust);
   float density=(pile+.24*bell(z*31.)+.011)*(1.-smoothstep(.979,.989,r));
   // Inverse compression around the node. Bounded jitter allows four-cell gathering.
   vec2 s=p*209.+normal*d*(126.*bell(d*18.))+vec2(n,m)*.31;
   vec2 base=floor(s);
   vec2 vibration=vec2(sin(17.*t),cos(13.*t))*(1.-ridge)*.072;
   float opacity=0.,shadow=0.;
   vec2 local=vec2(0.);
   vec3 mineral=vec3(0.);
   float aa=min(.225,px*88.);
   for(int j=0;j<2;j++)for(int i=0;i<2;i++){
    vec2 cell=base+vec2(i,j);
    vec3 seed=rnd(cell);
    vec3 v=fract(seed.yzx*vec3(23.41,15.3,33.1));
    vec2 x=s-cell-(seed.xy-.5)*.59+vibration*(2.*v.xy-1.);
    float rad=.225+.18*v.z;
    float den=sat((density-seed.z)*18.+.5);
    vec2 oc=x+.13*L;
    shadow=max(shadow,den*sat(1.-3.9*dot(oc,oc)));
    float cover=den*(1.-smoothstep(rad-aa,rad+aa,length(x)));
    if(cover>opacity){
     opacity=cover;
     local=x/rad;
     mineral=v;
    }
   }
   float lit=sat(.48+dot(local,L)*.91);
   vec3 sand=mix(vec3(.35,.094,.018),vec3(1.,.84,.57),mineral.x)*(.13+lit*1.68)*light;
   vec2 facet=local-.51*L;
   float spec=exp2(-6.*dot(facet,facet))*mineral.y*light;
   col=mix(col*(1.-.9*shadow),sand+spec,opacity);
  }
  if(r>.982){
   float rim=bell((r-.993)*290.)+.3*bell((r-.986)*500.);
   col=mix(col,(cool+.32)*(.028+shine*shine+.74*key+.45*bell((b+.47)*16.))*(.8+.2*dust),rim);
  }
  // Contact and throwLength shadows of the exciter
  col*=1.-.87*(1.-smoothstep(.051,.079,length(p+L*.038)));
  col*=.18+.82*smoothstep(.064,.077,r);
  if(r<.068){
   vec2 u=p/max(.0001,r);
   float glint=bell((dot(u,L)-.78)*8.)+bell(dot(u,L)*7.);
   col=warm*(.09+glint+.24*key+.62*bell((r-.066)*800.))*(.8+.16*sin(1900.*r)+dust*.29);
   col*=.16+.84*smoothstep(.043,.059,length(p+L*.011));
  }
  vec2 w=p-vec2(0,.019);
  vec2 W=abs(w);
  float hex=max(W.x,dot(W,vec2(.5,.866)));
  if(max(abs(p.x),dot(vec2(abs(p.x),max(0.,-p.y)),vec2(.5,.866)))<.045 && w.y<0.){
   col=warm*(.05+.34*bell((w.x+.023)*125.)+.88*bell((abs(w.x)-.044)*570.)+.05*dust);
  }
  if(hex<.045){
   vec2 fac=W.x>1.732*W.y?vec2(1,0):vec2(.5,.866);
   float face=dot(sign(w)*fac,L);
   float R=length(w);
   col=warm*(.23+.64*bell((w.x+.013)*60.)+.12*dust+.08*sin(R*1730.));
   if(hex>.039)col=warm*(.09+1.4*bell((face-.7)*4.)+.2*dust+.55*bell((hex-.04)*710.));
   if(R<.027)col=warm*(.035+.32*bell((R-.026)*1200.));
   if(R<.023)col=(cool+.22)*(.09+.38*bell(w.y*117.)+.08*dust+.7*bell((R-.021)*820.));
   if(max(W.y,dot(W,vec2(.866,.5)))<.013)col=vec3(.004+.039*smoothstep(.005,.013,w.y));
  }
 }else if(length(p+vec2(0,.032))<1.006){
  float v=(r-1.005)/max(.001,-p.y*.032);
  col=(cool+.1)*.013*(cool+.1)+(.009+.066*shine+.47*bell((b+.47)*16.)+.16*bell((b-.21)*9.))*
    (.45+.35*bell(v*3.)+.38*bell((v-.91)*22.)+.12*sin(31.*v));
 }
 col*=1.-.42*dot(uv,uv);
 col=film(col+.0035);
 if(uLightMode==1)col=vec3(dot(col,vec3(.2126,.7152,.0722)));
 fragColor=vec4(col,1.);
}
