#version 300 es
// Provenance: gokayfem/glsl-studies@fbd8580b (MIT), fluids/lib/09_two_wave_sources_in_a_basin.glsl
precision highp float;
precision highp int;
uniform vec2 uResolution;
uniform float uTime,uOpen;
uniform int uCamMode,uLightMode;
uniform vec3 uTouch,uPrior;
out vec4 fragColor;

const vec2 box=vec2(1.25,1.13);
const mat2 turn=mat2(.995,.0998,-.0998,.995);
float sq(float x){return x*x;}
float bell(float x){return exp(-x*x);}
float hash(vec2 p){
    uvec2 a=uvec2(ivec2(p));
    uint b=a.x*1597334677u+a.y*3812015801u;
    b=(b^(b>>16))*2246822519u;
    return float(b^(b>>13))*(1./4294967296.);
}
float noise2(vec2 p){
    vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
               mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
float rock(vec2 p){
    mat2 m=mat2(1.72,1.16,-1.16,1.72);
    return .5*noise2(p)+.27*noise2(m*p)+.15*noise2(m*m*p)+.08*noise2(m*m*m*p);
}
vec2 plane(vec2 uv){
    vec2 p=(uv-.5)*vec2(2.66667,2.52);
    if(uCamMode==1)p=p*.4+vec2(.04,.02);
    return turn*p;
}
// Chirped capillary-gravity wave packet and its rigid-wall images
vec2 impulse(vec2 p,vec2 s,float t){
    if(t<=0.||t>=3.)return vec2(0);
    float radius=.673*t,width=.098+.136*t;
    float reach=sq(radius+3.05*width),invW=1./width;
    vec2 slope=vec2(0);
    for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
        vec2 id=vec2(x,y);
        vec2 d=p-(s+2.*id*(box-id*s));
        float rr=dot(d,d)+.00015;
        if(rr>reach)continue;
        float r=sqrt(rr);
        float q=(r-radius)*invW;
        if(q < -3.05)continue;
        float a=exp(-q*q)*inversesqrt(.115+r);
        float phase=(r-radius)*51.+1.64*q*q-4.8*t;
        float gain=(x==0&&y==0)?1.:.76*(1.-uOpen);
        slope+=gain*a*(sin(phase)+.13*sin(phase*1.81+.7))*d/r;
    }
    return slope*.135*smoothstep(0.,.083,t)*(1.-smoothstep(1.65,3.,t));
}
vec3 film(vec3 x){
    return pow(clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.),vec3(.45455));
}
void main(){
    vec2 p=plane(gl_FragCoord.xy/uResolution);
    vec2 edge=box-abs(p);
    float e=min(edge.x,edge.y);
    vec2 inward=-sign(p)*(edge.x<edge.y?vec2(1,0):vec2(0,1));
    vec2 s;
    if(uTouch.z>0.){
        s=impulse(p,clamp(plane(uTouch.xy),.04-box,box-.04),uTouch.z)
         +impulse(p,clamp(plane(uPrior.xy),.04-box,box-.04),uPrior.z);
    }else{
        float t=fract(uTime/3.)*3.;
        s=impulse(p,vec2(-.45,.185),mod(t+2.92,3.))
         +impulse(p,vec2(.388,-.155),mod(t+2.44,3.));
    }
    // Capillary rise at the contact line and a faint cross-current.
    float clock=6.2831853*fract(uTime/3.);
    vec2 drift=vec2(cos(clock),sin(clock));
    s+=.013*(vec2(noise2(6.*p+drift*.34),noise2(8.*p.yx-drift*.45))-.5);
    float meniscus=exp(-max(e,0.)*93.);
    s+=inward*(.31+.042*(noise2(p*118.)-.5))*meniscus;
    vec2 b=p+s*.102+vec2(-.025,.174);
    vec2 dx=dFdx(b)*uResolution.y/2.52,dy=dFdy(b)*uResolution.y/2.52;
    float focus=clamp(2.-(dx.x*dy.y-dx.y*dy.x)*(uCamMode==1?6.25:1.),.15,2.5);
    vec3 gold=vec3(1.,.56,.245),sky=vec3(.42,.76,1.);
    if(uLightMode==2){gold=vec3(1.,.36,.12);}
    if(uLightMode==3){gold=vec3(.66,.9,1.);}
    vec3 col;
    if(e>=0.){
        float grain=noise2(b*186.);
        float pat=rock(b*5.+noise2(b*6.)*1.34);
        float mott=(.65*noise2(46.*b)+.35*noise2(116.*b));
        float fleck=smoothstep(.66,.88,grain*.71+.29*mott);
        float sun=b.y+.54*b.x+.21*pat;
        float ray=smoothstep(-.31,.04,sun)*(1.-smoothstep(.55,.8,sun));
        if(uLightMode==2)ray=bell(4.*(b.x+.45*b.y+.3));
        if(uLightMode==3)ray=smoothstep(-.25,1.1,b.y);
        vec3 bed=mix(vec3(.006,.032,.048),vec3(.045,.149,.129),smoothstep(.28,.77,pat));
        bed*=.37+.83*mott+.35*grain;
        bed+=vec3(.066,.046,.019)*fleck*(.35+.65*smoothstep(.21,.7,pat));
        float wall=b.y-box.y;
        if(wall>0.){
            vec2 uv=vec2(b.x,wall);
            bed=mix(vec3(.014,.024,.018),vec3(.175,.093,.046),rock(uv*vec2(92,16)));
            bed*=.24+smoothstep(.0,.18,wall);
        }
        col=bed*(.29+ray*vec3(1.56,1.34,.96)*focus*(.32+.68*focus));
        col*=.12+.88*smoothstep(-.04,.19,min(box.x-abs(b.x),abs(box.y-abs(b.y))));
        vec2 v=p*.39+s*2.24;
        float k=v.x+.51*v.y;
        if(uLightMode==2)k=v.y-.31*v.x+.1;
        if(uLightMode==3)k=.45-v.y;
        float w=k+.075*(noise2(v*7.)-.5);
        col+=sky*(.009+.155*bell((w+.43)*7.)+.61*bell((w+.54)*38.))*(.25+.75*noise2(v*4.));
        col+=gold*(.18*bell((w-.46)*7.)+1.15*bell((w-.55)*38.)+2.1*bell((w-.585)*113.))*(.25+smoothstep(-.65,.54,v.y));
        col+=gold*1.72*exp(-189.*dot(v-vec2(.33,.36),v-vec2(.33,.36)));
        float trim=v.y-.28*v.x;
        col+=sky*(.041*bell((trim-.17)*9.)+.235*bell((trim-.223)*57.))*(.2+.8*smoothstep(-.44,.03,-v.x));
        col+=vec3(.99,.81,.59)*.093*bell((k-.07)*13.)*smoothstep(-.36,.5,v.y);
        // Small air beads pinned along the inner lip.
        if(e<.053){
            float u=dot(p,inward.yx)*36.;
            float seed=hash(vec2(floor(u),inward.x+3.*inward.y));
            vec2 z=vec2(fract(u)-.5,e*36.-.34-seed*.49);
            float size=.055+.235*sq(seed);
            float d=length(z);
            if(seed>.53){
                col*=1.-.64*(1.-smoothstep(size*.62,size+.07,d));
                col+=bell((d-size)*20.)*(.085+max(z.y-z.x,0.)*2.)*sky;
                col+=gold*1.85*exp(-410.*dot(z-size*vec2(.43,.52),z-size*vec2(.43,.52)));
            }
        }
        col*=1.-.53*meniscus;
    }else{
        float ray=smoothstep(-.54,.7,p.y+.65*p.x);
        float g=rock(p*90.),a=noise2(p*365.);
        col=mix(vec3(.115,.052,.023),vec3(.023,.065,.057),smoothstep(.4,.67,rock(p*11.)+.22*g));
        col*=(.26+g*g+a*.5)*(.36+ray);
        col+=gold*(.02+g*g)*(.38*bell((e+.021)*130.)+1.4*bell((e+.008)*500.)+.5*bell((e+.084)*280.));
        float groove=e+.058+.002*(g-.5);
        col*=1.-.84*bell(groove*229.);
        col+=gold*(.045+.15*a)*bell((groove+.006)*372.);
        col*=.22+.78*smoothstep(-.112,-.091,e);
    }
    col=film(col*(1.-.18*dot(p,p)));
    if(uLightMode==1)col=vec3(dot(col,vec3(.2126,.7152,.0722)));
    fragColor=vec4(col,1);
}
