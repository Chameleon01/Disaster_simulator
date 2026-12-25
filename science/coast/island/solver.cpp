// 2-D, first-order unsplit finite volumes, local Lax-Friedrichs flux and
// hydrostatic reconstruction. SI units. Rows increase toward the south.
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <stdexcept>
#include <vector>
#include <omp.h>
using namespace std;
constexpr double g=9.81, dry=0.001, report=0.05, drag=0.5*1025.*1.8;
constexpr uint16_t unset=65535;
struct State { double h,u,v; }; // velocities; discharge is reconstructed before update
struct Flux { double mass,x,y,dp; };

template<bool X> inline Flux face(State a, State b, double dz) {
    // Reconstruct both water columns at the higher of the two bed levels.
    const double ha=max(0.,a.h-max(0.,dz)), hb=max(0.,b.h+min(0.,dz));
    const double ua=X?a.u:a.v, ub=X?b.u:b.v;
    const double speed=max(abs(ua)+sqrt(g*ha),abs(ub)+sqrt(g*hb));
    const double plus=.5*ha*(ua+speed), minus=.5*hb*(ub-speed);
    // Subtract each cell's own hydrostatic pressure from its two faces.
    // The remaining pressure increment has equal sign for the two neighbours.
    return {plus+minus, plus*a.u+minus*b.u, plus*a.v+minus*b.v, .25*g*(hb-ha)*(hb+ha)};
}

// Independent stress test: ideal long waves incident from each open side.
// Not an earthquake source or a reconstruction of a particular event.
double signal(double t, double amplitude) {
    auto pulse=[](double x){return exp(-x*x);};
    if(t<=0) return 0.;
    return amplitude*min(t/35.,1.)*(-.18*pulse((t-110.)/55.)+pulse((t-330.)/112.)
        -.34*pulse((t-625.)/133.)+.42*pulse((t-930.)/160.));
}

template<bool X> inline Flux boundary(State a, double z, double wave, bool low, double incident=0.) {
    // Outgoing invariant comes from the interior. Set the incoming one
    // using a left/right-going simple wave in the resting water column.
    State b=a;
    double normal=X?a.u:a.v, direction=low?1.:-1.;
    if(z>=0.) {
        if(X) b.u=-a.u; else b.v=-a.v; // closed dry-land domain edge
    } else {
        const double d=-z, drive=wave*min(1.,d/20.);
        const double incoming=4.*sqrt(g*max(0.,d+drive))-2.*sqrt(g*d)+incident;
        const double outgoing=direction*normal-2.*sqrt(g*a.h);
        const double c=max(0.,.25*(incoming-outgoing));
        b.h=c*c/g;
        const double un=.5*direction*(incoming+outgoing);
        if(X) b.u=un; else b.v=un;
    }
    return low ? face<X>(b,a,0.) : face<X>(a,b,0.);
}

template<class T> vector<T> readArray(const char* file, size_t n) {
    vector<T> a(n);
    ifstream f(file,ios::binary);
    if(!f.read(reinterpret_cast<char*>(a.data()),n*sizeof(T)) || f.peek()!=EOF)
        throw runtime_error(string("Incorrect input size: ")+file);
    return a;
}
template<class T> void writeArray(ofstream& out, const vector<T>& a) {
    if(!out.write(reinterpret_cast<const char*>(a.data()),a.size()*sizeof(T)))
        throw runtime_error("Cannot write output");
}

