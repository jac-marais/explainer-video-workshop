#version 300 es
// Provenance: gokayfem/glsl-studies@fbd8580b (MIT), memory/lib/08_a_phosphor_trace_fading.glsl
precision highp float;
precision highp int;
uniform vec2 uResolution;
uniform float uTime,uOpen;
uniform int uLightMode,uCamMode;
uniform vec3 uTouch,uPrior;
out vec4 fragColor;

const float tau=6.28318530718;
float sq(vec2 p){return dot(p,p);}
float hash(vec2 p){
 uvec2 v=uvec2(ivec2(p));
 uint h=(v.x*1597334677u)^(v.y*3812015801u);
 h=(h^(h>>16))*2246822519u;
 return float(h^(h>>13))*2.3283064e-10;
}
vec2 beam(float t){
 float a=t*tau+1.1;
 return vec2(.505*cos(2.*a)+.036*sin(a),.316*sin(3.*a+.49)+.038*cos(a));
}
vec2 plate(vec2 q){
 q=mat2(.994,-.108,.108,.994)*q;
 return q*(.95+.19*sq(q))/(1.+.106*q.x-.05*q.y);
}
vec3 decay(float t){
 return vec3(.78,2.55,4.8)*exp2(-t*mix(vec3(2.08,4.8,10.),vec3(10.,4.8,2.08),uOpen));
}
vec2 camera(float phase){
 vec2 b=beam(phase);
 vec2 c=b;
 for(int i=0;i<3;i++)c+=b-plate(c);
 return uCamMode==1?.88*c:vec2(0);
}
vec2 pointer(vec2 uv,float phase){
 vec2 q=(uv-.5)*vec2(uResolution.x/uResolution.y,1.);
 vec2 pos=plate(q*(uCamMode==1?.4:1.)+camera(phase));
 vec2 w=pos/vec2(.607,.421);
 return pos/max(1.,sqrt(sqrt(sq(w*w))));
}
vec3 trace(vec2 p, float phase,float blur,float grain){
 vec3 core=vec3(0),halo=vec3(0);
 vec2 a=beam(phase);
 float spot=sq(p-a);
 // Interpolate the two oscillators quadratically. Advance the endpoint
 // window by one arc, using centered second differences for curvature.
 const float dt=1./48.;
 vec2 prev=beam(phase+dt);
 vec2 b=beam(phase-dt);
 for(int i=0;i<48;i++){
  vec2 c=beam(phase-(float(i)+2.)*dt);
  vec2 chord=b-a;
  vec2 bend=.25*(a+b-prev-c);
  prev=a;
  vec2 v=p-a;
  a=b;
  b=c;
  vec2 bound=max(abs(v-.5*chord)-.5*abs(chord),0.);
  if(sq(bound)>.096)continue;
  float s=clamp(dot(v,chord)/max(sq(chord),1e-9),0.,1.);
  vec2 r=v-s*(chord+(1.-s)*bend);
  if(sq(r)<.0025){
   vec2 tangent=chord+(1.-2.*s)*bend;
   s=clamp(s+dot(r,tangent)/max(sq(tangent),1e-9),0.,1.);
   r=v-s*(chord+(1.-s)*bend);
  }
  float d=sq(r);
  vec3 energy=decay((float(i)+s)*.0625);
  core=max(core,energy*exp2(-d/blur));
  halo=max(halo,energy*(.23*exp2(-d*8200.)+.039*exp2(-d*410.)+.009*exp2(-d*42.)*(1.-smoothstep(.052,.089,d))));
 }
 float activeTime=uTouch.z;
 if(activeTime>0.){
  
  vec2 head=pointer(uTouch.xy,phase);
  vec2 line=pointer(uPrior.xy,phase)-head;
  float s=uPrior.z>0.?clamp(dot(p-head,line)/max(sq(line),1e-9),0.,1.):0.;
  float d=sq(p-head-line*s);
  vec3 ink=decay(activeTime+s*max(.25,uPrior.z-activeTime));
  float fade=.14+.86*smoothstep(.0,1.4,activeTime);
  core=core*fade+ink*exp2(-d/blur);
  halo=halo*fade+ink*(.23*exp2(-d*8200.)+.039*exp2(-d*410.));
  spot=sq(p-head);
 }
 vec3 flare=vec3(1.,2.,2.6)*(1.6*exp2(-spot*8400.)+.15*exp2(-spot*930.)+.035*exp2(-spot*104.)+.009*exp2(-spot*18.));
 if(activeTime>0.){
  float r=sq(p-beam(phase));
  flare=flare*exp2(-8.*activeTime)+smoothstep(0.,1.4,activeTime)*vec3(1.,2.,2.6)*(1.6*exp2(-r*8400.)+.15*exp2(-r*930.)+.035*exp2(-r*104.)+.009*exp2(-r*18.));
 }
 return core*grain+halo+flare;
}
vec3 film(vec3 x){
 return sqrt(clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.));
}
void main(){
 float phase=fract(uTime/3.);
 vec2 q=(gl_FragCoord.xy-.5*uResolution)/uResolution.y;
 if(uCamMode==1)q=q*.4+camera(phase);
 vec2 p=plate(q);
 float px=length(dFdy(p));
 vec2 edge=abs(p)-vec2(.453,.272);
 float rim=length(max(edge,0.))+min(max(edge.x,edge.y),0.)-.17;
 float grain=hash(floor(p*830.));
 vec2 dust=p*79.;
 vec2 id=floor(dust);
 float fleck=hash(id);
 vec2 delta=fract(dust)-.22-.56*vec2(hash(id+91.),hash(id-5.));
 float dusting=smoothstep(.899,1.,fleck)*exp2(-sq(delta)*(105.+450.*hash(id+33.)));
 vec2 norm=sign(p)*normalize(max(edge,vec2(.00001)));
 float key=max(0.,dot(norm,vec2(-.62,.78)));
 float fill=max(0.,dot(norm,vec2(.92,-.38)));
 float filmGrain=hash(gl_FragCoord.xy);
 float light=uLightMode==2?2.8:1.;
 vec3 col;
 if(rim<0.){
  float f=abs(p.y+.35*p.x-.06);
  float blur=.000008+px*px*.16+.000032*f*f;
  // The phosphor coating is slightly behind the etched surface.
  vec2 powder=p*485.;
  powder.x+=.5*mod(floor(powder.y),2.);
  float crystal=hash(floor(powder));
  float grains=mix(.7+.6*grain,.47+grain*.65+.41*crystal,1.-smoothstep(.00055,.0025,px));
  vec3 shine=trace(p,phase,blur,grains);
  vec2 off=fract(powder)-.5;
  vec3 triad=vec3(off.x)+vec3(.31,0.,-.31);
  vec3 mask=exp2(-36.*triad*triad-6.*off.y*off.y);
  shine*=1.+(mask*4.8-.78)*(1.-smoothstep(.00022,.001,px))*.36;
  vec2 cell=abs(fract(p*11.+.5)-.5)/11.;
  vec2 ticks=abs(fract(p*55.+.5)-.5)/55.;
  float etch=max((1.-smoothstep(.0002,.0007+px,ticks.x))*(1.-smoothstep(.004,.006,abs(p.y))),
                 (1.-smoothstep(.0002,.0007+px,ticks.y))*(1.-smoothstep(.004,.006,abs(p.x))));
  float grid=1.-smoothstep(.0,px+.0006,min(cell.x,cell.y));
  col=vec3(.009,.021,.025)*(1.1-.8*sq(p)+.21*grain+.4*grid+.86*etch);
  if(uLightMode==3)col+=vec3(.08,.14,.16)*exp2(-sq(p+.25)*5.);
  col+=shine*(uLightMode==1?.14:1.);
  col*=smoothstep(-.003,.0,-rim)*(.34+.66*smoothstep(0.,.065,-rim));
  // Curved face, internal edge return and a pair of reflected strip lights.
  float sky=p.y+.24*p.x+.49*p.x*p.x+.016*sin(p.y*15.);
  float window=smoothstep(.224,.262,sky)*(1.-smoothstep(.31,.365,sky));
  float fall=exp2(-sq((p-vec2(-.52,.29))*vec2(3.6,3.)));
  vec3 reflection=light*vec3(.115,.18,.25)*fall*(window+.17)*
   (.34+.66*smoothstep(.008,.048,abs(p.x-.19*p.y+.48)));
  reflection+=light*vec3(.21,.095,.03)*exp2(-sq((p-vec2(.58,-.36))*vec2(6.,16.)));
  col+=reflection*(.92+.16*grain);
  col+=vec3(.09,.15,.19)*(.13+key*key+fill*.21)*exp2(-abs(rim+.012)*183.);
  // Faint hairline wear catches the softbox and the moving beam.
  float scratchY=(p.y+.49*p.x+.16*p.x*p.x)*141.;
  float seed=hash(vec2(floor(scratchY),82.));
  float hair=exp2(-abs(fract(scratchY)-.5)*24.-abs(p.x+seed*1.2-.6)*18.);
  col+=(dusting+hair*.17)*(.024+reflection*2.3+shine*.37);
  col+=vec3(.027,.075,.106)*exp2(-abs(rim+.016)*285.-sq(p-beam(phase))*39.);
 }else{
  float metal=smoothstep(.021,.023,rim);
  float brushed=hash(vec2(floor(p.x*37.),floor(p.y*1850.)));
  float v=.26+.41*key+.37*fill+.21*cos(11.*p.x+4.*p.y);
  vec3 lamp=light*(vec3(.66,.82,1.)*(key*key+.12)+vec3(1.,.52,.17)*fill*fill);
  col=vec3(.01,.013,.015)+metal*vec3(.061,.067,.072)*v*(.52+.56*brushed+.32*grain);
  col+=lamp*(.48*exp2(-abs(rim-.023)*510.)+.065*exp2(-abs(rim-.006)*580.)+
    .13*exp2(-abs(rim-.032)*230.));
  col*=.84+.32*filmGrain;
  col+=dusting*.054;
 }
 col=film(col)+.014*(filmGrain-.5);
 if(uLightMode==1)col=vec3(dot(col,vec3(.2126,.7152,.0722)));
 fragColor=vec4(col,1.);
}
