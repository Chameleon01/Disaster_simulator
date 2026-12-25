// Monai, CRIEPI 1:400 tank. First-order finite volumes, hydrostatic reconstruction
// and local Lax-Friedrichs flux. All quantities SI. Grid samples used as cell centers.
#include <cmath>
#include <cstdio>
#include <algorithm>
#include <cstdlib>
#include <cstdint>
using namespace std;
constexpr int W=393,H=244,N=W*H;
constexpr double dx=.014,dt=.0025,g=9.81,eps=1e-6;
struct State { double h,x,y; };
State q[N],dq[N],v[N];
double bed[N],incident[451];
FILE* readTable(const char* path) {
 FILE* f=fopen(path,"r");char b[256]; if(!f || !fgets(b,256,f)) abort();return f;
}
template<bool X> inline void flux(State a,State b,double dz,State& da,State& db){
 const double ha=max(0.,a.h-max(0.,dz)),hb=max(0.,b.h+min(0.,dz));
 double ua=X?a.x:a.y, ub=X?b.x:b.y;
 double s=max(abs(ua)+sqrt(g*ha),abs(ub)+sqrt(g*hb));
 double f1=.5*ha*(ua+s),f2=.5*hb*(ub-s);
 double fh=f1+f2, fx=f1*a.x+f2*b.x,fy=f1*a.y+f2*b.y;
 // Local pressure correction (subtract each cell's constant hydrostatic term).
 double dp=.25*g*(hb*hb-ha*ha);
 da.h-=fh;db.h+=fh;da.x-=fx;db.x+=fx;da.y-=fy;db.y+=fy;
 if(X){da.x-=dp;db.x-=dp;}else{da.y-=dp;db.y-=dp;}
}
int main(){
 auto f=readTable("lab/MonaiValley_Bathymetry.txt");
 for(int x=0;x<W;x++)for(int y=0;y<H;y++){
  double a,b,d;if(fscanf(f,"%lf%lf%lf",&a,&b,&d)!=3 || abs(a-x*dx)>1e-6 || abs(b-y*dx)>1e-6 || !isfinite(d) || abs(d)>.2)abort();
  bed[y*W+x]=-d;q[y*W+x].h=max(d,0.);
 }fclose(f);f=readTable("lab/MonaiValley_InputWave.txt");
 for(int j=0;j<451;j++){double t;if(fscanf(f,"%lf%lf",&t,&incident[j])!=2 || abs(t-.05*j)>1e-5 || !isfinite(incident[j]))abort();}fclose(f);
 auto out=fopen(".cache/monai.bin","wb");auto traces=fopen(".cache/monai.csv","w");
 int16_t data[N];for(int k=0;k<N;k++)data[k]=round(bed[k]*1e5);fwrite(data,sizeof(data),1,out);
 for(int t=0;t<=9000;t++){
  if(t%40==0){for(int k=0;k<N;k++) data[k]=round(q[k].h*1e5);fwrite(data,sizeof(data),1,out);}
  if(t%20==0){fprintf(traces,"%.2f",t*dt);for(int i:{85,121,157}){int k=i*W+323; fprintf(traces,",%.7f",q[k].h+bed[k]);}fprintf(traces,"\n");}
  if(t==9000)break;
  for(int k=0;k<N;k++){
   State s=q[k]; v[k]=s.h>eps?State{s.h,s.x/s.h,s.y/s.h}:State{s.h,0,0};dq[k]={};
  }
  // Incoming Riemann invariant from measured displacement, outgoing invariant extrapolated.
  double z=incident[t/20]+(incident[t/20+1]-incident[t/20])*(t%20)*.05;
  State dummy{};
  for(int i=0;i<H;i++){
   int j=i*W;
   double c0=sqrt(-bed[j]*g),plus=4*sqrt((z-bed[j])*g)-2*c0,minus=v[j].x-2*sqrt(v[j].h*g);
   flux<true>({(plus-minus)*(plus-minus)/(16*g),.5*(plus+minus),0},v[j],0,dummy,dq[j]);
   for(int k=j;k<j+W-1;k++)flux<true>(v[k],v[k+1],bed[k+1]-bed[k],dq[k],dq[k+1]);
   j+=W-1;State a=v[j];flux<true>(a,{a.h,-a.x,a.y},0,dq[j],dummy);
  }
  for(int k=0;k<N-W;k++)flux<false>(v[k],v[k+W],bed[k+W]-bed[k],dq[k],dq[k+W]);
  for(int i=0;i<W;i++){
   State a=v[i];flux<false>({a.h,a.x,-a.y},a,0,dummy,dq[i]);
   int j=N-W+i;a=v[j];flux<false>(a,{a.h,a.x,-a.y},0,dq[j],dummy);
  }
  for(int k=0;k<N;k++){
   auto &s=q[k];s.h+=dt/dx*dq[k].h;s.x+=dt/dx*dq[k].x;s.y+=dt/dx*dq[k].y;
   if(!(s.h>=-1e-8 && s.h<.325)){fprintf(stderr,"Unstable step %d cell %d\n",t,k);return 1;}
   if(s.h<eps)s={max(0.,s.h),0,0};
  }
 } fclose(out);fclose(traces);
}
