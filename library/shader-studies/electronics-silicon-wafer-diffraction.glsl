#version 300 es
// Provenance: gokayfem/glsl-studies@fbd8580b (MIT), electronics/lib/04_silicon_wafer_die_diffraction.glsl
// Silicon wafer die diffraction | inspection under a traversing line source
// Original study credits include Inigo Quilez (SDF blends and normals).
// This version uses plane intersections. ACES fit by Krzysztof Narkowicz.
precision highp float;
precision highp int;
uniform vec2 uResolution;
uniform float uTime;
uniform float uOpen;
uniform int uLightMode;
uniform int uCamMode;
out vec4 fragColor;
const float TAU=6.28318530718;
const float H=.775;
mat2 turn(float a){return mat2(cos(a),sin(a),-sin(a),cos(a));}
float sq(float a){return a*a;}
float bell(float a){return exp(-a*a);}
float hash21(vec2 p){
 p=fract(p*vec2(123.34,456.21));
 p+=dot(p,p+45.32);
 return fract(p.x*p.y);
}
// Signed edge in mm. Round the root of an outward-opening 90 degree cut.
float edge(vec2 q){
 float x=abs(q.x);
 float root=x<.2?.1+2.5*x*x:x;
 return max(length(q)-150.,(q.y-148.9-root)*.707107);
}
float pulse(float x,float width,float period,float fw){
 vec2 a=(x+.5*width+vec2(-.5,.5)*fw)/period;
 float d=width/period;
 vec2 v=floor(a)*d+min(fract(a),d);
 return clamp((v.y-v.x)*period/fw,0.,1.);
}
float band(float x,float lo,float hi,float fw){
 return clamp((min(x+.5*fw,hi)-max(x-.5*fw,lo))/fw,0.,1.);
}
float grid(vec2 p,vec2 size,float line,vec2 fw){
 vec2 g=vec2(pulse(p.x,line,size.x,fw.x),pulse(p.y,line,size.y,fw.y));
 return g.x+g.y-g.x*g.y;
}
// Smooth sensor responses to a finite-width slit, including violet spill.
vec3 spectrum(float wavelength){
 vec3 d=(wavelength-vec3(616,539,456))/vec3(61,48,46);
 return exp(-d*d)*vec3(1.12,.93,1.23)+vec3(.23,0,0)*bell((wavelength-417.)/31.);
}
vec3 orders(float u){
 return spectrum(u)+.28*spectrum(.5*u)+.085*spectrum(u/3.);
}
vec3 surface(vec2 p,vec2 q,vec2 fw,mat2 local,vec3 V,float phase,float aa){
 bool low=uLightMode==2, back=uLightMode==3;
 vec3 lamp=vec3(-65.+141.*sin(phase),275.+28.*cos(phase),-242.+52.*cos(phase));
 if(low)lamp+=vec3(152,-165,56);
 if(back)lamp+=vec3(45,-77,-183);
 vec3 L=normalize(lamp-vec3(p.x,H,p.y));
 vec2 h=local*(L.xz+V.xz);
 vec2 fill=local*(V.xz+normalize(vec3(-105.-p.x,350.,-340.-p.y)).xz);
 // The extended source admits a range of tangential wave vectors along the slit.
 float fan=exp(-sq(h.y/.41));
 float crossFan=exp(-sq(fill.x/.49));
 vec3 sx=orders(abs(h.x)*1160.)*fan;
 vec3 sy=orders(abs(fill.y)*1660.)*crossFan;
 vec3 logic=orders(abs(h.x)*1300.)*fan;
 float fres=pow(max(0.,1.-V.y),5.);
 float r=length(q);
 float strip=bell(h.x/.061)*fan;
 float panel=bell((fill.x-.12)/.21)*bell(fill.y/.56);
 float glint=bell((fill.x-.28)/.024)*bell(fill.y/.48);
 vec3 env=vec3(.044,.063,.098)*(.5+V.y)+vec3(1.,.97,.89)*(.86*strip+.087*fan)
          +vec3(.65,.84,1.)*(.41*panel+.57*glint)*(back?2.2:1.);
 vec3 silicon=env*(vec3(.34,.37,.42)+fres);
 // A single repeated mask. Dimensions, pitches and clearances below are mm.
 vec2 size=vec2(18.,14.);
 vec2 d=mod(q+.5*size,size);
 vec2 b=min(d,size-d);
 float street=grid(d,size,.12,fw);
 float ring=grid(d,size,.75,fw);
 float seal=grid(d,size,.29,fw)-street;
 float pads=band(b.y,.17,.29,fw.y)*pulse(d.x,.104,.18,fw.x)*smoothstep(.31,.41,b.x)
          +band(b.x,.17,.29,fw.x)*pulse(d.y,.104,.175,fw.y)*smoothstep(.31,.41,b.y);
 // Mirrored 4-bank clusters on either side of a shared interconnect.
 vec2 a=b-vec2(.39,.39);
 float ram=band(a.x,0.,5.48,fw.x);
 float control=band(a.y,4.86,6.61,fw.y);
 float banks=grid(a,vec2(2.74,1.62),.098,fw);
 float word=grid(a,vec2(.685,.81),.035,fw);
 float rows=pulse(a.x,.15,1.37,fw.x);
 float decoder=pulse(a.y-.81,.12,1.62,fw.y);
 float array=(1.-.81*banks)*(1.-.31*word)*(1.-.38*rows)*(1.-.64*decoder);
 vec2 c=vec2(a.x-5.48,a.y);
 float channels=grid(c,vec2(1.53,2.43),.11,fw);
 float cells=grid(c,vec2(.51,.405),.045,fw);
 vec2 block=floor(c/vec2(1.53,2.43));
 float gates=hash21(block+17.);
 float tracks=pulse(c.y,.045,.135,fw.y);
 float regs=band(mod(c.x,1.53),.19,.68,fw.x)*band(mod(c.y,2.43),.13,1.61,fw.y);
 float spine=pulse(c.x-.84,.13,1.53,fw.x);
 float alu=(1.-.76*channels)*(1.-.38*cells)*(.64+.36*gates);
 alu*=1.-.54*regs-.26*spine;
 float bus=band(b.x,8.61,9.,fw.x)+band(b.y,6.66,7.,fw.y);
 bus=min(1.,bus);
 float mem=ram*(1.-.76*control);
 float dense=mix(alu,array,mem)*(1.-.9*bus);
 float metal=.07+(1.-mem)*(.32*spine+.32*regs*tracks)+.54*banks*mem+.39*channels*(1.-mem)+.41*bus;
 float path=2.*1.46*(535.+28.*sq(r/150.)+14.*mem)*sqrt(1.-(1.-V.y*V.y)/sq(1.46));
 vec3 film=.73+.27*cos(TAU*path/vec3(620,535,450));
 vec3 die=env*(.037+.10*metal+.19*dense)*film+vec3(.006,.007,.012);
 vec3 dispersed=mix(.72*logic+.69*sy,sx+.32*sy,mem);
 die+=dense*dispersed*(.52+.92*L.y)*(1.+fres);
 die+=regs*(1.-mem)*(.13+.24*tracks)*sx;
 die+=metal*(env+.06)*vec3(.26,.206,.15);
 vec3 border=.095*env+vec3(.008,.007,.014);
 die=mix(die,border,ring)+seal*env*.36+pads*(env+.14)*vec3(.99,.78,.47);
 die+=street*(silicon+.065);
 float mask=1.-smoothstep(147.-aa,147.+aa,r);
 vec3 top=mix(silicon,die,mask);
 top+=vec3(.16,.21,.29)*bell((r-147.38)/(.15+.46*aa));
 return top;
}
void main(){
 float phase=TAU*(fract(uTime/3.)-.4);
 mat2 local=turn(.39+uOpen*TAU*.5);
 bool macro=uCamMode==1;
 vec3 eye=macro?vec3(46,134,177):vec3(0,344,366);
 vec3 target=macro?vec3(75,H,55):vec3(0,H,32);
 vec3 f=normalize(target-eye),x=normalize(cross(f,vec3(0,1,0))),y=cross(x,f);
 vec2 uv=(gl_FragCoord.xy-.5*uResolution)/uResolution.y;
 float lens=macro?3.32:1.91*min(1.,.75*uResolution.x/uResolution.y);
 vec3 ray=normalize(f*lens+x*uv.x+y*uv.y);
 vec2 floorP=eye.xz-eye.y*ray.xz/ray.y;
 vec2 p=floorP+H*ray.xz/ray.y;
 vec2 q=local*p;
 vec2 fw=max(fwidth(q),vec2(.001));
 float dt=edge(q),db=edge(local*floorP);
 float aa=max(.001,.55*fwidth(dt));
 float cover=1.-smoothstep(-aa,aa,min(dt,db));
 float face=1.-smoothstep(-aa,aa,dt+.19);
 float shadow=edge(local*(floorP+vec2(-.56,-.84)));
 float ao=1.-.72*exp(-max(db,0.)*.8);
 float grain=hash21(floor(floorP*3.))-.5;
 float pool=exp(-sq((floorP.x+132.)/173.)-sq((floorP.y+94.)/143.));
 vec3 bench=vec3(.017,.024,.036)*(.57+1.68*pool+.15*grain)*ao*(.36+.64*smoothstep(-.45,.65,shadow));
 vec3 col=bench;
 if(cover>0.){
   vec3 top=surface(p,q,fw,local,-ray,phase,aa);
   float flare=bell((p.x+73.)/32.)+.64*bell((p.x-105.)/19.);
   vec3 side=vec3(.038,.052,.079)*(.52+flare);
   vec3 wafer=mix(side,top,face);
   wafer+=vec3(.62,.76,.94)*(.14+flare)*bell((dt+.105)/(.13+.8*aa))*.18/(.13+.8*aa);
   col=mix(bench,wafer,cover);
 }
 col=max(col,vec3(.002));
 col=col*(2.51*col+.03)/(col*(2.43*col+.59)+.14);
 if(uLightMode==1)col=vec3(dot(col,vec3(.2126,.7152,.0722)));
 fragColor=vec4(pow(col,vec3(1./2.2)),1.);
}
