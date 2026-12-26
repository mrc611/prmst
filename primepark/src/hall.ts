import * as T from 'three'
import type {GLTF} from 'three/addons/loaders/GLTFLoader.js'
import {actor,turn,type Worker,type Pose} from './motion'
import {character} from './worker'

type Guest={w:Worker;target:Pose;animate:ReturnType<typeof character>;root:T.Group}
export function hall(scene:T.Scene,local:Worker,model:GLTF){
  const users=new Map<number,Guest>()
  const online=document.querySelector<HTMLElement>('#online')!
  let ws:WebSocket, retry=0, stopped=false
  function remove(id:number){
    const guest=users.get(id)!
    scene.remove(guest.root)
    guest.root.traverse(obj=>{
      if(obj instanceof T.SkinnedMesh){obj.skeleton.dispose();obj.material.dispose()}
    })
    users.delete(id)
  }
  function connect(){
    if(stopped)return
    ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/primepark/ws')
    ws.onclose=()=>{
      for(const id of users.keys())remove(id)
      online.textContent='Офлайн'
      online.classList.remove('live')
      if(!stopped)window.setTimeout(connect, Math.min(20000,1500*2**retry++))
    }
    ws.onmessage=event=>{
      const list=JSON.parse(event.data) as (Pose&{id:number})[]
      retry=0
      const label='В зале · '+(1+list.length)
      if(online.textContent!==label)online.textContent=label
      online.classList.add('live')
      for(const id of users.keys())if(!list.some(p=>p.id===id))remove(id)
      for(const p of list){
        const guest=users.get(p.id)
        if(guest){guest.target=p;continue}
        const animate=character(scene,false,model,true)
        const root=scene.children.at(-1) as T.Group
        users.set(p.id,{w:actor(p.id,p,p).w,target:p,animate,root})
      }
    }
  }
  connect()
  const send=setInterval(()=>{
    if(ws.readyState===WebSocket.OPEN&&ws.bufferedAmount<1024){
      const {x,z,yaw}=local
      ws.send(JSON.stringify({x:+x.toFixed(3),z:+z.toFixed(3),yaw:+yaw.toFixed(4)}))
    }
  },80)
  window.addEventListener('pagehide',()=>{stopped=true;clearInterval(send);ws.close()})
  window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()})
  return (dt:number,time:number)=>{
    const a=1-Math.exp(-dt*14)
    for(const {w,target:p,animate} of users.values()){
      const dx=p.x-w.x,dz=p.z-w.z
      if(Math.hypot(dx,dz)>2){w.x=p.x;w.z=p.z;w.vx=w.vz=0}
      else {
        w.vx=dx*a/dt;w.vz=dz*a/dt
        w.stride+=Math.hypot(dx,dz)*a
        w.x+=dx*a;w.z+=dz*a
      }
      w.yaw+=turn(p.yaw-w.yaw)*a
      animate(w,Math.hypot(local.x-w.x,local.z-w.z)>.62,time)
    }
  }
}
