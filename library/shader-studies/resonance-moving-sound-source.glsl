#version 300 es
// Provenance: gokayfem/glsl-studies@fbd8580b (MIT), resonance/lib/08_moving_sound_source.glsl
precision highp float;
precision highp int;
uniform vec2 uResolution;
uniform float uTime,uOpen;
uniform int uLightMode,uCamMode;
out vec4 fragColor;

const float TAU=6.283185307;
const vec3 eye=vec3(0,-.64,.7683749);
const vec3 fire=vec3(1.,.32,.065);
float sq(float x){return x*x;}
float hash(vec2 p){
 vec3 a=fract(p.xyx*vec3(.1031,.103,.0973));
 a+=dot(a,a.yzx+33.33);
 return fract((a.x+a.y)*a.z);
}
float noise(vec2 p){
 vec2 i=floor(p),f=p-i;
 f=f*f*(3.-2.*f);
 return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y)-.5;
}
vec2 path(float a){
 return (1.-uOpen)*vec2(.424*sin(a),.135*sin(a+.64));
}
vec3 studio(vec3 r){
 vec3 key=uLightMode==2?vec3(.87,.49,.09):uLightMode==3?vec3(.1,.98,.18):vec3(-.37,.88,.298);
 float d=dot(r,key);
 vec3 c=vec3(.018,.046,.061)*(.7+.6*r.z);
 c+=vec3(.42,.8,1.)*(.27*exp(8.*(d-1.))+4.*exp(100.*(d-1.))+8.*exp(550.*(d-1.)));
 c+=vec3(.52,.87,1.)*exp(-sq((r.z-.44+.22*r.x)*14.))*smoothstep(.0,.6,r.y);
 c+=vec3(1.,.53,.23)*exp(-sq((r.x-.51)*12.)-sq((r.z-.68)*3.))*2.;
 c+=vec3(.47,.69,.81)*smoothstep(.79,1.,r.z)*1.1;
 c+=vec3(.22,.68,.87)*exp(-sq((r.x+.08)*3.)-sq((r.z-.96)*17.))*1.4;
 c+=vec3(.38,.72,.91)*exp(-sq((r.x-.24)*9.)-sq((r.z-.55)*6.))*1.8;
 c+=vec3(.55,.78,.85)*exp(-sq((r.z-.72+.24*r.x)*42.))*.62;
 if(uLightMode==2)c=c*.42+vec3(1.,.49,.17)*exp(-sq((r.x+.29)*5.)-sq((r.z-.61)*12.))*4.;
 if(uLightMode==3)c=c*.23+vec3(.42,.67,1.)*exp(-sq(r.x*3.)-sq((r.z-.58)*9.))*3.7;
 return c;
}
vec3 metal(vec3 n,vec3 v,float pulse){
 float lat=n.z;
 float band=abs(lat-.08);
 float brush=noise(vec2(lat*540.,n.x*7.));
 vec3 normal=normalize(n+vec3(0,0,.017*brush+.052*sin(168.*lat)*smoothstep(.29,.32,lat)*(1.-smoothstep(.44,.48,lat))));
 vec3 r=reflect(-v,normal);
 vec3 col=studio(r)*vec3(2.7,1.2,.48)+vec3(.045,.014,.004)*(.7+n.z*.5);
 float seam=abs(lat-.46);
 col*=1.+.19*brush;
 col*=.28+.72*smoothstep(.009,.023,seam);
 col+=vec3(.7,.41,.16)*exp(-sq((seam-.027)*125.))*(.51-.48*n.x);
 float fleck=hash(floor(vec2(n.x,lat)*164.));
 col*=1.+.09*(fleck-.5);
 col+=vec3(.49,.22,.06)*smoothstep(.965,1.,fleck)*max(0.,n.y+.45);
 col*=.13+.87*smoothstep(.076,.097,band);
 col+=fire*(uLightMode==1?.08:.3+4.*pulse)*(1.-smoothstep(.023,.045,band)+.25*exp(-band*11.));
 float rad=length(n.xy);
 if(lat>.48){
  float trim=abs(rad-.57);
  col*=.15+.85*smoothstep(.018,.032,trim);
  col+=vec3(1.,.57,.26)*exp(-sq((trim-.036)*93.))*(.3+.25*n.y);
  if(rad<.52){
   vec2 cell=n.xy*11.;
   cell.x+=.5*mod(floor(cell.y),2.);
   vec2 local=fract(cell)-.5;
   float l=length(local);
   float holes=(1.-smoothstep(.22,.38,l))*(1.-smoothstep(.42,.47,rad));
   col*=.29+.08*sin(rad*180.);
   col+=vec3(.42,.19,.05)*exp(-sq((l-.37)*11.))*max(0.,-local.y);
   col=mix(col,vec3(.003)+fire*.065*pulse,holes);
  }
 }
 return col;
}
void main(){
 float phase=fract(uTime/3.);
 float angle=TAU*(phase-.342);
 float beat=phase*22.;
 float pulse=.5+.5*cos(TAU*beat);
 vec2 center=path(angle);
 vec2 uv=(gl_FragCoord.xy-.5*uResolution)/uResolution.y;
 vec2 p=uv/vec2(1,eye.z);
 if(uCamMode==1)p=p*.4+center;
 vec2 q=p-center;
 float radius=.101+.003*pulse;
 vec3 o=vec3(q,-.044);
 vec3 oc=o-eye*dot(o,eye);
 float h=radius*radius-dot(oc,oc);
 vec3 col;
 if(h>0. && sqrt(max(h,0.))>dot(o,eye)){
  vec3 n=(oc+eye*sqrt(h))/radius;
  col=metal(n,eye,pulse);
  float wet=.044+radius*n.z;
  col*=.48+.52*smoothstep(0.,.016,wet);
  col+=vec3(.058,.084,.092)*exp(-sq((wet-.003)*240.));
 }else{
  vec2 drift=.051*vec2(cos(angle),sin(angle));
  float m=noise(p*4.+drift)+.45*noise(p*11.-drift)+.17*noise(p*32.+drift);
  float fine=noise(p*110.-drift*3.)+.48*noise(p*310.+drift);
  vec2 point=p+vec2(.011*m,.004*m+.001*fine);
  vec2 slope=vec2(0.);
  // Rotate the emission phase back one pulse per step. The oldest
  // fronts are tapered before the finite history rolls over.
  float birth=TAU*(floor(beat)/22.-.342);
  vec2 state=vec2(cos(birth),sin(birth));
  mat2 rewind=mat2(.95949297,-.28173256,.28173256,.95949297);
  for(int j=0;j<12;j++){
   float age=float(j)+fract(beat);
   vec2 a=point-(1.-uOpen)*vec2(.424*state.y,.135*dot(state,vec2(.59719544,.80209576)));
   state=rewind*state;
   float dist=length(a);
   float x=(dist-.085-.171*age)/(.022+.0024*age);
   if(x>4.)continue;
   if(x< -7.)break;
   float amp=smoothstep(0.,.32,age)*exp(-.226*age)*(1.-smoothstep(10.,12.,age));
   slope+=a/max(.0001,dist)*amp*(1.22*x*exp(-x*x)-.174*sin(x*3.9)*exp(-.26*sq(x+1.5)));
  }
  float d=length(q);
  float gap=max(0.,d-sqrt(radius*radius-.044*.044));
  slope+=q/max(d,.001)*.63*exp(-gap*89.);
  slope+=vec2(m*.074+.009*fine,.036*m+.016*fine);
  vec3 n=normalize(vec3(slope,1));
  vec3 r=reflect(-eye,n);
  float fr=.045+.955*pow(max(.0,1.-dot(n,eye)),5.);
  vec3 ray=r;
  ray.xy+=p*vec2(.20,.13);
  ray=normalize(ray);
  float shade=1.-.62*exp(-sq((q.x+.35*q.y)/.089)-sq((q.y+.12)/.135));
  col=studio(ray)*shade*fr*3.1+vec3(.004,.021,.026)*(.8+m*.65+.3*p.y+.15*fine);
  float b=dot(o,r);
  float k=radius*radius-dot(o,o)+b*b;
  // Broaden the reflected slit and limb with distance.
  if(k>0.&&b<0.){
   vec3 rn=(o-r*(b+sqrt(k)))/radius;
   vec3 mirror=vec3(.22,.078,.018)*(.54+.46*rn.z)+fire*(uLightMode==1?.04:.14+1.35*pulse)*exp(-sq((rn.z-.08)*5.));
   mirror+=vec3(1.,.59,.21)*smoothstep(.3,.9,rn.z);
   col=mix(col,mirror*(.29+fr),smoothstep(0.,.0024,k));
  }
  col*=.38+.62*smoothstep(0.,.048,gap);
  col+=fire*(.007+.04*pulse)*exp(-9.*gap);
 }
 if(uLightMode!=1)col+=fire*(.012+.055*pulse)*exp(-8.*length(q));
 col*=1.21-1.26*dot(uv,uv);
 col=clamp((col*(2.51*col+.03))/(col*(2.43*col+.59)+.14),0.,1.);
 col=pow(col,vec3(.454545));
 if(uLightMode==1)col=vec3(dot(col,vec3(.2126,.7152,.0722)));
 fragColor=vec4(col,1);
}
