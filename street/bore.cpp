// Idealized beach. SI units. Local Lax-Friedrichs, hydrostatic reconstruction.
// z=120 is an imposed long wave. Rigid shop footprints leave open alleys.
// This is NOT driven by the H77 solution. It is a synthetic classroom demo.
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <algorithm>
using namespace std;
constexpr int W=513,H=457,N=W*H;
constexpr int land=108;
constexpr double dx=.5,dt=.01,g=9.81,eps=1e-5;
struct State { double h,x,y; };
State q[N],dq[N],v[N];
double bed[N];
bool solid[N];
// Reflect normal momentum at an impermeable face. A ghost cell has the
// fluid cell's bed and depth so mass flux through this face is exactly zero.
template<bool X> inline void wall(State a,State b,bool left,State &da,State &db);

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
template<bool X> inline void wall(State a,State b,bool left,State& da,State& db){
 State fluid=left?b:a, image=fluid,dummy{};
 if(X)image.x*=-1;else image.y*=-1;
 if(left)flux<X>(image,fluid,0,dummy,db);
 else flux<X>(fluid,image,0,da,dummy);
}
template<bool X> inline void face(int i,int j){
 if(!solid[i]&&!solid[j])flux<X>(v[i],v[j],bed[j]-bed[i],dq[i],dq[j]);
 else if(solid[i]!=solid[j])wall<X>(v[i],v[j],solid[i],dq[i],dq[j]);
}
bool shop(double x,double z){
 if(z < -16 || z > -7.75) return false;
 int j=int(round(x/10.2))+12;
 if(j<0||j>24)return false;
 double cx=(j-12)*10.2+sin(j*4.77)*.34;
 double front=-8-(.5+sin(j*8.13))*.22;
 return abs(x-cx)<=4.1&&z<=front&&z>=front-7.25;
}
double relief(double x,double z){
 if(z < -30)return (-30.-z)*.033;

 if(z<=7)return abs(z)<=3.2?-.115:0.;
 double a=min(1.,(z-7.)*.16);
 double bar=.28*sin(.115*x+.09*z)+.10*sin(.24*x-.26*z)+.085*cos(.55*x-.69*z);
 return -(z-7.)*.088+a*bar;
}
int main(){
 FILE *out=fopen(".cache/bore.bin","wb");
 FILE *velocity=fopen(".cache/flow.bin","wb");
 if(!out||!velocity)return 2;
 static int16_t data[N];

 for(int i=0;i<N;i++){
  const double x=.5*(i%W)-128,z=.5*(i/W)-land;
  bed[i]=relief(x,z);
  solid[i]=shop(x,z);
  q[i].h=max(0.,-2.3-bed[i]);
  data[i]=round(bed[i]*1000.);
 }
 fwrite(data,sizeof(data),1,out);
 for(int step=0;step<=6000;step++){
  if(step%25==0){
   for(int k=0;k<N;k++)data[k]=round(q[k].h*1000.);
   fwrite(data,sizeof(data),1,out);
   // Flow at 1 m spacing on the active seaward strip, signed cm/s.
   int p=0;
   for(int row=2*(land-8);row<H;row+=2)for(int col=0;col<W;col+=2){
    const State& a=q[row*W+col];
    const double scale=a.h>.018?100/a.h:0;
    for(double speed:{a.x*scale,a.y*scale}){
     if(!isfinite(speed)||abs(speed)>32767)return 3;
     data[p++]=round(speed);
    }
   }
   fwrite(data,sizeof(int16_t),p,velocity);
   if(step%200==0){
    printf("t=%d",step/100);
    for(int z:{-100,-75,-50,-30,-20,-5,0,5,10,20,30,45,60,100})
     printf(" z%d=%.2f",z,q[(z+land)*2*W+256].h);
    printf("\n");
   }
  }
  if(step==6000)break;
  for(int k=0;k<N;k++){
   State s=q[k]; v[k]=s.h>eps?State{s.h,s.x/s.h,s.y/s.h}:State{s.h,0,0};dq[k]={};
  }
  State dummy{};
  for(int i=0;i<H;i++){
   int j=i*W;State a=v[j];flux<true>({a.h,-a.x,a.y},a,0,dummy,dq[j]);
   for(int k=j;k<j+W-1;k++)face<true>(k,k+1);
   j+=W-1;a=v[j];flux<true>(a,{a.h,-a.x,a.y},0,dq[j],dummy);
  }
  for(int k=0;k<N-W;k++)face<false>(k,k+W);
  for(int i=0;i<W;i++){
   State a=v[i];flux<false>({a.h,a.x,-a.y},a,0,dummy,dq[i]);
   int j=N-W+i;a=v[j];
   double x=.5*i-128,t=step*dt-.011*x-.24*sin(.115*x);
   double z=-2.3-1.0*exp(-pow((t-6)/3.6,2.))+2.4*exp(-pow((t-16.)/5.3,2.))+.72*exp(-pow((t-33.)/4.5,2.));
   double c0=sqrt((-2.3-bed[j])*g),minus=2*c0-4*sqrt((z-bed[j])*g),plus=a.y+2*sqrt(a.h*g);
   flux<false>(a,{(plus-minus)*(plus-minus)/(16*g),0,.5*(plus+minus)},0,dq[j],dummy);
  }
  for(int k=0;k<N;k++){
   State &a=q[k];a.h+=dt/dx*dq[k].h;a.x+=dt/dx*dq[k].x;a.y+=dt/dx*dq[k].y;
   if(!(a.h>=-1e-8&&a.h<25.)){fprintf(stderr,"unstable at %d\n",step);return 1;}
   if(a.h<eps)a={max(0.,a.h),0,0};
   else if(a.h<4.){
    double m=.024;
    double kf=1.+dt*g*m*m*sqrt(a.x*a.x+a.y*a.y)/pow(a.h,7./3.);
    a.x/=kf;a.y/=kf;
   }
  }
 }
 fclose(velocity);fclose(out);
}
