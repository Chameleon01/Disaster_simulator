// Urban stress test, metres and seconds. SW origin, contiguous west-east rows.
// First-order, unsplit finite volumes, hydrostatic reconstruction, local
// Lax-Friedrichs flux. Built area supplies drag, never a permanent solid cell.
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <iostream>
#include <limits>
#include <stdexcept>
#include <string>
#include <vector>

using namespace std;
constexpr float g=9.81f, dry=.001f, rho=1025.f, cd=1.8f;
struct Cell { float h=0, u=0, v=0; }; // velocities, not momenta
struct Face { float mass=0,x=0,y=0,p=0; };

template<bool vertical>
inline Face flux(Cell l,Cell r,float dz){
  if(l.h<=0 && r.h<=0)return {};
  const float a=max(0.f,l.h-max(0.f,dz)),b=max(0.f,r.h+min(0.f,dz));
  if(a+b==0)return {};
  const float ul=vertical?l.v:l.u,ur=vertical?r.v:r.u;
  const float speed=max(abs(ul)+sqrtf(g*a),abs(ur)+sqrtf(g*b));
  const float left=.5f*a*(ul+speed),right=.5f*b*(ur-speed);
  // Pressure at each side minus its own reconstructed hydrostatic head.
  // The constant local head cancels across opposing faces. This form is
  // exactly zero at rest, including a beach against a dry cell.
  return {left+right,left*l.u+right*r.u,left*l.v+right*r.v,.25f*g*(b*b-a*a)};
}

vector<float> readField(const string& file,size_t n){
  vector<float> a(n);
  ifstream f(file,ios::binary);
  if(!f.read((char*)a.data(),n*4)||f.peek()!=EOF)throw runtime_error(file);
  for(float v:a)if(!isfinite(v))throw runtime_error("non-finite input");
  return a;
}