int main(int argc, char** argv) try {
    if(argc!=9 && argc!=10) throw runtime_error("solver width height dxM dyM durationS frameStepS amplitudeM threads");
    const int w=stoi(argv[1]), h=stoi(argv[2]), seconds=stoi(argv[5]), step=stoi(argv[6]), threads=stoi(argv[8]);
    const double dx=stod(argv[3]), dy=stod(argv[4]), amp=stod(argv[7]);
    if(w<3 || h<3 || w>8000 || h>8000 || !(dx>0 && dy>0) || seconds<1 || seconds>=65535 ||
        step<1 || seconds%step || threads<1 || threads>32 || !(amp>=0 && amp<=20))
        throw runtime_error("Invalid numerical parameters");
    const string mode=argc==10?argv[9]:"standalone";
    if(mode!="standalone" && mode!="outer" && mode!="inner") throw runtime_error("Unknown mode");
    const int n=w*h;
    ofstream velocity("uv.i16",ios::binary);
    vector<int16_t> uv(n*2);

    const int perimeter=2*(w+h);
    vector<float> edge(perimeter,0.), external;
    if(mode=="inner") external=readArray<float>("edges.f32",perimeter*(seconds/step+1));
    auto bed=readArray<float>("bed.f32",n);
    auto mask=readArray<uint8_t>("mask.u8",n);
    auto init=filesystem::exists("init.f32") ? readArray<float>("init.f32",n) : vector<float>(n);
    vector<State> q(n), next(n);
    vector<double> z(n);
    vector<uint16_t> load(n,unset);
    vector<float> output(n), peakH(n,0.f), peakLoad(n,0.f);
    double initial=0., maxSpeed=0., net=0., maxCfl=0., maxResidual=0., maxV=0.;
    for(int k=0;k<n;k++) {
        z[k]=bed[k];
        if(!isfinite(z[k]) || !isfinite(init[k]) || mask[k]>2 || ((mask[k]==0)!=(z[k]<0)))
            throw runtime_error("Invalid bed, mask or initial condition");
        const double depth=z[k]<0 ? max(0.,-z[k]+init[k]) : 0.;
        q[k]={depth,0.,0.};
        initial+=depth;
        maxSpeed=max(maxSpeed,sqrt(g*depth));
    }
    if(initial<=0.) throw runtime_error("No ocean");
    ofstream frames("frame.f32",ios::binary);
    omp_set_dynamic(0);
    omp_set_num_threads(threads);
    int iterations=0;
    double now=0., residual=0.;
    for(int frame=0;frame<=seconds;frame+=step) {
        while(now<frame-1.e-9) {
            // A safety margin for the external characteristic states as well
            // as the measured maximum speed of the preceding interior state.
            const double bound=max(maxSpeed,3.*sqrt(g*amp));
            const double dt=min(frame-now, .42*min(dx,dy)/bound), rx=dt/dx, ry=dt/dy;
            const double time=now+.5*dt;
            if(mode=="inner") {
                const int index=(frame/step-1)*perimeter;
                const double mix=(time-frame+step)/step;
                for(int i=0;i<perimeter;i++)
                    edge[i]=(1.-mix)*external[index+i]+mix*external[index+perimeter+i];
            }
            const double west=signal(time-80.,.82*amp), east=signal(time-40.,.90*amp);
            const double north=signal(time-140.,.75*amp), south=signal(time,amp);
            double transfer=0., speed=0., minH=0., vmax=0.;
            int bad=0;
            // Each thread owns a strip of complete rows. Interior faces are
            // reused, with one independently evaluated interface between strips.
            #pragma omp parallel reduction(+:transfer) reduction(max:speed,vmax,bad) reduction(min:minH)
            {
                int id=omp_get_thread_num(), nt=omp_get_num_threads();
                const int lo=h*id/nt, hi=h*(id+1)/nt;
                static thread_local vector<Flux> top;
                top.resize(w);
                if(hi>lo) for(int x=0;x<w;x++){
                    int k=lo*w+x;
                    top[x]=lo==0?boundary<false>(q[k],z[k],north,true,edge[2*h+x]):face<false>(q[k-w],q[k],z[k]-z[k-w]);
                    if(lo==0) transfer+=ry*top[x].mass;
                }
                for(int y=lo;y<hi;y++) {
                    const int row=y*w;
                    Flux left=boundary<true>(q[row],z[row],west,true,edge[y]);
                    transfer+=rx*left.mass;
                    for(int x=0;x<w;x++) {
                        const int k=row+x;
                        const State a=q[k];
                        if(a.h==0. && x+1<w && y+1<h && q[k+1].h==0. && q[k+w].h==0.
                           && left.mass==0. && top[x].mass==0.) {
                            next[k]={}; left={}; top[x]={}; continue;
                        }
                        const Flux right=x+1<w?face<true>(a,q[k+1],z[k+1]-z[k]):boundary<true>(a,z[k],east,false,edge[h+y]);
                        const Flux bottom=y+1<h?face<false>(a,q[k+w],z[k+w]-z[k]):boundary<false>(a,z[k],south,false,edge[2*h+w+x]);
                        const Flux up=top[x];
                        double hn=a.h+rx*(left.mass-right.mass)+ry*(up.mass-bottom.mass);
                        double hu=a.u*a.h+rx*(left.x-right.x-left.dp-right.dp)+ry*(up.x-bottom.x);
                        double hv=a.v*a.h+rx*(left.y-right.y)+ry*(up.y-bottom.y-up.dp-bottom.dp);
                        left=right; top[x]=bottom;
                        if(!isfinite(hn) || !isfinite(hu) || !isfinite(hv)) bad=1;
                        minH=min(minH,hn);
                        if(hn<=dry) {
                            next[k]={max(0.,hn),0.,0.};
                            continue;
                        }
                        double u=hu/hn, v=hv/hn;
                        if(hn<100.) {
                            const double m=mask[k]==0?.025:.045;
                            const double friction=1.+dt*g*m*m*sqrt(u*u+v*v)/(hn*cbrt(hn));
                            u/=friction; v/=friction;
                        }
                        next[k]={hn,u,v};
                        const double vel=max(abs(u),abs(v));
                        vmax=max(vmax,vel);
                        speed=max(speed,vel+sqrt(g*hn));
                        if(mask[k]==1 && hn>=report) {
                            const double force=drag*hn*(u*u+v*v);
                            peakLoad[k]=max(peakLoad[k],float(force));
                            peakH[k]=max(peakH[k],float(hn));
                            if(load[k]==unset && force>=25000.) load[k]=uint16_t(ceil(now+dt-1.e-9));
                        }
                    }
                    transfer-=rx*left.mass;
                }
                if(hi==h && hi>lo) for(const Flux& f:top) transfer-=ry*f.mass;
            }
            const double cfl=(rx+ry)*max(maxSpeed,speed);
            if(bad || minH < -1.e-8 || cfl>1.00001 || !isfinite(speed) || speed<=0. || dt<1.e-8) {
                cerr<<"t="<<now<<" minH="<<minH<<" CFL="<<cfl<<" speed="<<speed<<endl;
                throw runtime_error("Stability check failed");
            }
            maxCfl=max(maxCfl,cfl); maxSpeed=speed; maxV=max(maxV,vmax);
            net+=transfer; now+=dt; iterations++;
            q.swap(next);
        }
        double volume=0., maxLand=0.; int wet=0;
        for(int k=0;k<n;k++) {
            volume+=q[k].h;
            output[k]=float(q[k].h);
            if(mask[k]==1 && q[k].h>=report) { wet++; maxLand=max(maxLand,q[k].h); }
        }
        residual=(volume-initial-net)/initial;
        maxResidual=max(maxResidual,abs(residual));
        writeArray(frames,output);
        for(int k=0;k<n;k++){
            uv[2*k]=int16_t(round(1000.*clamp(q[k].u,-32.767,32.767)));
            uv[2*k+1]=int16_t(round(1000.*clamp(q[k].v,-32.767,32.767)));
        }
        writeArray(velocity,uv);
        cout<<"t="<<frame<<" iterations="<<iterations<<" wet="<<wet<<" maxH="<<maxLand
            <<" balance="<<residual<<" cfl="<<maxCfl<<endl;
    }
    frames.close();
    velocity.close();
    if(!frames || !velocity) throw runtime_error("Incomplete frame stream");
    ofstream hits("load-threshold.u16",ios::binary), depths("peak.f32",ios::binary), forces("load-max.f32",ios::binary);
    writeArray(hits,load); writeArray(depths,peakH); writeArray(forces,peakLoad);
    ofstream meta("solver.json");
    meta<<setprecision(14)<<"{\n\"width\":"<<w<<",\"height\":"<<h<<",\"dxM\":"<<dx<<",\"dyM\":"<<dy
        <<",\"durationS\":"<<seconds<<",\"stepS\":"<<step<<",\"amplitudeM\":"<<amp
        <<",\"maxCfl\":"<<maxCfl<<",\"maxVelocityComponentMps\":"<<maxV
        <<",\"initialVolumeM3\":"<<initial*dx*dy<<",\"netBoundaryInflowM3\":"<<net*dx*dy
        <<",\"relativeVolumeResidual\":"<<residual<<",\"maxRelativeVolumeResidual\":"<<maxResidual
        <<",\"iterations\":"<<iterations<<",\"loadThresholdNPerM\":25000,\"landWetThresholdM\":0.05,"
        <<"\"dryToleranceM\":0.001,\"manningSea\":0.025,\"manningLand\":0.045}\n";
    if(maxResidual>1.e-7 || !meta) throw runtime_error("Volume budget or metadata failed");
    return 0;
} catch (const exception& ex) { cerr<<ex.what()<<endl; return 1; }
