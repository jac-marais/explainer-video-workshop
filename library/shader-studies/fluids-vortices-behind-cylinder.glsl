#version 300 es
// Provenance: gokayfem/glsl-studies@fbd8580b (MIT), fluids/lib/02_vortices_behind_a_cylinder.glsl
precision highp float;
precision highp int;
uniform vec2 uResolution;
uniform float uTime,uOpen;
uniform int uLightMode,uCamMode;
out vec4 fragColor;

float hash(vec2 p){
 vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));
 q+=dot(q,q.yzx+33.33);
 return fract((q.x+q.y)*q.z);
}
// Period in lattice cells equals displacement over a full cycle.
float field(vec2 p,float period){
 vec2 i=floor(p),f=p-i;
 f=f*f*(3.-2.*f);
 vec2 x=mod(i.xx+vec2(0.,1.),period);
 vec4 a=fract(x.xyxy*.1031), b=fract((i.y+vec4(0.,0.,1.,1.))*.103);
 vec4 k=a*(a+b)+b*a+33.33*(a+a+b);
 vec4 g=fract((a+b+2.*k)*(a+k));
 return mix(mix(g.x,g.y,f.x),mix(g.z,g.w,f.x),f.y)-.5;
}
float n(vec2 p){return field(p,128.);}
float fibre(float y,float id){
 float j=floor(y);
 return mix(hash(vec2(id,j)),hash(vec2(id,j+1.)),smoothstep(0.,1.,y-j))-.5;
}
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
float sq(float x){return x*x;}
vec3 film(vec3 x){
 return sqrt(clamp(x*(2.51*x+.03)/(x*(2.43*x+.59)+.14),0.,1.));
}
void main(){
 float t=fract(uTime/3.);
 vec2 uv=(gl_FragCoord.xy-.5*uResolution)/uResolution.y;
 vec2 p=rot(.235)*uv*(uCamMode==1?2.1:5.25)+(uCamMode==1?vec2(1.83,-.1):vec2(2.12,0.));
 float r=length(p),d=r-.46;
 float grain=hash(gl_FragCoord.xy)-.5;
 vec2 key=normalize(vec2(-.45,.9));
 if(uLightMode==2)key=normalize(vec2(.3,-1.));
 if(uLightMode==3)key=vec2(1.,0.);
 vec3 gold=vec3(1.,.48,.145),ice=vec3(.24,.85,1.);
 vec2 v=p/max(r,.001);
 float h=dot(v,key);
 vec3 col;
 if(d<0.){
   float rings=n(vec2(r*390.,1.))+.6*grain;
   float a=abs(h+.025*rings);
   float edge=smoothstep(.414,.423,r);
   float shine=exp(32.*(a-1.));
   col=gold*(.073+.034*rings+.28*shine+.038*h);
   col+=ice*.044*sq(1.-h)*smoothstep(.26,.42,r);
   col*=1.-.86*exp(-sq((r-.407)*152.));
   col+=edge*gold*(.25+.23*h+shine);
   col+=vec3(1.,.88,.63)*exp(-sq((r-.445)*220.))*(.6+.55*h+shine);
   col*=1.-.83*smoothstep(.45,.46,r);
 }else{
   // Advected turbulence and alternating finite-core inverse rotations
   vec2 q=vec2(36.*p.x-128.*t,p.y*36.);
   float b=field(q*.125,16.);
   q.y+=b*2.4;
   float w=n(q)+.52*n(q*2.)+.21*n(q*4.);
   float age=smoothstep(.1,4.,p.x);
   vec2 z=p+vec2(b,w*.21+b)*(.022+.052*age)*smoothstep(0.,.36,d);
   for(int i=-2;i<=5;i++){
     float x=(float(i)+2.*t)*1.7777778;
     float side=mod(float(i),2.)*2.-1.;
     float growth=smoothstep(.12,1.52,x);
     vec2 c=vec2(x,side*(.245+.029*x));
     vec2 delta=z-c;
     if(dot(delta,delta)>6.76 || x<=.12)continue;
     float a=side*growth*mix(6.7+x*1.12,3.6+x*.55,uOpen)*exp(-dot(delta,delta)/(.29+.029*max(x,0.)));
     z+=rot(a)*delta-delta;
   }
   float s=mix(p.y*(1.-.2116/max(.2116,r*r)),z.y,smoothstep(.04,1.04,p.x)*smoothstep(0.,.31,d));
   s+=.035*age*field(vec2(q.x*.25,z.y*9.),32.);
   float m=abs(s);
   // Attenuate pigment frequencies where the sheet folds below one pixel.
   float resolve=1./(1.+42.*fwidth(s));
   float f=field(vec2(q.x*.5,m*38.),64.)+.5*n(vec2(q.x*2.,m*107.));
   float strand=fibre(s*65.,2.)+.55*fibre(s*157.,3.)+.23*f;
   float dye=exp(-m*(2.7-.69*age))*(.54+.77*resolve*strand+.32*f*resolve);
   dye+=exp(-sq((m-.19)*29.))*(.32+.4*f*resolve);
   dye+=.28*exp(-sq((m-.39)*54.))+.32*exp(-sq((m-.065)*72.));
   dye*=.55+.65*smoothstep(.0,.15,m);
   vec3 tint=mix(gold,ice,smoothstep(-.022,.022,s));
   tint=mix(tint,vec3(1.,.97,.89),smoothstep(.28,.95,dye)*.74);
   tint=mix(tint,vec3(.04,.49,.58),uOpen*.92);
   float light=.67+.43*dot(p,key)*.35+.29*b;
   if(uLightMode==3)light=.35+1.2*exp(-sq((p.x-3.)*.57));
   col=vec3(.009,.027,.044)*(.88+.62*b+.27*w+.18*f);
   col+=tint*max(.0,dye)*max(.13,light)*(.57+.78*smoothstep(-.4,1.,p.x));
   col*=1.-.87*exp(-d*18.);
   // Cast shadow, brass interreflection and wetting line
   float shadow=length(p+key*clamp(-dot(p,key),0.,.21));
   col*=1.-.79*(1.-smoothstep(.41,.55,shadow));
   col+=gold*exp(-34.*d)*(.12+.09*h);
   float rim=d-.049-.011*w;
   col+=ice*exp(-sq(103.*rim))*.49*sq(h)*(.6+w);
   col+=vec3(.81,.96,1.)*smoothstep(.53,.81,w)*(.062+.56*dye)*(.55+resolve)*smoothstep(.02,.18,d);
   col+=tint*.3*smoothstep(.22,.51,f)*resolve*exp(-m*1.6);
   col+=vec3(.86,.88,.82)*exp(-sq((d-.023)*105.))*(.07+.8*sq(max(h,0.)));
 }
 col=film((col+vec3(.004,.005,.006))*(1.1-.79*dot(uv,uv)))+.009*grain;
 if(uLightMode==1)col=vec3(dot(col,vec3(.2126,.7152,.0722)));
 fragColor=vec4(col,1.);
}
