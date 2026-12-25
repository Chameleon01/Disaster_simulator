#!/usr/bin/env node
/** Compare the illustrative structural response against one or more shipped hydraulic datasets. */
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {basename, join, resolve} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {hydraulics} from '../../src/street/hydraulics'
import {assess, designs, factors, lineLoad, sampleDt, sites, solve} from '../../src/structures/response'

const DEPTH_SAMPLES=513*457*242
const FLOW_ROWS_LEGACY=129, FLOW_ROWS_COUPLED=139
function fail(message:string):never { throw new Error(message) }
async function loadDataset(directory:string,stem:'bore'|'flow') {
  const gz=join(directory,`${stem}.i16.gz`),raw=join(directory,`${stem}.bin`)
  let bytes:Buffer
  try { bytes=await readFile(gz); bytes=gunzipSync(bytes) }
  catch (error) {
    // Fall back only when the compressed file is absent; malformed gzip should be visible.
    if ((error as NodeJS.ErrnoException).code!=='ENOENT') throw error
    bytes=await readFile(raw)
  }
  if (bytes.byteLength%2) fail(`${directory}/${stem}: byte length is not int16-aligned`)
  return {bytes,hash:createHash('sha256').update(bytes).digest('hex')}
}
function int16(bytes:Buffer,expected:number,label:string):Int16Array {
  if (bytes.byteLength!==expected*2) fail(`${label}: expected ${expected*2} bytes, received ${bytes.byteLength}`)
  if (bytes.byteOffset%2===0) return new Int16Array(bytes.buffer,bytes.byteOffset,expected)
  const copy=Buffer.from(bytes)
  return new Int16Array(copy.buffer,copy.byteOffset,expected)
}
async function compare(directory:string) {
  const [depthData,flowData]=await Promise.all([loadDataset(directory,'bore'),loadDataset(directory,'flow')])
  const depth=int16(depthData.bytes,DEPTH_SAMPLES,`${directory}/bore`)
  const velocityRows=flowData.bytes.byteLength/(241*257*2*2)
  if (velocityRows!==FLOW_ROWS_LEGACY&&velocityRows!==FLOW_ROWS_COUPLED) fail(`${directory}/flow: expected 129 or 139 rows, received ${velocityRows}`)
  const velocity=int16(flowData.bytes,241*velocityRows*257*2,`${directory}/flow`)
  const {flowAt}=hydraulics(depth,velocity)
  let capacities:object[], nominalOnsets:object[], couplingResistance:number|null=null
  if (velocityRows===FLOW_ROWS_COUPLED) {
    const metadata=JSON.parse(await readFile(join(directory,'summary.json'),'utf8')) as {coupling?:{resistance?:unknown}}
    const resistance=metadata.coupling?.resistance
    if (typeof resistance!=='number'||!Number.isFinite(resistance)||resistance<=0) fail(`${directory}/summary.json: coupling.resistance must be a positive number`)
    couplingResistance=resistance
    const events=sites.map(site=>{
      const loads=Float64Array.from({length:241},(_,i)=>lineLoad(site,i*sampleDt,flowAt))
      return solve(loads,site.variant,resistance)
    })
    const collapsed=events.flatMap((run,id)=>run.onset===null?[]:[{id,name:designs[sites[id].variant].name,onset:run.onset}])
    const times=collapsed.map(event=>event.onset)
    capacities=[{factor:resistance,collapseCount:collapsed.length,firstOnset:times.length?Math.min(...times):null,lastOnset:times.length?Math.max(...times):null}]
    nominalOnsets=events.map((run,id)=>({id,x:sites[id].x,z:sites[id].z,variant:sites[id].variant,design:designs[sites[id].variant].name,onset:run.onset,yieldS:run.yieldS}))
  } else {
    const reports=assess(flowAt)
    capacities=factors.map((factor,index)=>{
      const events=reports.flatMap(site=>{
        const onset=site.runs[index].onset
        return onset===null?[]:[{id:site.id,name:site.design.name,onset}]
      })
      const times=events.map(e=>e.onset)
      return {factor,collapseCount:events.length,firstOnset:times.length?Math.min(...times):null,lastOnset:times.length?Math.max(...times):null}
    })
    nominalOnsets=reports.map(site=>({id:site.id,x:site.x,z:site.z,variant:site.variant,design:site.design.name,onset:site.runs[1].onset,yieldS:site.runs[1].yieldS}))
  }
  return {
    dataset:basename(resolve(directory)),
    hashesDecompressed:{boreSha256:depthData.hash,flowSha256:flowData.hash},
    capacityResults:capacities,
    nominalPerShop:nominalOnsets,
    ...(couplingResistance===null?{}:{couplingResistance}),
    assumptions:{sampleIntervalSeconds:sampleDt,...(couplingResistance===null?{capacityFactors:factors}:{appliedResistance:couplingResistance})}
  }
}
async function main(){
  const directories=process.argv.slice(2)
  if(!directories.length) fail('Usage: node --import tsx street/validation/compare_response.ts <dataset-dir> [dataset-dir ...]')
  const result=[]
  for(const directory of directories) result.push(await compare(resolve(directory)))
  process.stdout.write(JSON.stringify(result.length===1?result[0]:result)+'\n')
}
main().catch(error=>{ console.error(error instanceof Error?error.message:String(error)); process.exitCode=1 })
