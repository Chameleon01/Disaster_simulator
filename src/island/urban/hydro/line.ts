type Visit=(gx:number,gy:number,nx:number,nz:number,span:number,seed:number)=>void
const dx=100.778,dz=102.107

/** Follow the t-isoline of first arrival times. The texture starts in the
 * north-west, with cell centres at (i+.5,j+.5). Normals point towards later
 * arrivals in physical east/south coordinates. A negative time is missing
 * support, never a very early wave. */
export function sampleLine(times:ArrayLike<number>,width:number,height:number,
  centerX:number,centerY:number,t:number,rangeM:number,visit:Visit):void{
  if(!Number.isFinite(t+rangeM+centerX+centerY)||t<0||width<2||height<2||times.length<width*height)return
  const radius=225+1675*Math.min(1,Math.max(0,rangeM/1250)),r2=radius*radius
  const west=Math.max(0,Math.floor(centerX-radius/dx-.5)),east=Math.min(width-2,Math.floor(centerX+radius/dx-.5))
  const north=Math.max(0,Math.floor(centerY-radius/dz-.5)),south=Math.min(height-2,Math.floor(centerY+radius/dz-.5))
  const u=[0,0,0,0,0],v=[0,0,0,0,0]
  let col=0,row=0,a=0,b=0,c=0,d=0
  function segment(i:number,j:number){
    const twist=a-b+c-d
    if(i!==4&&j!==4&&Math.abs(twist)>1e-7){
      // Split a curved branch where its tangent turns through 45 degrees.
      // The two axes then sample it with bounded spacing even at a saddle.
      const x0=(a-d)/twist,z0=(a-b)/twist
      const product=(b*d-a*c)/(twist*twist)
      const x=x0+Math.sign(u[i]+u[j]-2*x0)*Math.sqrt(Math.abs(product)*dz/dx)
      const z=z0+Math.sign(v[i]+v[j]-2*z0)*Math.sqrt(Math.abs(product)*dx/dz)
      if((x-u[i])*(x-u[j])<=0&&(z-v[i])*(z-v[j])<=0&&
        Math.hypot(x-u[i],z-v[i])>1e-5&&Math.hypot(x-u[j],z-v[j])>1e-5){
        u[4]=x;v[4]=z
        segment(i,4);segment(4,j)
        return
      }
    }
    const sx=(u[j]-u[i])*dx,sz=(v[j]-v[i])*dz
    const length=Math.hypot(sx,sz)
    if(length<.01)return
    // A complete edge exactly equal to t can be shared by both quads at
    // a local minimum. In that case let its north/west neighbour own it.
    if(u[i]===0&&u[j]===0&&col>0&&times[row*width+col-1]>t&&times[(row+1)*width+col-1]>t)return
    if(v[i]===0&&v[j]===0&&row>0&&times[(row-1)*width+col]>t&&times[(row-1)*width+col+1]>t)return
    const distance=Math.hypot((col+1-centerX)*dx,(row+1-centerY)*dz)
    const spacing=distance<280?3:distance<650?4:distance<1050?6:9
    const n=Math.max(1,Math.round(length/spacing)),span=length/n
    const alongX=Math.abs(sx)>=Math.abs(sz)
    for(let k=0;k<n;k++){
      const f=(k+.5)/n
      let x=u[i]+(u[j]-u[i])*f,z=v[i]+(v[j]-v[i])*f
      // Fit the bilinear time field, rather than the straight chord, on a
      // curved front. The dominant tangent axis is the independent variable.
      if(alongX){
        const denom=d-a+twist*x
        if(Math.abs(denom)>1e-8)z=-(a+(b-a)*x)/denom
      }else{
        const denom=b-a+twist*z
        if(Math.abs(denom)>1e-8)x=-(a+(d-a)*z)/denom
      }
      if(x<0||x>1||z<0||z>1)continue
      const gx=col+.5+x,gy=row+.5+z
      if(((gx-centerX)*dx)**2+((gy-centerY)*dz)**2>r2)continue
      const nx=(b-a+twist*z)/dx,nz=(d-a+twist*x)/dz
      const norm=Math.hypot(nx,nz)
      if(norm<1e-7)continue
      // Keep particle phases tied to the transverse grid, even when a
      // straight front crosses into the next row or column.
      const seed=alongX?2*Math.floor(gx*128):2*Math.floor(gy*128)+1
      visit(gx,gy,nx/norm,nz/norm,span,seed)
    }
  }
  for(row=north;row<=south;row++)for(col=west;col<=east;col++){
    const offset=row*width+col
    a=times[offset];b=times[offset+1];c=times[offset+width+1];d=times[offset+width]
    if(!(a>=0&&b>=0&&c>=0&&d>=0)||!Number.isFinite(a+b+c+d))continue
    a-=t;b-=t;c-=t;d-=t
    let n=0
    if((a>0)!==(b>0)){u[n]=a/(a-b);v[n++]=0}
    if((b>0)!==(c>0)){u[n]=1;v[n++]=b/(b-c)}
    if((c>0)!==(d>0)){u[n]=d/(d-c);v[n++]=1}
    if((d>0)!==(a>0)){u[n]=0;v[n++]=a/(a-d)}
    if(n===2)segment(0,1)
    // Use the asymptotic decider for the two possible saddle topologies.
    if(n===4){
      if(a*c>=b*d){segment(0,1);segment(2,3)}
      else{segment(0,3);segment(1,2)}
    }
  }
}