int run(int argc,char** argv){
  if(argc<10||argc>11)throw runtime_error("DIR nx ny dx dy edge amplitude duration mode [seconds]");
  const string path=string(argv[1])+"/";
  const int w=stoi(argv[2]),h=stoi(argv[3]),n=w*h;
  const float dx=stof(argv[4]),dy=stof(argv[5]);
  const char edge=argv[6][0];
  const float amp=stof(argv[7]),pulse=stof(argv[8]);
  const int mode=stoi(argv[9]),end=argc==11?stoi(argv[10]):480;
  if(w<3||h<3||w>4000||h>4000||!isfinite(dx+dy+amp+pulse)||min(dx,dy)<=0||
     amp<0||pulse<=0||end<=0||end%4||mode<0||mode>2||string("NSEW").find(edge)==string::npos)
    throw runtime_error("invalid domain or source");
  const auto bed=readField(path+"bed.f32",n),cover=readField(path+"cover.f32",n),strength=readField(path+"strength.f32",n);
  vector<Cell> q(n),next(n);
  vector<float> onset(n,-1),stress(n),peak(n);
  vector<Face> south(w);
  vector<uint8_t> bytes(n*4);
  double initial=0,boundaryVolume=0,clipping=0,elapsed=0,wetMax=0;
  long long updates=0;
  float maxDepth=0,maxCfl=0,maxSignal=0,maxSeaDepth=0,maxLandSpeed=0;
  int steps=0,edgeWet=-1,clampedPixels=0;
  for(int i=0;i<n;i++){
    if(cover[i]<0||cover[i]>1||strength[i]<=0)throw runtime_error("invalid material");
    q[i].h=max(0.f,-bed[i]);initial+=q[i].h;
    maxSeaDepth=max(maxSeaDepth,q[i].h);
  }
  ofstream movie(path+"frames.rgba",ios::binary);
  auto save=[&](){
    int wet=0;
    for(int i=0;i<n;i++){
      const Cell s=q[i];
      const bool land=bed[i]>=0;
      const float r=max(0.f,s.h+min(0.f,bed[i]));
      auto encode=[](float f){return uint8_t(min(255.f,max(0.f,f+.5f)));};
      bytes[4*i]=encode(10*r);
      bytes[4*i+1]=encode(128+s.u/.15f);bytes[4*i+2]=encode(128+s.v/.15f);
      bytes[4*i+3]=land?255:0;
      if(r>25.5f||abs(s.u)>19.05f||abs(s.v)>19.05f)clampedPixels++;
      if(land&&s.h>=.05f)wet++;
    }
    wetMax=max(wetMax,wet*double(dx)*dy);
    if(!movie.write((char*)bytes.data(),bytes.size()))throw runtime_error("frame write failed");
  };
  save();
  const float invx=1/dx,invy=1/dy;
  // Skip never-wet runs instead of scanning all high ground. Expand by one
  // neighbour in every direction each step, before evaluating any flux.
  vector<int> left(h,w),right(h,-1),lo(h),hi(h);
  for(int j=0;j<h;j++)for(int i=0;i<w;i++)if(q[j*w+i].h>0){
    left[j]=min(left[j],i);right[j]=max(right[j],i);
  }
  maxSignal=sqrtf(g*maxSeaDepth);
  for(int stop=4;stop<=end;stop+=4){
    while(elapsed<stop-1e-8){
      const float angle=3.14159265f*min(1.f,float(elapsed/pulse));
      const float eta=elapsed<pulse?amp*sinf(angle)*sinf(angle):0;
      // Include the incoming ghost states in the Courant bound.
      const float speed=max({maxSignal,sqrtf(g*(maxSeaDepth+eta)),3*sqrtf(g*eta),.1f});
      const double dt=min(stop-elapsed,double(.70f/(speed*(invx+invy))));
      const float sx=dt*invx,sy=dt*invy;
      maxCfl=max(maxCfl,speed*(sx+sy));
      auto ghost=[&](int index,char side){
        Cell s=q[index];
        const float d=-bed[index];
        float& u=(side=='N'||side=='S')?s.v:s.u;
        const float sign=(side=='S'||side=='W')?1.f:-1.f;
        if(d>0&&side==edge&&elapsed<pulse){
          s.h=d+eta;
          u=sign*2*(sqrtf(g*s.h)-sqrtf(g*d));
        }else if(d<=0){
          // Land boundaries admit outflow only. Flag truncation explicitly.
          if(s.h>=.05f&&edgeWet<0)edgeWet=int(ceil(elapsed));
          if(sign*u>0)u=-u;
        }else{
          // Let outgoing disturbances leave. Prescribe the incoming
          // Riemann invariant of still water at the open sea edges.
          const float c0=sqrtf(g*d),c=sqrtf(g*s.h);
          const float cb=max(0.f,.5f*(c0+c)-.25f*sign*u);
          s.h=cb*cb/g;u=sign*2*(c0-cb);
          if(abs(c-c0)<1e-6f&&abs(q[index].u)+abs(q[index].v)<1e-6f)s=q[index];
        }
        return s;
      };
      for(int j=0;j<h;j++){
        int start=left[j],last=right[j];
        if(j){start=min(start,left[j-1]);last=max(last,right[j-1]);}
        if(j<h-1){start=min(start,left[j+1]);last=max(last,right[j+1]);}
        lo[j]=max(0,start-1);hi[j]=min(w-1,last+1);
      }
      fill(left.begin(),left.end(),w);fill(right.begin(),right.end(),-1);
      fill(south.begin(),south.end(),Face{});
      maxSignal=0;
      for(int j=0;j<h;j++){
        Face west{};
        for(int i=lo[j];i<=hi[j];i++){
          int k=j*w+i;
          Cell s=q[k];
          if(!j){
            south[i]=flux<true>(ghost(k,'S'),s,0);
            boundaryVolume+=south[i].mass*dt*dx;
          }
          if(!i){
            west=flux<false>(ghost(k,'W'),s,0);
            boundaryVolume+=west.mass*dt*dy;
          }
          const Face east=i==w-1?flux<false>(s,ghost(k,'E'),0):flux<false>(s,q[k+1],bed[k+1]-bed[k]);
          const Face north=j==h-1?flux<true>(s,ghost(k,'N'),0):flux<true>(s,q[k+w],bed[k+w]-bed[k]);
          if(i==w-1)boundaryVolume-=east.mass*dt*dy;
          if(j==h-1)boundaryVolume-=north.mass*dt*dx;
          const Face low=south[i];
          float depth=s.h+sx*(west.mass-east.mass)+sy*(low.mass-north.mass);
          float hu=s.h*s.u+sx*(west.x-east.x-west.p-east.p)+sy*(low.x-north.x);
          float hv=s.h*s.v+sx*(west.y-east.y)+sy*(low.y-north.y-low.p-north.p);
          west=east;south[i]=north;
          if(depth<0){
            if(depth<-.0001f)throw runtime_error("negative depth");
            clipping-=depth;depth=0;
          }
          if(depth>0){left[j]=min(left[j],i);right[j]=max(right[j],i);}
          Cell out{depth,0,0};
          if(depth>dry){
            const float u=hu/depth,v=hv/depth,mag=sqrtf(u*u+v*v);
            const float rough=bed[k]>=0?.035f:.024f;
            float frontal=mode==2?0:cover[k];
            if(frontal>0&&mode==1&&onset[k]>=0){
              // Residual debris retains 22% of the façade drag. No change
              // until a prior step has crossed the load threshold.
              const float open=min(1.f,float((elapsed-onset[k])/2.5));
              frontal*=1-.78f*max(0.f,open);
            }
            const float friction=g*rough*rough/(depth*cbrtf(depth))+.5f*cd*frontal/9.f;
            const float factor=1/(1+float(dt)*friction*mag);
            out.u=u*factor;out.v=v*factor;
            const float velocity=mag*factor;
            if(!isfinite(depth+velocity)||velocity>150)throw runtime_error("unstable solution");
            maxSignal=max(maxSignal,sqrtf(g*depth)+max(abs(out.u),abs(out.v)));
            if(bed[k]>=0){
              maxDepth=max(maxDepth,depth);
              if(depth>=.05f)maxLandSpeed=max(maxLandSpeed,velocity);
              peak[k]=max(peak[k],depth);
              if(onset[k]<0&&strength[k]<1e8f){
                const float load=.5f*rho*cd*depth*velocity*velocity;
                // Stable implicit relaxation of a hypothetical one-metre
                // frontage. Sub-cell buildings share this cell's exposure.
                stress[k]+=(load-stress[k])*float(dt/(.75+dt));
                if(stress[k]>=strength[k])onset[k]=float(elapsed+dt);
              }
            }
          }else stress[k]=0;
          next[k]=out;if(depth==0)q[k]={};updates++;
        }
      }
      q.swap(next);elapsed+=dt;steps++;
    }
    save();
  }
  double finalVolume=0,extent=0;
  for(int k=0;k<n;k++){
    finalVolume+=q[k].h;
    if(peak[k]>=.05f)extent+=dx*dy;
  }
  const double area=dx*dy;
  ofstream metrics(path+"metrics.json");
  metrics.precision(12);
  metrics<<"{\"amplitude\":"<<amp<<",\"duration\":"<<pulse<<",\"seconds\":"<<end
    <<",\"edge\":\""<<edge<<"\",\"mode\":"<<mode<<",\"steps\":"<<steps<<",\"updates\":"<<updates
    <<",\"peakDepth\":"<<maxDepth<<",\"maxWetSpeed\":"<<maxLandSpeed<<",\"maxCfl\":"<<maxCfl
    <<",\"wetAreaM2\":"<<extent<<",\"maxFrameAreaM2\":"<<wetMax<<",\"truncatedAtS\":"<<edgeWet
    <<",\"initialM3\":"<<initial*area<<",\"boundaryM3\":"<<boundaryVolume
    <<",\"roundoffRepairM3\":"<<clipping*area<<",\"residualM3\":"<<(finalVolume-initial)*area-boundaryVolume
    <<",\"clampedPixels\":"<<clampedPixels<<"}\n";
  for(auto& field:{make_pair("onset.f32",&onset),make_pair("peak.f32",&peak)}){
    if(!ofstream(path+field.first,ios::binary).write((char*)field.second->data(),n*4))throw runtime_error("write failed");
  }
  cerr<<"steps="<<steps<<" wet area="<<extent/1e6<<" km2 peak="<<maxDepth<<" m\n";
  return 0;
}
int main(int argc,char** argv){
  try{return run(argc,argv);}
  catch(const exception& e){cerr<<e.what()<<'\n';return 1;}
}
